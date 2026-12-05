"""The learner's phrase bank: a local SQLite file written by the `save_phrase` tool.

Two guarantees:
- A tool call is applied at most once. A retry with the same `call_id` returns the
  first result again instead of writing a second row.
- A phrase is stored once. Saving the same expression again (case and spacing
  ignored) returns `already_saved` with the existing row.
"""

from __future__ import annotations

import os
import re
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_BACKEND = Path(__file__).resolve().parent
DEFAULT_DB_PATH = _BACKEND / "data" / "phrase_bank.sqlite3"
MAX_PHRASE_CHARS = 200
MAX_MEANING_CHARS = 300

_lock = threading.Lock()

_SCHEMA = """
CREATE TABLE IF NOT EXISTS phrases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phrase TEXT NOT NULL,
    phrase_key TEXT NOT NULL UNIQUE,
    meaning TEXT NOT NULL DEFAULT '',
    character TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_calls (
    call_id TEXT PRIMARY KEY,
    phrase_id INTEGER NOT NULL REFERENCES phrases(id),
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""


def db_path() -> Path:
    raw = os.environ.get("TUTOR_DB_PATH")
    return Path(raw) if raw else DEFAULT_DB_PATH


def _connect() -> sqlite3.Connection:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.executescript(_SCHEMA)
    return conn


def clean_phrase(raw: str) -> str:
    """Trim spaces and wrapping quotation marks; the model sometimes quotes the phrase."""
    text = re.sub(r"\s+", " ", raw or "").strip()
    return text.strip("\"'„“”‚‘’«»").strip()


def phrase_key(phrase: str) -> str:
    return clean_phrase(phrase).casefold()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "phrase": row["phrase"],
        "meaning": row["meaning"],
        "character": row["character"],
        "createdAt": row["created_at"],
    }


def save(call_id: str, phrase: str, meaning: str = "", character: str = "") -> dict[str, Any]:
    """Apply one `save_phrase` tool call. Returns {status, replayed, phrase}.

    status: 'saved' (new row) or 'already_saved' (same phrase existed).
    replayed: True when this call_id was applied before; nothing is written.
    """
    call_id = (call_id or "").strip()
    text = clean_phrase(phrase)
    if not call_id:
        raise ValueError("call_id is required")
    if not text:
        raise ValueError("phrase is empty")
    if len(text) > MAX_PHRASE_CHARS:
        raise ValueError(f"phrase is longer than {MAX_PHRASE_CHARS} characters")
    meaning = re.sub(r"\s+", " ", meaning or "").strip()[:MAX_MEANING_CHARS]

    with _lock, closing(_connect()) as conn, conn:  # one transaction, then close
        seen = conn.execute(
            "SELECT tool_calls.status, phrases.* FROM tool_calls "
            "JOIN phrases ON phrases.id = tool_calls.phrase_id WHERE call_id = ?",
            (call_id,),
        ).fetchone()
        if seen is not None:
            return {"status": seen["status"], "replayed": True, "phrase": _row(seen)}

        existing = conn.execute(
            "SELECT * FROM phrases WHERE phrase_key = ?", (phrase_key(text),)
        ).fetchone()
        if existing is not None:
            status, row = "already_saved", existing
        else:
            cursor = conn.execute(
                "INSERT INTO phrases (phrase, phrase_key, meaning, character, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (text, phrase_key(text), meaning, character or "", _now()),
            )
            row = conn.execute("SELECT * FROM phrases WHERE id = ?", (cursor.lastrowid,)).fetchone()
            status = "saved"
        conn.execute(
            "INSERT INTO tool_calls (call_id, phrase_id, status, created_at) VALUES (?, ?, ?, ?)",
            (call_id, row["id"], status, _now()),
        )
        return {"status": status, "replayed": False, "phrase": _row(row)}


def list_phrases() -> list[dict[str, Any]]:
    with _lock, closing(_connect()) as conn:
        rows = conn.execute("SELECT * FROM phrases ORDER BY id").fetchall()
    return [_row(r) for r in rows]
