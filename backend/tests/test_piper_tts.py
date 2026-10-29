"""Focused tests for the local Piper LiveKit adapter."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

try:
    from piper_tts import PiperTTS  # noqa: E402
except ImportError:  # The regular FastAPI venv intentionally omits voice dependencies.
    PiperTTS = None  # type: ignore[assignment,misc]


class _FakeChunk:
    sample_rate = 22050
    sample_width = 2
    sample_channels = 1
    audio_int16_bytes = b"\x01\x00" * 2205


class _FakeVoice:
    config = SimpleNamespace(sample_rate=22050)

    def synthesize(self, text: str):
        if text.strip():
            yield _FakeChunk()


@unittest.skipIf(PiperTTS is None, "voice-worker dependencies are not installed")
class PiperTTSTests(unittest.IsolatedAsyncioTestCase):
    async def test_synthesize_emits_livekit_audio_frames(self) -> None:
        model = _BACKEND_DIR / "tests" / "fake-voice.onnx"
        with patch("piper_tts.Path.is_file", return_value=True), patch(
            "piper_tts.PiperVoice.load", return_value=_FakeVoice()
        ):
            engine = PiperTTS(model)

        frames = []
        async with engine.synthesize("Hallo zusammen.") as stream:
            async for event in stream:
                frames.append(event)

        self.assertTrue(frames)
        self.assertTrue(frames[-1].is_final)
        self.assertTrue(all(event.frame.sample_rate == 22050 for event in frames))
        self.assertTrue(all(event.frame.num_channels == 1 for event in frames))

    def test_missing_model_config_fails_at_startup(self) -> None:
        model = _BACKEND_DIR / "tests" / "fake-voice.onnx"
        with patch("piper_tts.Path.is_file", side_effect=[True, False]):
            with self.assertRaisesRegex(FileNotFoundError, "model config"):
                PiperTTS(model)


if __name__ == "__main__":
    unittest.main()
