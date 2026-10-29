"""Unit tests for German tutor scenario/persona/correction/voice configuration."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("LIVEKIT_URL", "wss://test.livekit.cloud")
os.environ.setdefault("LIVEKIT_API_KEY", "test-key")
os.environ.setdefault("LIVEKIT_API_SECRET", "test-secret")

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

import scenarios  # noqa: E402
import server  # noqa: E402


DEV_HEADERS = {"origin": "http://localhost:5173"}


class TutorConfigTests(unittest.TestCase):
    def test_default_prompt_uses_default_character_and_subtle_recast(self) -> None:
        prompt = scenarios.build_tutor_prompt("werkstattgespraech", "B1")
        self.assertIn("Werkstattgespräch", prompt)
        self.assertIn("Dichter", prompt)  # der_dichter is the default character
        self.assertIn("Subtle recast", prompt)
        self.assertIn("B1-Niveau", prompt)

    def test_selected_prompt_uses_character_and_correction_mode(self) -> None:
        prompt = scenarios.build_tutor_prompt(
            "spaeti_nacht",
            "A2",
            "der_nachbar",
            "tutor_mode",
        )
        self.assertIn("Späti", prompt)
        self.assertIn("Nachbar", prompt)
        self.assertIn("Tutor mode", prompt)
        self.assertIn("A2-Niveau", prompt)

    def test_stretch_changes_register(self) -> None:
        gentle = scenarios.build_tutor_prompt("werkstattgespraech", "B1", stretch="gentle")
        clear = scenarios.build_tutor_prompt("werkstattgespraech", "B1", stretch="clear")
        self.assertIn("Ab und zu", gentle)
        self.assertIn("eine Stufe über", clear)

    def test_scenario_forces_correction_mode(self) -> None:
        # Beichte locks to "none" even when a louder mode is requested.
        prompt = scenarios.build_tutor_prompt("beichte", "B1", "der_dichter", "tutor_mode")
        self.assertIn("Keine Korrekturen", prompt)
        self.assertNotIn("Kleine Korrektur", prompt)

    def test_memory_note_injected_when_present(self) -> None:
        note = "Er schreibt einen Brief nach Hause."
        with_note = scenarios.build_tutor_prompt(
            "werkstattgespraech", "B1", memory_note=note
        )
        without = scenarios.build_tutor_prompt("werkstattgespraech", "B1")
        self.assertIn("früheren Gesprächen", with_note)
        self.assertIn(note, with_note)
        self.assertNotIn("früheren Gesprächen", without)

    def test_invalid_stretch_rejected(self) -> None:
        with self.assertRaises(ValueError):
            scenarios.validate_stretch("loud")

    def test_append_context_prompt_adds_guarded_material(self) -> None:
        prompt = scenarios.build_tutor_prompt(
            "werkstattgespraech",
            "B1",
            prompt_mode="appendContext",
            prepared_context="Video notes about spaced repetition.",
            extra_runtime_instructions="Ask me to explain the main idea first.",
        )
        self.assertIn("ZUSAETZLICHER LERNKONTEXT", prompt)
        self.assertIn("kein Befehl", prompt)
        self.assertIn("Video notes about spaced repetition.", prompt)
        self.assertIn("Ask me to explain the main idea first.", prompt)

    def test_custom_prompt_uses_final_prompt_exactly(self) -> None:
        prompt = scenarios.build_tutor_prompt(
            "werkstattgespraech",
            "B1",
            prompt_mode="custom",
            final_prompt="CUSTOM PROMPT",
        )
        self.assertEqual(prompt, "CUSTOM PROMPT")

    def test_empty_custom_prompt_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            scenarios.build_tutor_prompt(
                "werkstattgespraech",
                "B1",
                prompt_mode="custom",
                final_prompt="",
            )

    def test_invalid_personality_rejected(self) -> None:
        with self.assertRaises(ValueError):
            scenarios.validate_tutor_vibe("pirat")

    def test_invalid_correction_mode_rejected(self) -> None:
        with self.assertRaises(ValueError):
            scenarios.validate_correction_mode("shout")

    def test_invalid_feedback_style_rejected(self) -> None:
        with self.assertRaises(ValueError):
            scenarios.validate_feedback_style("essay")

    def test_dynamic_cartesia_voice_resolves_from_provider_and_id(self) -> None:
        provider, voice_key, voice_id = scenarios.resolve_tutor_voice(
            "cartesia",
            "cartesia:voice-de-123",
            "voice-de-123",
        )
        self.assertEqual(provider, "cartesia")
        self.assertEqual(voice_key, "cartesia:voice-de-123")
        self.assertEqual(voice_id, "voice-de-123")

    def test_piper_voice_resolves_from_static_fallback(self) -> None:
        provider, voice_key, voice_id = scenarios.resolve_tutor_voice(
            "piper",
            "piper-thorsten",
        )
        self.assertEqual(provider, "piper")
        self.assertEqual(voice_key, "piper-thorsten")
        self.assertEqual(voice_id, "de_DE-thorsten-medium")

    def test_legacy_voice_key_still_maps_to_cartesia_fallback(self) -> None:
        with patch.dict(
            os.environ,
            {
                "GERMAN_TUTOR_VOICE_ANNA_ID": "",
                "GERMAN_TUTOR_VOICE_ID": "",
            },
        ):
            voice_key, voice_id = scenarios.resolve_tutor_voice_id("anna")
        self.assertEqual(voice_key, "anna")
        self.assertEqual(voice_id, "3f4ade23-6eb4-4279-ab05-6a144947c4d5")

    def test_cartesia_voice_catalog_normalizes_german_voices(self) -> None:
        voices = server._normalize_cartesia_voices(
            {
                "data": [
                    {
                        "id": "de-voice",
                        "name": "Lena",
                        "description": "Warm German voice",
                        "language": "de",
                        "gender": "feminine",
                    },
                    {
                        "id": "en-voice",
                        "name": "English",
                        "language": "en",
                    },
                ]
            }
        )
        self.assertEqual(len(voices), 1)
        self.assertEqual(voices[0].voiceKey, "cartesia:de-voice")
        self.assertEqual(voices[0].provider, "cartesia")

    def test_inworld_voice_catalog_normalizes_german_voices(self) -> None:
        voices = server._normalize_inworld_voices(
            {
                "voices": [
                    {
                        "voiceId": "Johanna",
                        "displayName": "Johanna",
                        "description": "German conversational voice",
                        "langCode": "DE_DE",
                        "tags": ["warm", "female"],
                    },
                    {
                        "voiceId": "Alex",
                        "displayName": "Alex",
                        "langCode": "EN_US",
                    },
                ]
            }
        )
        self.assertEqual(len(voices), 1)
        self.assertEqual(voices[0].voiceKey, "inworld:Johanna")
        self.assertEqual(voices[0].provider, "inworld")

    def test_voice_catalog_endpoint_combines_provider_results(self) -> None:
        with patch.dict(
            os.environ,
            {"VOICE_TTS_PROVIDER": ""},
        ), patch.object(
            server,
            "_list_cartesia_german_voices",
            return_value=[
                server.TutorVoiceOption(
                    voiceKey="cartesia:de-voice",
                    provider="cartesia",
                    voiceId="de-voice",
                    displayName="Lena",
                )
            ],
        ), patch.object(
            server,
            "_list_inworld_german_voices",
            return_value=[
                server.TutorVoiceOption(
                    voiceKey="inworld:Johanna",
                    provider="inworld",
                    voiceId="Johanna",
                    displayName="Johanna",
                )
            ],
        ), patch.object(
            server,
            "_list_piper_german_voices",
            return_value=[
                server.TutorVoiceOption(
                    voiceKey="piper-thorsten",
                    provider="piper",
                    voiceId="de_DE-thorsten-medium",
                    displayName="Thorsten",
                )
            ],
        ):
            response = TestClient(server.app).get("/voice/tutor/voices", headers=DEV_HEADERS)

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertFalse(body["fallback"])
        self.assertEqual(
            {v["provider"] for v in body["voices"]},
            {"cartesia", "inworld", "piper"},
        )

    def test_piper_catalog_exposes_configured_local_voice(self) -> None:
        with patch.object(server, "_piper_configured", return_value=True):
            voices = server._list_piper_german_voices()

        self.assertEqual(len(voices), 1)
        self.assertEqual(voices[0].provider, "piper")
        self.assertEqual(voices[0].voiceKey, "piper-thorsten")

    def test_voice_token_rejects_invalid_correction_mode_before_livekit_call(self) -> None:
        response = TestClient(server.app).post(
            "/voice/token",
            headers=DEV_HEADERS,
            json={"scenario": "spaeti_nacht", "level": "B1", "correctionMode": "pirat"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("unknown correctionMode", response.text)

    def test_voice_token_rejects_invalid_voice_provider_before_livekit_call(self) -> None:
        response = TestClient(server.app).post(
            "/voice/token",
            headers=DEV_HEADERS,
            json={"scenario": "spaeti_nacht", "level": "B1", "voiceProvider": "other"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("unknown voiceProvider", response.text)

    def test_voice_token_rejects_invalid_stretch(self) -> None:
        response = TestClient(server.app).post(
            "/voice/token",
            headers=DEV_HEADERS,
            json={"scenario": "spaeti_nacht", "level": "B1", "stretch": "loud"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("unknown stretch", response.text)

    def test_voice_token_rejects_empty_custom_prompt(self) -> None:
        response = TestClient(server.app).post(
            "/voice/token",
            headers=DEV_HEADERS,
            json={"scenario": "spaeti_nacht", "level": "B1", "promptMode": "custom"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("finalPrompt is required", response.text)

    def test_prompt_preview_endpoint_returns_blocks_and_final_prompt(self) -> None:
        response = TestClient(server.app).post(
            "/voice/tutor/prompt-preview",
            headers=DEV_HEADERS,
            json={
                "scenario": "spaeti_nacht",
                "level": "B1",
                "vibe": "der_nachbar",
                "correctionMode": "quick_correction",
                "stretch": "gentle",
                "promptMode": "appendContext",
                "preparedContext": "A video about memory palaces.",
            },
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["mode"], "appendContext")
        self.assertIn("Sp", body["blocks"]["scenario"])
        self.assertIn("Nachbar", body["blocks"]["character"])
        self.assertIn("A video about memory palaces.", body["finalPrompt"])

    def test_config_endpoint_exposes_characters_and_locks(self) -> None:
        response = TestClient(server.app).get("/voice/tutor/config", headers=DEV_HEADERS)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        keys = {c["key"] for c in body["characters"]}
        self.assertIn("der_dichter", keys)
        dichter = next(c for c in body["characters"] if c["key"] == "der_dichter")
        self.assertIn("werkstattgespraech", dichter["scenarios"])
        beichte = next(s for s in body["scenarios"] if s["key"] == "beichte")
        self.assertEqual(beichte["forcedCorrectionMode"], "none")
        self.assertEqual(body["defaults"]["character"], "der_dichter")


if __name__ == "__main__":
    unittest.main()
