"""Unit tests for the German tutor observer feedback endpoint."""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

os.environ.setdefault("OPENAI_API_KEY", "sk-test-dummy")

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from fastapi import HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import server  # noqa: E402

DEV_HEADERS = {"origin": "http://localhost:5173"}


def _fake_response(text: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(content=text),
            )
        ]
    )


def _fake_client(return_text: str) -> MagicMock:
    client = MagicMock()
    client.chat.completions.create.return_value = _fake_response(return_text)
    return client


SAMPLE_FEEDBACK = json.dumps(
    {
        "vibe_check": "You kept the Späti conversation moving naturally.",
        "level_estimate": "B1",
        "one_big_win": "You answered in full sentences and asked back once.",
        "strengths": [
            {
                "category": "Wortschatz",
                "example": "Ich hätte gern einen Kaffee.",
                "note": "Polite, idiomatic phrasing a native would actually use.",
            }
        ],
        "corrections": [
            {
                "category": "Kasus",
                "said": "Ich will ein Kaffee.",
                "better": "Ich hätte gern einen Kaffee.",
                "why": "Accusative masculine takes einen, and hätte gern is more polite.",
            }
        ],
        "fresh_words": [
            {
                "phrase": "zum Mitnehmen",
                "meaning": "to go / takeaway",
                "example": "Einen Kaffee zum Mitnehmen, bitte.",
            }
        ],
        "repeat_after_me": [
            "Ich hätte gern einen Kaffee.",
            "Was würdest du empfehlen?",
        ],
        "next_scene": "Order a late-night snack and ask for a recommendation.",
        "memory_note": {
            "summary": "Ihr habt über einen späten Kaffee gesprochen.",
            "learned": "zum Mitnehmen",
            "life_detail": "Er ist abends oft noch unterwegs.",
            "left_off": "Welchen Snack er nächstes Mal probieren will.",
        },
    }
)


class TutorFeedbackTests(unittest.TestCase):
    def test_endpoint_rejects_no_learner_message_before_openai(self) -> None:
        client = TestClient(server.app)
        response = client.post(
            "/agent/tutor/feedback",
            headers=DEV_HEADERS,
            json={
                "scenario": "spaeti_nacht",
                "level": "B1",
                "vibe": "beste_freundin",
                "messages": [{"role": "assistant", "content": "Hallo!"}],
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("learner message", response.text)

    def test_mocked_openai_response_parses_new_shape(self) -> None:
        client = _fake_client(SAMPLE_FEEDBACK)
        req = server.TutorFeedbackRequest(
            scenario="spaeti_nacht",
            level="B1",
            vibe="der_nachbar",
            correctionMode="subtle_recast",
            feedbackStyle="native_friend",
            messages=[
                server.TutorFeedbackMessage(role="assistant", content="Na, was brauchst du?"),
                server.TutorFeedbackMessage(role="user", content="Ich will ein Kaffee."),
            ],
        )

        result = server.run_tutor_feedback(client, req)

        self.assertEqual(result.level_estimate, "B1")
        self.assertEqual(result.corrections[0].better, "Ich hätte gern einen Kaffee.")
        self.assertEqual(result.corrections[0].category, "Kasus")
        self.assertEqual(result.strengths[0].category, "Wortschatz")
        self.assertEqual(result.fresh_words[0].phrase, "zum Mitnehmen")
        self.assertEqual(result.memory_note.learned, "zum Mitnehmen")

    def test_endpoint_persists_memory_note(self) -> None:
        import tempfile
        from pathlib import Path
        from unittest.mock import patch

        import tutor_memory

        tmp = Path(tempfile.mkdtemp()) / "tm.json"
        original = tutor_memory.MEMORY_PATH
        tutor_memory.MEMORY_PATH = tmp
        try:
            with patch.object(server, "get_openai_client", return_value=_fake_client(SAMPLE_FEEDBACK)):
                response = TestClient(server.app).post(
                    "/agent/tutor/feedback",
                    headers=DEV_HEADERS,
                    json={
                        "scenario": "werkstattgespraech",
                        "level": "B1",
                        "vibe": "der_dichter",
                        "messages": [{"role": "user", "content": "Ich hätte gern einen Kaffee."}],
                    },
                )
            self.assertEqual(response.status_code, 200)
            stored = tutor_memory.get_character_memory("der_dichter")
            self.assertIsNotNone(stored)
            self.assertEqual(stored["summary"], "Ihr habt über einen späten Kaffee gesprochen.")
            self.assertEqual(stored["scenario"], "werkstattgespraech")
        finally:
            tutor_memory.MEMORY_PATH = original
            try:
                tmp.unlink()
            except FileNotFoundError:
                pass

    def test_feedback_language_defaults_to_english_and_includes_style(self) -> None:
        client = _fake_client(SAMPLE_FEEDBACK)
        req = server.TutorFeedbackRequest(
            scenario="wg_kueche",
            level="A2",
            vibe="der_nachbar",
            correctionMode="end_only",
            feedbackStyle="tiny_fixes",
            messages=[server.TutorFeedbackMessage(role="user", content="Ich kaufe Brot.")],
        )

        server.run_tutor_feedback(client, req)

        kwargs = client.chat.completions.create.call_args.kwargs
        user_message = kwargs["messages"][1]["content"]
        self.assertIn("Feedback language: English", user_message)
        self.assertIn("Feedback style: tiny_fixes", user_message)
        self.assertIn("Tiny Fixes", user_message)

    def test_invalid_model_json_returns_502(self) -> None:
        client = _fake_client("not json")
        req = server.TutorFeedbackRequest(
            scenario="werkstattgespraech",
            level="B1",
            vibe="der_dichter",
            messages=[server.TutorFeedbackMessage(role="user", content="Ich bin gut.")],
        )

        with self.assertRaises(HTTPException) as cm:
            server.run_tutor_feedback(client, req)

        self.assertEqual(cm.exception.status_code, 502)
        self.assertIn("malformed JSON", cm.exception.detail)


if __name__ == "__main__":
    unittest.main()
