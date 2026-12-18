"""FastAPI backend for the German voice tutor.

Serves the tutor configuration, the German voice catalog, prompt previews and
post-session feedback, and starts voice sessions.

Voice sessions run on OpenAI Realtime: the browser talks to the model directly
over WebRTC with a short-lived client secret created here (see realtime.py), and
the model's `save_phrase` tool calls come back here to be stored (phrase_bank.py).
The earlier LiveKit pipeline (`/voice/token` + `voice_agent.py`) still works but
is no longer what the UI uses.

GET  /health                      which services are configured
GET  /voice/tutor/config          characters, scenarios, levels and defaults
GET  /voice/tutor/voices          German voices from the configured TTS providers
POST /voice/tutor/prompt-preview  the system prompt a session would use
POST /voice/realtime/session      client secret + settings for a Realtime WebRTC call
POST /voice/tools/save_phrase     apply one save_phrase tool call (idempotent by callId)
GET  /voice/phrases               the saved phrases (readback)
POST /voice/token                 (legacy) create a LiveKit room and a browser token
POST /agent/tutor/feedback        feedback report on a finished conversation (writes character memory)
POST /api/chat                    one reply from the text chat coach (Milestone 2)
POST /api/rueckblick              corrections for a finished call, without the memory write (Milestone 2)
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from pydantic import BaseModel, Field, ValidationError

_BACKEND = Path(__file__).resolve().parent
load_dotenv(_BACKEND / ".env.local")
load_dotenv(_BACKEND / ".env")

import coach  # noqa: E402
import learning  # noqa: E402
import phrase_bank  # noqa: E402
import realtime  # noqa: E402
import studio  # noqa: E402
import tutor_memory  # noqa: E402
from scenarios import (  # noqa: E402
    CORRECTION_MODES,
    DEFAULT_CORRECTION_MODE,
    DEFAULT_FEEDBACK_STYLE,
    DEFAULT_STRETCH,
    DEFAULT_VIBE,
    DEFAULT_VOICE_KEY,
    FALLBACK_VOICE_OPTIONS,
    FEEDBACK_STYLES,
    LEVELS,
    SCENARIOS,
    VIBES,
    assemble_tutor_prompt,
    build_tutor_prompt,
    build_tutor_prompt_blocks,
    get_tutor_opener,
    resolve_tutor_voice,
    validate_correction_mode,
    validate_feedback_style,
    validate_prompt_mode,
    validate_stretch,
    validate_tutor_config,
    validate_tutor_vibe,
    validate_voice_provider,
)

_agent_log = logging.getLogger("tutor.server")

# Must match `agent_name` in voice_agent.py: rooms dispatch the worker by name.
AGENT_NAME = "german-tutor"

_VOICE_PROVIDERS = {"cartesia", "inworld", "piper"}


def _explicit_tts_provider() -> str | None:
    provider = (os.environ.get("VOICE_TTS_PROVIDER") or "").strip().lower()
    return provider if provider in _VOICE_PROVIDERS else None


def _resolved_tts_provider() -> str:
    explicit = _explicit_tts_provider()
    if explicit:
        return explicit
    if os.environ.get("INWORLD_API_KEY") and not os.environ.get("CARTESIA_API_KEY"):
        return "inworld"
    return "cartesia"


def _piper_model_path() -> Path | None:
    raw = (os.environ.get("PIPER_MODEL_PATH") or "").strip()
    return Path(os.path.expandvars(raw)).expanduser() if raw else None


def _piper_configured() -> bool:
    model = _piper_model_path()
    return bool(model and model.is_file() and Path(f"{model}.json").is_file())

app = FastAPI(title="German Voice Tutor", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _livekit_settings() -> tuple[str, str, str] | None:
    url = os.environ.get("LIVEKIT_URL")
    key = os.environ.get("LIVEKIT_API_KEY")
    secret = os.environ.get("LIVEKIT_API_SECRET")
    return (url, key, secret) if url and key and secret else None


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "openai": bool(os.environ.get("OPENAI_API_KEY")),
        "livekit": _livekit_settings() is not None,
        "ttsProvider": _resolved_tts_provider(),
        "realtime": realtime.settings(),
    }


_openai_client: OpenAI | None = None


def get_openai_client() -> OpenAI:
    global _openai_client
    if _openai_client is None:
        key = os.environ.get("OPENAI_API_KEY")
        if not key:
            raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set.")
        _openai_client = OpenAI(api_key=key)
    return _openai_client


# ---------------------------------------------------------------------------
# German tutor voice catalog
# ---------------------------------------------------------------------------

class TutorVoiceOption(BaseModel):
    voiceKey: str
    provider: Literal["cartesia", "inworld", "piper"]
    voiceId: str
    displayName: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    language: str = "de"
    fallback: bool = False


class TutorVoiceCatalogResponse(BaseModel):
    voices: list[TutorVoiceOption]
    fallback: bool = False


def _auth_value(prefix: str, key: str) -> str:
    cleaned = key.strip()
    if cleaned.lower().startswith(prefix.lower() + " "):
        return cleaned
    return f"{prefix} {cleaned}"


def _fetch_json(url: str, headers: dict[str, str], timeout: float = 8.0) -> dict[str, Any]:
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise RuntimeError(f"{exc.code} {detail}") from exc
    return json.loads(raw)


def _normalize_tags(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    tags: list[str] = []
    for item in raw:
        text = str(item).strip()
        if text and text not in tags:
            tags.append(text)
    return tags[:5]


def _normalize_cartesia_voices(payload: dict[str, Any]) -> list[TutorVoiceOption]:
    voices: list[TutorVoiceOption] = []
    for raw in payload.get("data", []):
        if not isinstance(raw, dict):
            continue
        voice_id = str(raw.get("id") or "").strip()
        name = str(raw.get("name") or voice_id).strip()
        language = str(raw.get("language") or "").lower()
        if not voice_id or language and not language.startswith("de"):
            continue
        gender = str(raw.get("gender") or "").strip()
        tags = _normalize_tags([gender] if gender else [])
        voices.append(
            TutorVoiceOption(
                voiceKey=f"cartesia:{voice_id}",
                provider="cartesia",
                voiceId=voice_id,
                displayName=name,
                description=str(raw.get("description") or "").strip(),
                tags=tags,
                language="de",
            )
        )
    return voices


def _normalize_inworld_voices(payload: dict[str, Any]) -> list[TutorVoiceOption]:
    voices: list[TutorVoiceOption] = []
    for raw in payload.get("voices", []):
        if not isinstance(raw, dict):
            continue
        voice_id = str(raw.get("voiceId") or raw.get("name") or "").strip()
        name = str(raw.get("displayName") or raw.get("name") or voice_id).strip()
        lang_code = str(raw.get("langCode") or "").lower()
        languages = [str(x).lower() for x in raw.get("languages", [])] if isinstance(raw.get("languages"), list) else []
        is_german = lang_code.startswith("de") or "de" in languages or "de_de" in languages
        if not voice_id or not is_german:
            continue
        voices.append(
            TutorVoiceOption(
                voiceKey=f"inworld:{voice_id}",
                provider="inworld",
                voiceId=voice_id,
                displayName=name,
                description=str(raw.get("description") or "").strip(),
                tags=_normalize_tags(raw.get("tags")),
                language="de",
            )
        )
    return voices


def _list_cartesia_german_voices() -> list[TutorVoiceOption]:
    api_key = os.environ.get("CARTESIA_API_KEY")
    if not api_key:
        return []
    query = urllib.parse.urlencode({"language": "de", "limit": "100"})
    payload = _fetch_json(
        f"https://api.cartesia.ai/voices?{query}",
        {
            "Authorization": _auth_value("Bearer", api_key),
            "Cartesia-Version": os.environ.get("CARTESIA_VERSION") or "2026-03-01",
        },
    )
    return _normalize_cartesia_voices(payload)


def _list_inworld_german_voices() -> list[TutorVoiceOption]:
    api_key = os.environ.get("INWORLD_API_KEY")
    if not api_key:
        return []
    query = urllib.parse.urlencode([("languages", "DE_DE")])
    payload = _fetch_json(
        f"https://api.inworld.ai/voices/v1/voices?{query}",
        {"Authorization": _auth_value("Basic", api_key)},
    )
    return _normalize_inworld_voices(payload)


def _list_piper_german_voices() -> list[TutorVoiceOption]:
    if not _piper_configured():
        return []
    return [
        TutorVoiceOption(**item)
        for item in FALLBACK_VOICE_OPTIONS
        if item["provider"] == "piper"
    ]


@app.get("/voice/tutor/voices", response_model=TutorVoiceCatalogResponse)
def tutor_voice_catalog():
    voices: list[TutorVoiceOption] = []
    loaders = {
        "cartesia": _list_cartesia_german_voices,
        "inworld": _list_inworld_german_voices,
        "piper": _list_piper_german_voices,
    }
    explicit_provider = _explicit_tts_provider()
    provider_names = [explicit_provider] if explicit_provider else list(loaders)
    for provider_name in provider_names:
        loader = loaders[provider_name]
        try:
            voices.extend(loader())
        except Exception as exc:
            _agent_log.warning("voice catalog: %s lookup failed: %s", provider_name, exc)

    if voices:
        voices.sort(key=lambda v: (v.provider, v.displayName.lower()))
        return TutorVoiceCatalogResponse(voices=voices, fallback=False)

    fallback_options = [
        item
        for item in FALLBACK_VOICE_OPTIONS
        if explicit_provider is None or item["provider"] == explicit_provider
    ]
    return TutorVoiceCatalogResponse(
        voices=[TutorVoiceOption(**item) for item in fallback_options],
        fallback=True,
    )


# ---------------------------------------------------------------------------
# German tutor observer feedback - OpenAI
# ---------------------------------------------------------------------------

TUTOR_FEEDBACK_MODEL = os.environ.get("TUTOR_FEEDBACK_MODEL") or "gpt-4o"
TUTOR_FEEDBACK_MAX_TOKENS = 4000
TUTOR_FEEDBACK_SYSTEM_PROMPT = (
    "You are an expert German tutor reviewing a completed speaking session. "
    "Do not continue the conversation. Evaluate ONLY the learner's German "
    '(the lines marked "Learner:"), never the partner\'s. '
    "Be comprehensive and generous: walk through every learner turn and surface "
    "EVERYTHING notable — every strength and every error. Do not limit the number "
    "of items; a longer conversation should produce a longer report. Order each "
    "list most-important-first. "
    "For corrections, cover the full range and label each item with one short "
    "German category: Kasus, Genus, Verbkonjugation, Wortstellung, Präpositionen, "
    "Wortwahl, or Natürlichkeit (grammatically fine but not how a native would say "
    "it). For each correction give the learner's actual phrase, a corrected or more "
    "natural version, and a brief why. "
    "For strengths, be specific and generous with a short German category label "
    "(e.g. Wortschatz, Satzbau, Register, Flüssigkeit, Selbstkorrektur): give what "
    "the learner said and why it was good. "
    "A feedback style may be provided; let it shape your tone and what you emphasize "
    "first, but never let it reduce coverage — always stay thorough. "
    "Also produce a memory_note for the next session with this character: four short "
    "fields, ALWAYS written in German (even when the feedback language is English), and "
    "true to this transcript — summary (what you talked about together), learned (one word "
    "or phrase the learner picked up), life_detail (one real thing the learner shared about "
    "their own life), left_off (a thread worth picking up next time). Use an empty string "
    "for any field you genuinely cannot fill; never invent. "
    "Use the requested feedback language for explanations, but keep all German "
    "examples in German. Return strict JSON only, matching this shape: "
    '{"vibe_check": string, "level_estimate": string, "one_big_win": string, '
    '"strengths": [{"category": string, "example": string, "note": string}], '
    '"corrections": [{"category": string, "said": string, "better": string, "why": string}], '
    '"fresh_words": [{"phrase": string, "meaning": string, "example": string}], '
    '"repeat_after_me": string[], "next_scene": string, '
    '"memory_note": {"summary": string, "learned": string, "life_detail": string, "left_off": string}}.'
)


class TutorFeedbackMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class TutorFeedbackRequest(BaseModel):
    scenario: str
    level: str
    vibe: str
    correctionMode: str = "subtle_recast"
    feedbackStyle: str = "kind_coach"
    feedbackLanguage: Literal["en", "de"] = "en"
    messages: list[TutorFeedbackMessage]


class TutorCorrection(BaseModel):
    category: str
    said: str
    better: str
    why: str


class TutorStrength(BaseModel):
    category: str
    example: str
    note: str


class TutorFreshWord(BaseModel):
    phrase: str
    meaning: str
    example: str


class TutorMemoryNote(BaseModel):
    # Short German fields persisted per character for cross-session continuity.
    # All optional so a model that omits the block still parses.
    summary: str = ""
    learned: str = ""
    life_detail: str = ""
    left_off: str = ""


class TutorFeedbackResponse(BaseModel):
    vibe_check: str
    level_estimate: str
    one_big_win: str
    strengths: list[TutorStrength]
    corrections: list[TutorCorrection]
    fresh_words: list[TutorFreshWord]
    repeat_after_me: list[str]
    next_scene: str
    memory_note: TutorMemoryNote = Field(default_factory=TutorMemoryNote)


def _has_learner_message(messages: list[TutorFeedbackMessage]) -> bool:
    return any(m.role == "user" and m.content.strip() for m in messages)


def _format_tutor_feedback_transcript(messages: list[TutorFeedbackMessage]) -> str:
    lines: list[str] = []
    for msg in messages:
        text = " ".join(msg.content.split())
        if not text:
            continue
        speaker = "Learner" if msg.role == "user" else "Partner"
        lines.append(f"{speaker}: {text}")
    if not any(line.startswith("Learner:") for line in lines):
        raise HTTPException(
            status_code=400,
            detail="at least one learner message is required for feedback",
        )
    return "\n".join(lines)


def _build_tutor_feedback_user_message(req: TutorFeedbackRequest, transcript: str) -> str:
    language = "English" if req.feedbackLanguage == "en" else "German"
    scenario, level = validate_tutor_config(req.scenario, req.level)
    vibe = validate_tutor_vibe(req.vibe)
    correction_mode = validate_correction_mode(req.correctionMode)
    feedback_style = validate_feedback_style(req.feedbackStyle)
    style_prompt = FEEDBACK_STYLES[feedback_style]["prompt"]
    return (
        f"Scenario: {scenario}\n"
        f"Target level: {level}\n"
        f"Personality: {vibe}\n"
        f"Correction mode during chat: {correction_mode}\n"
        f"Feedback style: {feedback_style}\n"
        f"Feedback language: {language}\n\n"
        f"{style_prompt}\n\n"
        "Transcript:\n"
        f"{transcript}\n\n"
        "Return the JSON feedback now."
    )


def _extract_openai_message_text(response: object) -> str:
    choices = getattr(response, "choices", None)
    if choices is None and isinstance(response, dict):
        choices = response.get("choices")
    if not choices:
        return ""

    choice = choices[0]
    message = getattr(choice, "message", None)
    if message is None and isinstance(choice, dict):
        message = choice.get("message")
    if message is None:
        return ""

    content = getattr(message, "content", None)
    if content is None and isinstance(message, dict):
        content = message.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            text = getattr(item, "text", None)
            if text is None and isinstance(item, dict):
                text = item.get("text")
            if isinstance(text, str):
                parts.append(text)
        return "".join(parts).strip()
    return ""


def _parse_tutor_feedback_json(raw: str) -> TutorFeedbackResponse:
    text = raw.strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.lower().startswith("json"):
            text = text[4:]
        text = text.strip()
    try:
        parsed = json.loads(text)
    except ValueError as exc:
        _agent_log.warning("tutor feedback: malformed JSON from model: %s", text[:200])
        raise HTTPException(
            status_code=502,
            detail=f"feedback model returned malformed JSON: {exc}",
        )
    try:
        return TutorFeedbackResponse.model_validate(parsed)
    except ValidationError as exc:
        _agent_log.warning("tutor feedback: invalid JSON shape: %s", str(exc)[:200])
        raise HTTPException(
            status_code=502,
            detail=f"feedback model returned invalid JSON shape: {exc}",
        )


def _call_feedback_user_message(feedback_style: str, transcript: str) -> str:
    """Rückblick after a mood call: no scenario, character, level or correction-mode lines,
    only the feedback style and the transcript."""
    style_prompt = FEEDBACK_STYLES[validate_feedback_style(feedback_style)]["prompt"]
    return (
        f"Feedback style: {feedback_style}\n"
        "Feedback language: English\n\n"
        f"{style_prompt}\n\n"
        "Transcript:\n"
        f"{transcript}\n\n"
        "Return the JSON feedback now."
    )


def run_tutor_feedback(
    client: "OpenAI",
    req: TutorFeedbackRequest,
) -> TutorFeedbackResponse:
    transcript = _format_tutor_feedback_transcript(req.messages)
    return _run_feedback_model(client, _build_tutor_feedback_user_message(req, transcript))


def _run_feedback_model(client: "OpenAI", user_message: str) -> TutorFeedbackResponse:
    response = client.chat.completions.create(  # type: ignore[attr-defined]
        model=TUTOR_FEEDBACK_MODEL,
        temperature=0.2,
        max_tokens=TUTOR_FEEDBACK_MAX_TOKENS,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": TUTOR_FEEDBACK_SYSTEM_PROMPT},
            {"role": "user", "content": user_message},
        ],
    )
    raw = _extract_openai_message_text(response)
    if not raw:
        raise HTTPException(
            status_code=502,
            detail="feedback model returned empty response",
        )
    return _parse_tutor_feedback_json(raw)


@app.post("/agent/tutor/feedback", response_model=TutorFeedbackResponse)
def tutor_feedback(req: TutorFeedbackRequest):
    if not _has_learner_message(req.messages):
        raise HTTPException(
            status_code=400,
            detail="at least one learner message is required for feedback",
        )
    client = get_openai_client()
    try:
        result = run_tutor_feedback(client, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    # Persist the cross-session memory note for this character. Never let a
    # storage hiccup fail the user-facing feedback response.
    try:
        tutor_memory.save_character_note(req.vibe, result.memory_note, req.scenario)
    except Exception:
        _agent_log.exception("tutor feedback: failed to persist memory note")
    return result


# ---------------------------------------------------------------------------
# Tutor configuration and prompt preview
# ---------------------------------------------------------------------------


class TutorCharacterOption(BaseModel):
    key: str
    name: str
    description: str = ""
    defaultVoiceKey: str
    defaultCorrectionMode: str
    scenarios: list[str] = Field(default_factory=list)


class TutorScenarioOption(BaseModel):
    key: str
    label: str
    detail: str = ""
    forcedCorrectionMode: Optional[str] = None


class TutorChoiceOption(BaseModel):
    id: str
    label: str
    detail: str = ""


class TutorConfigResponse(BaseModel):
    characters: list[TutorCharacterOption]
    scenarios: list[TutorScenarioOption]
    levels: list[str]
    stretchLevels: list[str]
    correctionModes: list[TutorChoiceOption]
    feedbackStyles: list[TutorChoiceOption]
    defaults: dict[str, str]
    ttsProvider: Optional[Literal["cartesia", "inworld", "piper"]] = None


class TutorPromptBlocks(BaseModel):
    base: str = ""
    scenario: str = ""
    character: str = ""
    correction: str = ""
    memory: str = ""
    closing: str = ""
    preparedContext: str = ""
    extraRuntimeInstructions: str = ""


class TutorPromptPreviewRequest(BaseModel):
    scenario: str
    level: str
    vibe: Optional[str] = None
    correctionMode: Optional[str] = None
    stretch: Optional[str] = None
    promptMode: Literal["default", "appendContext", "custom"] = "default"
    preparedContext: str = ""
    extraRuntimeInstructions: str = ""
    finalPrompt: str = ""


class TutorPromptPreviewResponse(BaseModel):
    mode: Literal["default", "appendContext", "custom"]
    effectiveCorrectionMode: str
    blocks: TutorPromptBlocks
    finalPrompt: str


@app.get("/voice/tutor/config", response_model=TutorConfigResponse)
def tutor_config():
    """Single source of truth for the tutor UI: characters and the scenarios
    they own, plus levels / stretch / correction / feedback registries. The
    frontend renders from this so the TS and Python sides can't drift."""
    explicit_provider = _explicit_tts_provider()
    provider_default = next(
        (
            item
            for item in FALLBACK_VOICE_OPTIONS
            if item["provider"] == explicit_provider
        ),
        None,
    )
    provider_default_key = (
        str(provider_default["voiceKey"]) if provider_default else DEFAULT_VOICE_KEY
    )
    characters = [
        TutorCharacterOption(
            key=key,
            name=str(c.get("de", key)),
            description=str(c.get("description", "")),
            defaultVoiceKey=(
                provider_default_key
                if explicit_provider
                else str(c.get("default_voice_key", DEFAULT_VOICE_KEY))
            ),
            defaultCorrectionMode=str(c.get("default_correction_mode", DEFAULT_CORRECTION_MODE)),
            scenarios=list(c.get("scenarios", [])),
        )
        for key, c in VIBES.items()
    ]
    scenario_options = [
        TutorScenarioOption(
            key=key,
            label=str(s.get("de", key)),
            detail=str(s.get("detail", "")),
            forcedCorrectionMode=s.get("forced_correction_mode"),
        )
        for key, s in SCENARIOS.items()
    ]
    correction_modes = [
        TutorChoiceOption(id=key, label=str(m.get("de", key)), detail=str(m.get("description", "")))
        for key, m in CORRECTION_MODES.items()
    ]
    feedback_styles = [
        TutorChoiceOption(id=key, label=str(f.get("de", key)), detail=str(f.get("description", "")))
        for key, f in FEEDBACK_STYLES.items()
    ]
    return TutorConfigResponse(
        characters=characters,
        scenarios=scenario_options,
        levels=sorted(LEVELS),
        stretchLevels=["gentle", "clear"],
        correctionModes=correction_modes,
        feedbackStyles=feedback_styles,
        defaults={
            "character": DEFAULT_VIBE,
            "correctionMode": DEFAULT_CORRECTION_MODE,
            "stretch": DEFAULT_STRETCH,
            "feedbackStyle": DEFAULT_FEEDBACK_STYLE,
            "voiceKey": provider_default_key,
        },
        ttsProvider=explicit_provider,
    )


@app.post("/voice/tutor/prompt-preview", response_model=TutorPromptPreviewResponse)
def tutor_prompt_preview(req: TutorPromptPreviewRequest):
    try:
        mode = validate_prompt_mode(req.promptMode)
        scenario, level = validate_tutor_config(req.scenario, req.level)
        vibe = validate_tutor_vibe(req.vibe)
        validate_correction_mode(req.correctionMode)
        stretch = validate_stretch(req.stretch)
        memory_note = tutor_memory.format_note_for_prompt(vibe)
        blocks, effective_correction = build_tutor_prompt_blocks(
            scenario,
            level,
            vibe,
            req.correctionMode,
            stretch,
            memory_note,
        )
        blocks["preparedContext"] = req.preparedContext
        blocks["extraRuntimeInstructions"] = req.extraRuntimeInstructions
        final_prompt = assemble_tutor_prompt(
            blocks,
            mode,
            req.preparedContext,
            req.extraRuntimeInstructions,
            req.finalPrompt,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return TutorPromptPreviewResponse(
        mode=mode,  # type: ignore[arg-type]
        effectiveCorrectionMode=effective_correction,
        blocks=TutorPromptBlocks(**blocks),
        finalPrompt=final_prompt,
    )



# ---------------------------------------------------------------------------
# Voice sessions - LiveKit rooms
# ---------------------------------------------------------------------------


CallMood = Literal["locker", "geduldig", "streng"]
CallLength = Literal[5, 10, 15]
VoiceGender = Literal["weiblich", "maennlich"]


class VoiceTokenRequest(BaseModel):
    # Required for the original screen. A Milestone 2 call sends only mood + length (and
    # optionally voiceGender) and uses none of these.
    scenario: Optional[str] = None
    level: Optional[str] = None
    vibe: Optional[str] = None  # character key
    correctionMode: Optional[str] = None  # live correction behavior
    stretch: Optional[str] = None  # how far above level the character reaches
    voiceProvider: Optional[str] = None  # 'cartesia' | 'inworld' | 'piper'
    voiceKey: Optional[str] = None  # stable UI voice key or provider:id catalog key
    voiceId: Optional[str] = None  # explicit provider voice id
    promptMode: Literal["default", "appendContext", "custom"] = "default"
    preparedContext: Optional[str] = None
    extraRuntimeInstructions: Optional[str] = None
    finalPrompt: Optional[str] = None
    mood: Optional[CallMood] = None  # Milestone 2 call: tone, corrections, initiative
    length: Optional[CallLength] = None  # Milestone 2 call: minutes
    voiceGender: Optional[VoiceGender] = None  # Milestone 2 call: weiblich -> marin, maennlich -> cedar
    # Mood call opened from Profil: guided speaking practice for this B1 subskill.
    target: Optional[str] = Field(default=None, max_length=80)


class VoiceTokenResponse(BaseModel):
    token: str
    url: str
    roomName: str


def _requested_voice(req: VoiceTokenRequest) -> tuple[str, str, str]:
    """Resolve the session voice. When VOICE_TTS_PROVIDER pins a provider,
    a request for another provider falls back to that provider's default."""
    provider, key, voice_id = req.voiceProvider, req.voiceKey, req.voiceId
    if provider is not None:
        validate_voice_provider(provider)
    explicit = _explicit_tts_provider()
    if explicit and (explicit == "piper" or (provider or "").strip().lower() != explicit):
        default = next(item for item in FALLBACK_VOICE_OPTIONS if item["provider"] == explicit)
        provider, key, voice_id = explicit, str(default["voiceKey"]), str(default["voiceId"])
    return resolve_tutor_voice(provider, key, voice_id)


def _is_mood_call(req: VoiceTokenRequest) -> bool:
    """A Milestone 2 call sends mood + length (and maybe voiceGender), never prompt text."""
    if (req.mood is None) != (req.length is None):
        raise HTTPException(status_code=400, detail="mood and length must be sent together")
    if req.mood is None:
        if req.voiceGender is not None or req.target is not None:
            raise HTTPException(status_code=400, detail="voiceGender and target need mood and length")
        return False
    if req.promptMode != "default" or any(
        (v or "").strip() for v in (req.preparedContext, req.extraRuntimeInstructions, req.finalPrompt)
    ):
        raise HTTPException(status_code=400, detail="a mood call does not accept prompt text")
    return True


def _validated_session(req: VoiceTokenRequest) -> dict[str, Any]:
    """Validate the session settings shared by both voice transports (400 on bad input)."""
    if not req.scenario or not req.level:
        raise HTTPException(status_code=400, detail="scenario and level are required")
    try:
        prompt_mode = validate_prompt_mode(req.promptMode)
        scenario, level = validate_tutor_config(req.scenario, req.level)
        vibe = validate_tutor_vibe(req.vibe)
        correction_mode = validate_correction_mode(req.correctionMode)
        stretch = validate_stretch(req.stretch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if prompt_mode == "custom" and not (req.finalPrompt or "").strip():
        raise HTTPException(
            status_code=400,
            detail="finalPrompt is required when promptMode is 'custom'",
        )
    return {
        "prompt_mode": prompt_mode,
        "scenario": scenario,
        "level": level,
        "vibe": vibe,
        "correction_mode": correction_mode,
        "stretch": stretch,
    }


def _session_prompt(req: VoiceTokenRequest, s: dict[str, Any], memory_note: str | None) -> str:
    return build_tutor_prompt(
        s["scenario"],
        s["level"],
        s["vibe"],
        s["correction_mode"],
        s["stretch"],
        memory_note,
        s["prompt_mode"],
        req.preparedContext,
        req.extraRuntimeInstructions,
        req.finalPrompt,
    )


@app.post("/voice/token", response_model=VoiceTokenResponse)
async def voice_token(req: VoiceTokenRequest):
    if req.mood is not None or req.length is not None or req.voiceGender is not None:
        raise HTTPException(status_code=400, detail="mood calls use /voice/realtime/session")
    s = _validated_session(req)
    prompt_mode, scenario, level, vibe = s["prompt_mode"], s["scenario"], s["level"], s["vibe"]
    correction_mode, stretch = s["correction_mode"], s["stretch"]
    try:
        voice_provider, voice_key, voice_id = _requested_voice(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    livekit = _livekit_settings()
    if livekit is None:
        raise HTTPException(
            status_code=500,
            detail="LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set.",
        )
    lk_url, lk_key, lk_secret = livekit
    from livekit import api as lk_api  # only the legacy LiveKit path needs it

    # This character's note from earlier sessions (None the first time).
    memory_note = tutor_memory.format_note_for_prompt(vibe)
    system_prompt = _session_prompt(req, s, memory_note)
    metadata = json.dumps(
        {
            "systemPrompt": system_prompt,
            "initialLine": get_tutor_opener(scenario),
            "scenario": scenario,
            "level": level,
            "vibe": vibe,
            "correctionMode": correction_mode,
            "stretch": stretch,
            "memoryNote": memory_note,
            "voiceProvider": voice_provider,
            "voiceKey": voice_key,
            "voiceId": voice_id,
        }
    )
    room_name = f"tutor-{scenario}-{secrets.token_hex(4)}"

    # The room is created up front so the worker finds its settings in the
    # metadata when it is dispatched into the room.
    async with lk_api.LiveKitAPI(lk_url, lk_key, lk_secret) as lk:
        try:
            await lk.room.create_room(
                lk_api.CreateRoomRequest(
                    name=room_name,
                    metadata=metadata,
                    empty_timeout=120,
                    agents=[lk_api.RoomAgentDispatch(agent_name=AGENT_NAME)],
                )
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"LiveKit room creation failed: {exc}")

    token = (
        lk_api.AccessToken(lk_key, lk_secret)
        .with_identity(f"learner-{secrets.token_hex(4)}")
        .with_grants(lk_api.VideoGrants(room_join=True, room=room_name))
        .to_jwt()
    )
    return VoiceTokenResponse(token=token, url=lk_url, roomName=room_name)


# ---------------------------------------------------------------------------
# Voice sessions - OpenAI Realtime over WebRTC
# ---------------------------------------------------------------------------


class RealtimeSessionResponse(BaseModel):
    clientSecret: str  # short-lived; the browser sends it with its SDP offer
    expiresAt: Optional[int] = None
    callsUrl: str
    model: str
    voice: str
    opener: str  # the character's first line; "" for a mood call (the model greets on its own)
    wrapUpNote: Optional[str] = None  # mood calls: the hidden note the app sends ~1 min before the end


@app.post("/voice/realtime/session", response_model=RealtimeSessionResponse)
def realtime_session(req: VoiceTokenRequest):
    """Build the session and return a client secret bound to it.

    Original screen: character prompt, memory, the configured voice (REALTIME_VOICE), server_vad.
    Mood call (Milestone 2): only language, mood, length and timing (coach.call_prompt), no
    character, situation or memory; the voice from voiceGender; semantic_vad, low eagerness."""
    cfg = realtime.settings()
    if _is_mood_call(req):
        assert req.mood is not None and req.length is not None
        prompt = coach.call_prompt(req.mood, req.length, _validated_target(req.target))
        voice = coach.call_voice(req.voiceGender)
        turn_detection: Optional[dict[str, Any]] = coach.call_turn_detection()
        opener = ""
    else:
        s = _validated_session(req)
        prompt = _session_prompt(req, s, tutor_memory.format_note_for_prompt(s["vibe"]))
        voice = cfg["voice"]
        turn_detection = None
        opener = get_tutor_opener(s["scenario"])
    session = realtime.build_session(
        prompt,
        model=cfg["model"],
        voice=voice,
        transcribe_model=cfg["transcribeModel"],
        turn_detection=turn_detection,
        noise_reduction=cfg["noiseReduction"],
    )
    try:
        secret = realtime.create_client_secret(session)
    except realtime.RealtimeError as exc:
        _agent_log.warning("realtime session: %s", exc)
        raise HTTPException(status_code=exc.status, detail=str(exc))
    return RealtimeSessionResponse(
        clientSecret=secret["value"],
        expiresAt=secret.get("expiresAt"),
        callsUrl=realtime.CALLS_URL,
        model=cfg["model"],
        voice=voice,
        opener=opener,
        wrapUpNote=coach.CALL_WRAP_UP_NOTE if req.mood else None,
    )


class SavePhraseRequest(BaseModel):
    callId: str = Field(min_length=1, max_length=200)
    phrase: str
    meaning: Optional[str] = ""
    character: Optional[str] = ""


class SavedPhrase(BaseModel):
    id: int
    phrase: str
    meaning: str
    character: str
    createdAt: str


class SavePhraseResponse(BaseModel):
    ok: bool
    status: Literal["saved", "already_saved"]
    replayed: bool  # True: this callId was applied before; nothing new was written
    phrase: SavedPhrase


@app.post("/voice/tools/save_phrase", response_model=SavePhraseResponse)
def save_phrase(req: SavePhraseRequest):
    try:
        result = phrase_bank.save(req.callId, req.phrase, req.meaning or "", req.character or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return SavePhraseResponse(ok=True, **result)


class PhraseListResponse(BaseModel):
    phrases: list[SavedPhrase]


@app.get("/voice/phrases", response_model=PhraseListResponse)
def phrases():
    return PhraseListResponse(phrases=phrase_bank.list_phrases())


# ---------------------------------------------------------------------------
# Milestone 2: text chat coach
# ---------------------------------------------------------------------------


class ChatMessageIn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=coach.CHAT_MAX_MESSAGE_CHARS)


class ChatRequest(BaseModel):
    topic: Literal["artikel", "satzbau", "wortschatz"]
    # The browser keeps the history and sends it every turn; only the last turns are used.
    messages: list[ChatMessageIn] = Field(min_length=1, max_length=200)


class ChatResponse(BaseModel):
    reply: str


@app.post("/api/chat", response_model=ChatResponse)
def chat(req: ChatRequest):
    last = req.messages[-1]
    if last.role != "user" or not last.content.strip():
        raise HTTPException(status_code=400, detail="the last message must be the learner's")
    client = get_openai_client()
    try:
        reply = coach.run_chat(client, req.topic, [m.model_dump() for m in req.messages])
    except Exception as exc:  # the SDK raises many types; the browser only needs "it failed"
        _agent_log.warning("chat: model call failed: %s", exc)
        raise HTTPException(status_code=502, detail="the chat model is not reachable right now")
    if not reply:
        raise HTTPException(status_code=502, detail="the chat model returned no text")
    return ChatResponse(reply=reply)


# ---------------------------------------------------------------------------
# Milestone 2: Rückblick after a call (feedback without the character-memory write)
# ---------------------------------------------------------------------------


class RueckblickRequest(BaseModel):
    mood: CallMood
    length: CallLength
    messages: list[TutorFeedbackMessage] = Field(max_length=400)
    # One id per call, made by the browser: a retry with the same id never records twice.
    callId: Optional[str] = Field(default=None, min_length=1, max_length=100)
    # Guided call opened from Profil: the B1 subskill it practised. None for a free call.
    target: Optional[str] = Field(default=None, max_length=80)


class RueckblickResponse(BaseModel):
    tooShort: bool = False
    corrections: list[TutorCorrection] = Field(default_factory=list)
    oneBigWin: str = ""
    levelEstimate: str = ""
    # True only after the call was written to the B1 profile (or had been already).
    profileSaved: bool = False
    # What this call added to the B1 profile; empty means every skill stayed as it was.
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    nextStep: Optional[dict[str, Any]] = None


def _call_title(target: Optional[str]) -> str:
    if target:
        return f"Gespräch · {learning.SUBSKILLS[target]['label']}"
    return "Freies Gespräch"


@app.post("/api/rueckblick", response_model=RueckblickResponse)
def rueckblick(req: RueckblickRequest):
    """The same feedback model and system prompt as the original screen (the message carries
    only the mood's feedback style and the transcript), and tutor_memory.save_character_note is
    never called. With a callId the call is also saved to the B1 profile: the evidence model
    proposes learner quotes, learning.verify_call_evidence keeps only real, matching ones, and
    learning.record_session stores them once per callId."""
    target = _validated_target(req.target)
    if req.callId:
        old = learning.find_session(req.callId)
        if old is not None:
            replay = dict(old.get("rueckblick") or {"tooShort": True})
            summary = _learning_summary(learning.record_session(req.callId, "stimme", []))
            return RueckblickResponse(**replay, profileSaved=True, evidence=summary["evidence"], nextStep=summary["nextStep"])
    messages = [m.model_dump() for m in req.messages]
    mode = "guided" if target else "free"
    if not _has_learner_message(req.messages):
        response = RueckblickResponse(tooShort=True)
        observations: list[dict[str, Any]] = []
    else:
        client = get_openai_client()
        transcript = _format_tutor_feedback_transcript(req.messages)
        message = _call_feedback_user_message(coach.CALL_MOODS[req.mood]["feedback_style"], transcript)
        result = _run_feedback_model(client, message)
        response = RueckblickResponse(
            corrections=result.corrections,
            oneBigWin=result.one_big_win,
            levelEstimate=result.level_estimate,
        )
        if not req.callId:
            return response
        try:
            candidates = learning.extract_call_candidates(client, messages)
        except Exception as exc:  # the feedback is still shown; profileSaved stays False
            _agent_log.warning("call evidence failed: %s", exc)
            return response
        observations = learning.verify_call_evidence(candidates, messages)
    if not req.callId:
        return response
    stored = response.model_dump(include={"tooShort", "corrections", "oneBigWin", "levelEstimate"})
    saved = learning.record_session(
        req.callId, "stimme", observations, mode=mode, target=target,
        title=_call_title(target), extra={"rueckblick": stored},
    )
    summary = _learning_summary(saved)
    return response.model_copy(update={"profileSaved": True, "evidence": summary["evidence"], "nextStep": summary["nextStep"]})


# ---------------------------------------------------------------------------
# Milestone 3: the Studio (exercise on the left, coach chat on the right)
# ---------------------------------------------------------------------------


class StudioMessage(BaseModel):
    role: Literal["user", "assistant"]
    # The learner's text, or the coach's earlier JSON reply exactly as the server returned it.
    content: str = Field(min_length=1, max_length=studio.STUDIO_MAX_ASSISTANT_CHARS)


class StudioRequest(BaseModel):
    # Empty: start a session. The browser keeps the conversation and sends it every turn.
    messages: list[StudioMessage] = Field(default_factory=list, max_length=studio.STUDIO_MAX_MESSAGES)
    # Set only by the "Sitzung beenden" button: this turn ends the session. The same id on a
    # retry never saves the session twice.
    finishId: Optional[str] = Field(default=None, min_length=1, max_length=100)
    # The language of the coach's explanations (the DE/EN switch). Exercises stay German.
    feedbackLanguage: studio.FeedbackLanguage = "en"
    # Opened from Profil: the B1 subskill this session is for (an id from b1_index.json).
    target: Optional[str] = Field(default=None, max_length=80)
    # Quick challenge mode: immediately propose a ready-to-start plan on Turn 1.
    quick: bool = False


class StudioResponse(BaseModel):
    reply: studio.StudioReply
    raw: str  # the reply as JSON text, which the browser sends back as the assistant turn
    profileSaved: bool = False
    # On a finish: what went into the B1 profile (evidence and the shared next step).
    learning: Optional[dict[str, Any]] = None


def _validated_target(target: Optional[str]) -> Optional[str]:
    if target is None:
        return None
    if target not in learning.SUBSKILLS:
        raise HTTPException(status_code=400, detail=f"unknown subskill: {target}")
    return target


def _learning_summary(saved: dict[str, Any]) -> dict[str, Any]:
    """What the browser shows after a save: the evidence of this session and the next step."""
    return {
        "replayed": saved["replayed"],
        "evidence": [
            {
                "subskill": e["subskill"],
                "label": learning.SUBSKILLS[e["subskill"]]["label"],
                "example": e["example"],
                "channel": e["channel"],
                "outcome": e["outcome"],
                "help": e["help"],
            }
            for e in saved["evidence"]
        ],
        "nextStep": learning._with_labels(saved["next_step"]),
    }


@app.post("/api/studio", response_model=StudioResponse)
def studio_turn(req: StudioRequest):
    if req.messages:
        last = req.messages[-1]
        if last.role != "user" or not last.content.strip():
            raise HTTPException(status_code=400, detail="the last message must be the learner's")
    if req.finishId is not None and not req.messages:
        raise HTTPException(status_code=400, detail="nothing to finish")
    for m in req.messages:
        if m.role == "user" and len(m.content) > studio.STUDIO_MAX_USER_CHARS:
            raise HTTPException(status_code=400, detail="a learner message is too long")
    target = _validated_target(req.target)
    client = get_openai_client()
    try:
        reply, saved = studio.run_turn(
            client,
            [m.model_dump() for m in req.messages],
            finish_id=req.finishId,
            feedback_language=req.feedbackLanguage,
            target=target,
            quick=req.quick,
        )
    except studio.StudioError as exc:
        _agent_log.warning("studio: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc))
    except Exception as exc:  # the SDK raises many types; the browser only needs "it failed"
        _agent_log.warning("studio: model call failed: %s", exc)
        raise HTTPException(status_code=502, detail="the coach is not reachable right now")
    return StudioResponse(
        reply=reply,
        raw=reply.model_dump_json(),
        profileSaved=saved is not None,
        learning=_learning_summary(saved["learning"]) if saved else None,
    )


@app.get("/api/studio/profile")
def studio_profile():
    """The saved learner model (notes and session history), or {} for a new learner."""
    return studio.load_profile() or {}


@app.get("/api/learning")
def learning_overview():
    """The B1 profile: the shared next step, the index with statuses and evidence, sessions."""
    return learning.overview()


@app.post("/api/studio/profile/reset")
def studio_profile_reset():
    """Profil zurücksetzen: the next Studio session starts as a new learner. The old profile and
    the B1 evidence stay on disk as backups; saved phrases are not touched."""
    return {"ok": True, "backup": studio.reset_profile(), "learningBackup": learning.reset()}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8787, log_level="info")
