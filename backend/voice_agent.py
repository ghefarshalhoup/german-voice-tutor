"""LiveKit voice worker: the German conversation partner.

Runs as its own process next to the FastAPI server. The server creates a
LiveKit room per session and stores the tutor prompt and voice in the room
metadata; this worker is dispatched into the room and talks with the learner:

    browser mic -> Deepgram STT (German) -> OpenAI LLM -> Cartesia / Inworld / Piper TTS -> browser

Run:
    backend/.venv/Scripts/python.exe backend/voice_agent.py dev
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import random
from pathlib import Path

from dotenv import load_dotenv
from livekit import agents, rtc
from livekit.agents import Agent, AgentSession, WorkerOptions, cli
from livekit.plugins import cartesia, deepgram, openai, silero

from piper_tts import PiperTTS

try:
    from livekit.plugins import inworld
except ImportError:  # pragma: no cover - optional provider plugin
    inworld = None

from scenarios import (
    DEFAULT_TUTOR_VOICE_ID,
    build_tutor_prompt,
    get_tutor_opener,
    resolve_tutor_voice,
    validate_correction_mode,
    validate_german_voice_id,
    validate_stretch,
    validate_tutor_config,
    validate_tutor_vibe,
    validate_voice_provider,
)

_BACKEND = Path(__file__).resolve().parent
load_dotenv(_BACKEND / ".env.local")
load_dotenv(_BACKEND / ".env")

logger = logging.getLogger("tutor.voice-agent")
logger.setLevel(logging.INFO)

# Must match AGENT_NAME in server.py: rooms dispatch the worker by name.
AGENT_NAME = "german-tutor"

# Cartesia Sonic-2 voice IDs — verified via /voices API (gender attr).
# Phase 1 uses one configured German tutor voice; no case/gender picker.
def _resolve_default_voice() -> str:
    for env_key in ("GERMAN_TUTOR_VOICE_ANNA_ID", "GERMAN_TUTOR_VOICE_ID"):
        voice_id = os.environ.get(env_key)
        if not voice_id:
            continue
        try:
            validated = validate_german_voice_id(voice_id)
        except ValueError as exc:
            logger.warning("%s ignored: %s", env_key, exc)
            continue
        if validated:
            return validated
    return DEFAULT_TUTOR_VOICE_ID


def _resolve_cartesia_voice(raw_voice_id: object, voice_key: object) -> str:
    if raw_voice_id:
        return str(raw_voice_id).strip()

    try:
        provider, _, fallback_voice_id = resolve_tutor_voice(
            "cartesia",
            str(voice_key) if voice_key else None,
        )
    except ValueError as exc:
        logger.warning("room voiceKey ignored: %s", exc)
        return DEFAULT_VOICE
    if provider != "cartesia":
        logger.warning("room voiceKey provider %s ignored for Cartesia", provider)
        return DEFAULT_VOICE
    return fallback_voice_id


DEFAULT_VOICE = _resolve_default_voice()
OPENAI_MODEL = os.environ.get("OPENAI_MODEL") or "gpt-4o-mini"
TTS_PROVIDER_ENV = "VOICE_TTS_PROVIDER"
INWORLD_MODEL = os.environ.get("INWORLD_TTS_MODEL") or "inworld-tts-2"
PIPER_MODEL_PATH = os.environ.get("PIPER_MODEL_PATH")
PIPER_VOICE_ID = os.environ.get("PIPER_VOICE_ID") or "de_DE-thorsten-medium"
PIPER_USE_CUDA = (os.environ.get("PIPER_USE_CUDA") or "").strip().lower() in {
    "1",
    "true",
    "yes",
}
INWORLD_VOICE_DEFAULTS = {
    "anna": os.environ.get("INWORLD_TUTOR_VOICE_ANNA") or os.environ.get("INWORLD_TUTOR_VOICE_ID") or "Johanna",
    "bruno": os.environ.get("INWORLD_TUTOR_VOICE_BRUNO") or "Josef",
}
DEFAULT_INSTRUCTIONS = (
    "Du bist ein freundlicher deutscher Gesprächspartner für einen Lernenden. "
    "Sprich nur Deutsch auf B1-Niveau. Antworte natürlich und kurz."
)
DEFAULT_INITIAL = "Hallo! Schön, dich zu sehen."
SESSION_TIMEOUT_SEC = 15 * 60


def _resolve_tts_provider(requested: object = None) -> str:
    raw = os.environ.get(TTS_PROVIDER_ENV)
    if raw:
        try:
            return validate_voice_provider(raw)
        except ValueError as exc:
            logger.warning("%s ignored: %s", TTS_PROVIDER_ENV, exc)

    if requested:
        try:
            return validate_voice_provider(str(requested))
        except ValueError as exc:
            logger.warning("room voiceProvider ignored: %s", exc)

    # Preserve current behavior when both providers are configured. If the
    # user adds only INWORLD_API_KEY, treat that as intent to test Inworld.
    if os.environ.get("INWORLD_API_KEY") and not os.environ.get("CARTESIA_API_KEY"):
        return "inworld"
    return "cartesia"


def _resolve_piper_voice() -> str:
    return PIPER_VOICE_ID


def _resolve_inworld_voice(raw_voice_id: object, voice_key: object) -> str:
    if raw_voice_id:
        return str(raw_voice_id).strip()

    try:
        provider, _, voice_id = resolve_tutor_voice(
            "inworld",
            str(voice_key) if voice_key else None,
        )
    except ValueError as exc:
        logger.warning("room voiceKey ignored for Inworld: %s", exc)
        return INWORLD_VOICE_DEFAULTS["anna"]
    if provider != "inworld":
        logger.warning("room voiceKey provider %s ignored for Inworld", provider)
        return INWORLD_VOICE_DEFAULTS["anna"]
    return voice_id


def _build_tts(provider: str, voice_id: str):
    if provider == "piper":
        if not PIPER_MODEL_PATH:
            raise RuntimeError(
                "Piper TTS selected but PIPER_MODEL_PATH is not configured."
            )
        return PiperTTS(PIPER_MODEL_PATH, use_cuda=PIPER_USE_CUDA)

    if provider == "inworld":
        if inworld is None:
            raise RuntimeError(
                "Inworld TTS selected but livekit.plugins.inworld is not installed. "
                "Install it with backend/requirements.txt."
            )
        return inworld.TTS(model=INWORLD_MODEL, voice=voice_id)

    return cartesia.TTS(model="sonic-2", voice=voice_id)


FAREWELLS = [
    "Danke für das Gespräch. Bis bald!",
    "Alles klar, danke. Auf Wiedersehen!",
    "Danke, das war nett. Bis zum nächsten Mal!",
    "Mach's gut. Wir sprechen bald wieder!",
]


def parse_metadata(raw: str | None) -> dict:
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        logger.warning("room metadata is not valid JSON: %r", raw[:120])
        return {}


async def entrypoint(ctx: agents.JobContext) -> None:
    await ctx.connect()

    meta = parse_metadata(ctx.room.metadata)
    raw_system_prompt = meta.get("systemPrompt")
    system_prompt = raw_system_prompt or DEFAULT_INSTRUCTIONS
    initial_line = meta.get("initialLine") or DEFAULT_INITIAL
    scenario = meta.get("scenario")
    level = meta.get("level")
    vibe = meta.get("vibe")
    correction_mode = meta.get("correctionMode")
    stretch = meta.get("stretch")
    memory_note = meta.get("memoryNote")
    voice_key = meta.get("voiceKey")
    voice_provider = meta.get("voiceProvider")

    if scenario and level and not raw_system_prompt:
        try:
            scenario, level = validate_tutor_config(str(scenario), str(level))
            vibe = validate_tutor_vibe(str(vibe) if vibe else None)
            correction_mode = validate_correction_mode(str(correction_mode) if correction_mode else None)
            stretch = validate_stretch(str(stretch) if stretch else None)
            system_prompt = build_tutor_prompt(
                scenario,
                level,
                vibe,
                correction_mode,
                stretch,
                str(memory_note) if memory_note else None,
            )
            initial_line = get_tutor_opener(scenario)
        except ValueError:
            logger.warning(
                "invalid tutor metadata: scenario=%r level=%r vibe=%r correctionMode=%r stretch=%r",
                scenario,
                level,
                vibe,
                correction_mode,
                stretch,
            )
            scenario = None
            level = None

    tts_provider = _resolve_tts_provider(voice_provider)
    if tts_provider == "piper":
        voice_id = _resolve_piper_voice()
    elif tts_provider == "inworld":
        voice_id = _resolve_inworld_voice(meta.get("voiceId"), voice_key)
    else:
        voice_id = _resolve_cartesia_voice(meta.get("voiceId"), voice_key)

    logger.info(
        "joining room=%s scenario=%s level=%s vibe=%s correction=%s voiceKey=%s tts=%s voice=%s",
        ctx.room.name, scenario, level, vibe, correction_mode, voice_key, tts_provider, voice_id,
    )

    session = AgentSession(
        stt=deepgram.STT(model="nova-3", language="de"),
        llm=openai.LLM(model=OPENAI_MODEL, temperature=0.8),
        tts=_build_tts(tts_provider, voice_id),
        vad=silero.VAD.load(),
    )
    await session.start(agent=Agent(instructions=system_prompt), room=ctx.room)

    # The browser calls this RPC when the learner ends the session, so the
    # partner says goodbye out loud (direct TTS, no LLM turn) before the room
    # is closed.
    @ctx.room.local_participant.register_rpc_method("farewell")
    async def on_farewell(data: rtc.RpcInvocationData) -> str:
        logger.info("farewell requested by %s", data.caller_identity)
        try:
            session.say(random.choice(FAREWELLS))
        except Exception:
            logger.exception("farewell failed")
            return "error"
        return "ok"

    async def end_after_timeout() -> None:
        await asyncio.sleep(SESSION_TIMEOUT_SEC)
        logger.info("session timeout reached; disconnecting room=%s", ctx.room.name)
        await session.say("Die Sitzung ist jetzt zu Ende. Bis bald!")
        await asyncio.sleep(2)
        await ctx.room.disconnect()

    timeout_task = asyncio.create_task(end_after_timeout())
    timeout_task.add_done_callback(
        lambda task: logger.error("timeout task failed", exc_info=task.exception())
        if not task.cancelled() and task.exception()
        else None
    )

    await session.generate_reply(
        instructions=(
            f'Sag diesen Eröffnungssatz natürlich auf Deutsch: "{initial_line}" '
            f"Sage nur diesen Satz, ohne Markdown und ohne Regieanweisungen."
        ),
    )


if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint, agent_name=AGENT_NAME))
