"""Cheap-real conversation memory for the German tutor.

Single-profile JSON store (the app is personal / single-user). One note per
character, written after each session and fed back into that character's
system prompt next time so the recurring Stammgespräch feels continuous.

This is deliberately small and inspectable: ``backend/tutor_memory.json`` is
git-ignored and holds the whole profile. There is no per-user keying — there
is one learner, you.
"""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MEMORY_PATH = Path(__file__).resolve().parent / "tutor_memory.json"
_RUNNING_FACTS_CAP = 8
_lock = threading.Lock()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _read() -> dict[str, Any]:
    try:
        raw = MEMORY_PATH.read_text(encoding="utf-8")
    except (FileNotFoundError, OSError):
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _write(data: dict[str, Any]) -> None:
    # Atomic replace so a crash mid-write can't corrupt the store.
    tmp = MEMORY_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, MEMORY_PATH)


def _note_fields(note: Any) -> dict[str, str]:
    """Pull the four note fields off a pydantic model or a plain dict."""

    def pick(name: str) -> str:
        value = getattr(note, name, None)
        if value is None and isinstance(note, dict):
            value = note.get(name)
        return value.strip() if isinstance(value, str) else ""

    return {
        "summary": pick("summary"),
        "learned": pick("learned"),
        "life_detail": pick("life_detail"),
        "left_off": pick("left_off"),
    }


def save_character_note(character: str, note: Any, scenario: str | None = None) -> None:
    """Persist the latest note for a character and append durable facts.

    ``note`` may be a pydantic model or a dict with optional string keys
    summary / learned / life_detail / left_off. Silently no-ops on empty or
    malformed input so a feedback hiccup never breaks the user-facing flow."""
    key = (character or "").strip().lower()
    if not key:
        return
    fields = _note_fields(note)
    if not any(fields.values()):
        return
    with _lock:
        data = _read()
        entry = data.get(key)
        if not isinstance(entry, dict):
            entry = {}
        entry["updated"] = _now_iso()
        if scenario:
            entry["scenario"] = scenario
        entry.update(fields)

        facts = entry.get("running_facts")
        if not isinstance(facts, list):
            facts = []
        if fields["life_detail"] and fields["life_detail"] not in facts:
            facts.append(fields["life_detail"])
        entry["running_facts"] = facts[-_RUNNING_FACTS_CAP:]

        data[key] = entry
        _write(data)


def get_character_memory(character: str) -> dict[str, Any] | None:
    key = (character or "").strip().lower()
    if not key:
        return None
    entry = _read().get(key)
    return entry if isinstance(entry, dict) else None


def format_note_for_prompt(character: str) -> str | None:
    """Compose the stored note into one short German paragraph for injection,
    or ``None`` if nothing is stored yet — the first session stays honestly
    empty rather than faking a memory."""
    entry = get_character_memory(character)
    if not entry:
        return None

    summary = str(entry.get("summary") or "").strip()
    life = str(entry.get("life_detail") or "").strip()
    learned = str(entry.get("learned") or "").strip()
    left = str(entry.get("left_off") or "").strip()

    parts: list[str] = []
    if summary:
        parts.append(summary)
    if life:
        parts.append(life)
    if learned:
        parts.append(f"Zuletzt gelernt: {learned}.")
    if left:
        parts.append(f"Beim letzten Mal seid ihr hier stehen geblieben: {left}")

    facts = entry.get("running_facts")
    if isinstance(facts, list):
        extra = [str(f).strip() for f in facts if str(f).strip() and str(f).strip() != life]
        if extra:
            parts.append("Weitere Notizen: " + "; ".join(extra[:4]) + ".")

    text = " ".join(p for p in parts if p).strip()
    return text or None
