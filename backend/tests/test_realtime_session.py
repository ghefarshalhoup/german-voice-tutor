"""The Realtime session endpoint: prompt, voice and tool go into the client-secret request."""

from __future__ import annotations

import os
import sys
import unittest
from unittest import mock
from pathlib import Path

os.environ.setdefault("OPENAI_API_KEY", "sk-test-dummy")

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

import realtime  # noqa: E402
import server  # noqa: E402
import tutor_memory  # noqa: E402

def _first_scenario_for(vibe: str) -> str:
    return server.VIBES[vibe]["scenarios"][0]


class RealtimeSessionTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(server.app)
        self.calls: list[tuple[str, dict, str]] = []
        self._orig_post = realtime.post_json
        self._orig_key = os.environ.get("OPENAI_API_KEY")
        self._orig_memory = tutor_memory.format_note_for_prompt
        tutor_memory.format_note_for_prompt = lambda vibe: None  # no local memory file in tests
        os.environ["OPENAI_API_KEY"] = "sk-server-secret"

        def fake_post(url: str, body: dict, api_key: str) -> dict:
            self.calls.append((url, body, api_key))
            return {"value": "ek_test_123", "expires_at": 1_900_000_000, "session": body["session"]}

        realtime.post_json = fake_post
        # The smoke-test character: Der Nachbar aus Cottbus.
        self.request = {"level": "B1", "vibe": "der_nachbar", "scenario": _first_scenario_for("der_nachbar")}

    def tearDown(self) -> None:
        realtime.post_json = self._orig_post
        tutor_memory.format_note_for_prompt = self._orig_memory
        if self._orig_key is None:
            os.environ.pop("OPENAI_API_KEY", None)
        else:
            os.environ["OPENAI_API_KEY"] = self._orig_key

    def test_returns_client_secret_and_never_the_server_key(self) -> None:
        res = self.client.post("/voice/realtime/session", json=self.request)
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["clientSecret"], "ek_test_123")
        self.assertEqual(body["callsUrl"], "https://api.openai.com/v1/realtime/calls")
        self.assertTrue(body["opener"])
        self.assertNotIn("sk-server-secret", res.text)
        url, _, api_key = self.calls[0]
        self.assertEqual(url, "https://api.openai.com/v1/realtime/client_secrets")
        self.assertEqual(api_key, "sk-server-secret")

    def test_session_carries_character_prompt_voice_transcription_and_tool(self) -> None:
        self.client.post("/voice/realtime/session", json=self.request)
        session = self.calls[0][1]["session"]
        self.assertEqual(session["type"], "realtime")
        self.assertEqual(session["model"], realtime.settings()["model"])
        self.assertEqual(session["audio"]["output"]["voice"], realtime.settings()["voice"])
        self.assertEqual(session["audio"]["input"]["transcription"]["language"], "de")
        self.assertEqual(session["audio"]["input"]["turn_detection"]["type"], "server_vad")
        expected_prompt = server.build_tutor_prompt(
            self.request["scenario"], "B1", self.request["vibe"], None, None, None
        )
        self.assertTrue(session["instructions"].startswith(expected_prompt))
        self.assertIn("save_phrase", session["instructions"])
        self.assertEqual([t["name"] for t in session["tools"]], ["save_phrase"])
        self.assertEqual(session["tools"][0]["parameters"]["required"], ["phrase"])

    def test_tool_insists_on_the_german_phrase_untranslated(self) -> None:
        # A live test saved "That depends." for „Das kommt darauf an": the model translated it.
        self.client.post("/voice/realtime/session", json=self.request)
        session = self.calls[0][1]["session"]
        tool = session["tools"][0]
        self.assertIn("Never translate", tool["description"])
        self.assertIn("Das kommt darauf an", tool["parameters"]["properties"]["phrase"]["description"])
        self.assertIn("not English", tool["parameters"]["properties"]["meaning"]["description"])
        self.assertIn("übersetze ihn nie ins Englische", session["instructions"])

    def test_env_overrides_model_and_voice(self) -> None:
        os.environ["REALTIME_MODEL"], os.environ["REALTIME_VOICE"] = "gpt-realtime-x", "cedar"
        try:
            body = self.client.post("/voice/realtime/session", json=self.request).json()
        finally:
            del os.environ["REALTIME_MODEL"], os.environ["REALTIME_VOICE"]
        self.assertEqual((body["model"], body["voice"]), ("gpt-realtime-x", "cedar"))
        self.assertEqual(self.calls[0][1]["session"]["audio"]["output"]["voice"], "cedar")

    def test_noise_reduction_defaults_to_far_field_and_can_be_changed_or_off(self) -> None:
        for value, expected in (
            (None, {"type": "far_field"}),
            ("near_field", {"type": "near_field"}),
            ("NEAR_FIELD", {"type": "near_field"}),
            ("loud", {"type": "far_field"}),  # unknown value: the default, not an OpenAI error
            ("off", None),
        ):
            env = {} if value is None else {"REALTIME_NOISE_REDUCTION": value}
            self.calls.clear()
            with mock.patch.dict(os.environ, env):
                if value is None:
                    os.environ.pop("REALTIME_NOISE_REDUCTION", None)
                self.client.post("/voice/realtime/session", json=self.request)
            audio_input = self.calls[0][1]["session"]["audio"]["input"]
            self.assertEqual(audio_input.get("noise_reduction"), expected, value)

    def test_invalid_settings_are_rejected_before_calling_openai(self) -> None:
        res = self.client.post("/voice/realtime/session", json={**self.request, "level": "Z9"})
        self.assertEqual(res.status_code, 400)
        res = self.client.post(
            "/voice/realtime/session", json={**self.request, "promptMode": "custom", "finalPrompt": " "}
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self.calls, [])

    def test_missing_server_key_is_a_500(self) -> None:
        del os.environ["OPENAI_API_KEY"]
        res = self.client.post("/voice/realtime/session", json=self.request)
        self.assertEqual(res.status_code, 500)
        self.assertIn("OPENAI_API_KEY", res.json()["detail"])

    def test_upstream_failure_is_a_502(self) -> None:
        def failing(url, body, api_key):
            raise realtime.RealtimeError("OpenAI client_secrets 401: bad key")

        realtime.post_json = failing
        res = self.client.post("/voice/realtime/session", json=self.request)
        self.assertEqual(res.status_code, 502)
        self.assertIn("401", res.json()["detail"])

    def test_response_without_value_is_a_502(self) -> None:
        realtime.post_json = lambda url, body, api_key: {"expires_at": 1}
        res = self.client.post("/voice/realtime/session", json=self.request)
        self.assertEqual(res.status_code, 502)


if __name__ == "__main__":
    unittest.main()
