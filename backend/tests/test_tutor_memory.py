"""Unit tests for the cheap-real tutor memory store."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

import tutor_memory  # noqa: E402


class TutorMemoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = Path(tempfile.mkdtemp()) / "tm.json"
        self._orig = tutor_memory.MEMORY_PATH
        tutor_memory.MEMORY_PATH = self._tmp

    def tearDown(self) -> None:
        tutor_memory.MEMORY_PATH = self._orig
        try:
            self._tmp.unlink()
        except FileNotFoundError:
            pass

    def test_first_session_returns_none(self) -> None:
        self.assertIsNone(tutor_memory.format_note_for_prompt("der_dichter"))

    def test_round_trip(self) -> None:
        tutor_memory.save_character_note(
            "der_dichter",
            {
                "summary": "Über ein Gedicht gesprochen.",
                "learned": "Zwischenraum",
                "life_detail": "Schreibt gern Briefe.",
                "left_off": "Was Tiefe für ihn bedeutet.",
            },
            "werkstattgespraech",
        )
        note = tutor_memory.format_note_for_prompt("der_dichter")
        self.assertIsNotNone(note)
        self.assertIn("Über ein Gedicht gesprochen.", note)
        self.assertIn("Zwischenraum", note)

        mem = tutor_memory.get_character_memory("der_dichter")
        self.assertEqual(mem["scenario"], "werkstattgespraech")
        self.assertIn("Schreibt gern Briefe.", mem["running_facts"])

    def test_empty_note_is_noop(self) -> None:
        tutor_memory.save_character_note(
            "der_nachbar",
            {"summary": "", "learned": "", "life_detail": "", "left_off": ""},
            None,
        )
        self.assertIsNone(tutor_memory.get_character_memory("der_nachbar"))

    def test_running_facts_capped(self) -> None:
        for i in range(12):
            tutor_memory.save_character_note(
                "die_sufi_freundin",
                {"summary": f"Gespräch {i}", "learned": "", "life_detail": f"Fakt {i}", "left_off": ""},
                "beichte",
            )
        mem = tutor_memory.get_character_memory("die_sufi_freundin")
        self.assertLessEqual(len(mem["running_facts"]), 8)
        self.assertIn("Fakt 11", mem["running_facts"])


if __name__ == "__main__":
    unittest.main()
