"""Local Piper TTS adapter for LiveKit Agents."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from livekit.agents import (
    APIConnectOptions,
    APIConnectionError,
    DEFAULT_API_CONNECT_OPTIONS,
    tts,
)
from livekit.agents.utils import shortuuid
from piper import PiperVoice


_END_OF_AUDIO = object()


def _next_audio_chunk(iterator: Iterator[Any]) -> Any:
    try:
        return next(iterator)
    except StopIteration:
        return _END_OF_AUDIO


class PiperTTS(tts.TTS):
    """Run a Piper ONNX voice locally and expose it through LiveKit's TTS API."""

    def __init__(self, model_path: str | Path, *, use_cuda: bool = False) -> None:
        model = Path(model_path).expanduser().resolve()
        config = Path(f"{model}.json")
        if not model.is_file():
            raise FileNotFoundError(f"Piper model not found: {model}")
        if not config.is_file():
            raise FileNotFoundError(f"Piper model config not found: {config}")

        self._model_path = model
        self._voice = PiperVoice.load(model, config_path=config, use_cuda=use_cuda)
        self._synthesis_lock = asyncio.Lock()
        super().__init__(
            capabilities=tts.TTSCapabilities(streaming=False),
            sample_rate=self._voice.config.sample_rate,
            num_channels=1,
        )

    @property
    def model(self) -> str:
        return self._model_path.stem

    @property
    def provider(self) -> str:
        return "piper"

    def synthesize(
        self,
        text: str,
        *,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
    ) -> tts.ChunkedStream:
        # Local inference failures are deterministic, so retrying the same
        # sentence several times only increases latency.
        local_options = APIConnectOptions(
            max_retry=0,
            retry_interval=conn_options.retry_interval,
            timeout=conn_options.timeout,
        )
        return _PiperChunkedStream(
            tts=self,
            input_text=text,
            conn_options=local_options,
        )

    async def aclose(self) -> None:
        return None


class _PiperChunkedStream(tts.ChunkedStream):
    def __init__(
        self,
        *,
        tts: PiperTTS,
        input_text: str,
        conn_options: APIConnectOptions,
    ) -> None:
        super().__init__(tts=tts, input_text=input_text, conn_options=conn_options)
        self._tts = tts

    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        output_emitter.initialize(
            request_id=shortuuid(),
            sample_rate=self._tts.sample_rate,
            num_channels=self._tts.num_channels,
            mime_type="audio/pcm",
        )

        produced_audio = False
        try:
            async with self._tts._synthesis_lock:
                chunks = iter(self._tts._voice.synthesize(self.input_text))
                while True:
                    chunk = await asyncio.to_thread(_next_audio_chunk, chunks)
                    if chunk is _END_OF_AUDIO:
                        break
                    if chunk.sample_width != 2 or chunk.sample_channels != 1:
                        raise ValueError(
                            "Piper must produce 16-bit mono PCM; "
                            f"got width={chunk.sample_width}, channels={chunk.sample_channels}"
                        )
                    if chunk.sample_rate != self._tts.sample_rate:
                        raise ValueError(
                            "Piper sample rate changed during synthesis: "
                            f"{chunk.sample_rate} != {self._tts.sample_rate}"
                        )
                    audio = chunk.audio_int16_bytes
                    if audio:
                        output_emitter.push(audio)
                        produced_audio = True
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            raise APIConnectionError(
                f"Piper synthesis failed: {exc}", retryable=False
            ) from exc

        if not produced_audio:
            raise APIConnectionError("Piper produced no audio", retryable=False)
        output_emitter.flush()
