"""OpenAI Realtime sessions: the browser talks to the model directly over WebRTC.

The server's only jobs here are to build the session (character prompt, voice, tools)
and to exchange the server's OPENAI_API_KEY for a short-lived client secret that the
browser uses to open the WebRTC call. The real key never reaches the browser.

    browser ── POST /voice/realtime/session ──> FastAPI ── POST /v1/realtime/client_secrets ──> OpenAI
    browser <── { clientSecret, model, voice } ──┘
    browser ── SDP offer + clientSecret ──> https://api.openai.com/v1/realtime/calls (WebRTC)
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Callable

CLIENT_SECRETS_URL = "https://api.openai.com/v1/realtime/client_secrets"
CALLS_URL = "https://api.openai.com/v1/realtime/calls"

DEFAULT_MODEL = "gpt-realtime"
DEFAULT_VOICE = "marin"
DEFAULT_TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe"
# OpenAI filters the learner's audio before turn detection and the model hear it, so a cough,
# a keyboard or room noise is less likely to count as speech. far_field suits laptop
# microphones, near_field a headset; "off" sends no filter.
NOISE_REDUCTION_TYPES = ("near_field", "far_field")
DEFAULT_NOISE_REDUCTION = "far_field"
REQUEST_TIMEOUT_S = 15.0

SAVE_PHRASE_TOOL: dict[str, Any] = {
    "type": "function",
    "name": "save_phrase",
    "description": (
        "Save a German word or expression to the learner's phrase bank. Call it when the "
        "learner asks you to save, note or remember an expression, or when you suggest saving "
        "one and the learner agrees. The phrase must be in German, word for word as the learner "
        "named it. Never translate it into English or any other language."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "phrase": {
                "type": "string",
                "description": (
                    "The German expression, word for word in German, without quotation marks. "
                    "Example: Das kommt darauf an. Never an English translation."
                ),
            },
            "meaning": {
                "type": "string",
                "description": (
                    "A short explanation of the meaning, written in simple German "
                    "(not English). Example: Es hängt von der Situation ab."
                ),
            },
        },
        "required": ["phrase"],
        "additionalProperties": False,
    },
}

TOOL_INSTRUCTIONS = (
    "\n\nWerkzeug: Du kannst Ausdrücke im Phrasenheft des Lernenden speichern (save_phrase). "
    "Wenn der Lernende dich bittet, einen Ausdruck zu speichern, rufe save_phrase genau einmal "
    "auf. Speichere den Ausdruck auf Deutsch, Wort für Wort so, wie der Lernende ihn genannt hat, "
    "und übersetze ihn nie ins Englische. Schreib auch die Bedeutung auf einfachem Deutsch. "
    "Sag erst dann, dass er gespeichert ist, wenn das Werkzeug ok=true zurückgibt. Gibt es "
    "einen Fehler zurück, sag ehrlich, dass das Speichern nicht geklappt hat."
)


class RealtimeError(RuntimeError):
    """The client secret could not be created."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def _noise_reduction_setting() -> str:
    """REALTIME_NOISE_REDUCTION: near_field, far_field or off. Anything else means the default."""
    value = (os.environ.get("REALTIME_NOISE_REDUCTION") or "").strip().lower()
    return value if value in (*NOISE_REDUCTION_TYPES, "off") else DEFAULT_NOISE_REDUCTION


def settings() -> dict[str, str]:
    return {
        "model": os.environ.get("REALTIME_MODEL") or DEFAULT_MODEL,
        "voice": os.environ.get("REALTIME_VOICE") or DEFAULT_VOICE,
        "transcribeModel": os.environ.get("REALTIME_TRANSCRIBE_MODEL") or DEFAULT_TRANSCRIBE_MODEL,
        "noiseReduction": _noise_reduction_setting(),
    }


def build_session(
    instructions: str,
    *,
    model: str,
    voice: str,
    transcribe_model: str,
    turn_detection: dict[str, Any] | None = None,
    noise_reduction: str | None = None,
) -> dict[str, Any]:
    """The session config sent with the client-secret request (and so fixed for the call).
    turn_detection defaults to server_vad (the original screen); a mood call passes
    semantic_vad with low eagerness and no automatic interruption (the browser decides).
    noise_reduction is near_field or far_field; None or "off" sends no filter."""
    audio_input: dict[str, Any] = {
        # Captions of the learner's speech; the model itself listens to the audio.
        "transcription": {"model": transcribe_model, "language": "de"},
        "turn_detection": turn_detection or {"type": "server_vad"},
    }
    if noise_reduction in NOISE_REDUCTION_TYPES:
        audio_input["noise_reduction"] = {"type": noise_reduction}
    return {
        "type": "realtime",
        "model": model,
        "instructions": instructions + TOOL_INSTRUCTIONS,
        "audio": {"input": audio_input, "output": {"voice": voice}},
        "tools": [SAVE_PHRASE_TOOL],
        "tool_choice": "auto",
    }


def _post_json(url: str, body: dict[str, Any], api_key: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:500]
        raise RealtimeError(f"OpenAI client_secrets {exc.code}: {detail}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise RealtimeError(f"OpenAI client_secrets unreachable: {exc}") from exc


# Swappable in tests.
post_json: Callable[[str, dict[str, Any], str], dict[str, Any]] = _post_json


def create_client_secret(session: dict[str, Any]) -> dict[str, Any]:
    """Exchange the server key for a short-lived client secret bound to `session`."""
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        raise RealtimeError("OPENAI_API_KEY is not set.", status=500)
    payload = post_json(CLIENT_SECRETS_URL, {"session": session}, api_key)
    value = payload.get("value")
    if not isinstance(value, str) or not value:
        raise RealtimeError("OpenAI client_secrets response has no 'value'.")
    return {"value": value, "expiresAt": payload.get("expires_at")}
