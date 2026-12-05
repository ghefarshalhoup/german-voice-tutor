# einfach reden: a German voice conversation partner

Practise spoken German by talking, in real time, with characters who live in everyday and
personal scenes: a late-night Späti, a shared-flat kitchen, a walk through a park, a
sleepless night. You speak into the microphone, the character answers out loud, and after
the conversation you get a detailed feedback report on your German.

![Main screen: choose character, scenario, level, correction mode, voice and feedback style](docs/main-screen.png)

## Features

- **Real-time voice conversation** with OpenAI Realtime over WebRTC: one speech-to-speech
  model hears you and answers in character, with turn-taking by voice activity detection
  (no push-to-talk). You can interrupt it mid-sentence.
- **A phrase bank the partner can write to:** ask it to save an expression („Speichere bitte
  den Ausdruck …“) and it calls a `save_phrase` tool. The backend stores it once, even if the
  call is retried, and only then does the partner confirm aloud.
- **4 characters × 8 scenarios**, each character with its own persona and the scenarios it
  fits: *Der alte Dichter*, *Der Nachbar aus Cottbus*, *Die Sufi-Freundin*, *Dein
  zukünftiges Ich*.
- **Levels A2, B1, B2**, plus a "stretch" setting for how far above your level the
  character reaches.
- **5 correction modes** during the conversation: none, subtle recast, quick correction,
  tutor mode, or end-only.
- **Feedback report** after each session: strengths and corrections, each labelled with a
  category (Kasus, Genus, Wortstellung, Präpositionen, ...), new phrases, sentences to repeat,
  a level estimate, and a suggested next scene. The model returns strict JSON that is
  validated with Pydantic. Five feedback styles: Kind Coach, Native Friend, Examiner,
  Conversation Designer, Tiny Fixes.
- **Memory across sessions**: after each session the character keeps a short note (what you
  talked about, a phrase you learned, something you shared, where you left off) and picks it
  up next time.
- **Prompt console** for prompt engineering: see the system prompt as editable blocks
  (base rules, scenario, character, correction, memory, closing rules), add your own
  context, or write the whole prompt yourself, and save presets.

![Prompt console: t## How it works

```mermaid
flowchart LR
    B["Browser<br/>React + tutorSession.ts"]
    S["FastAPI server"]
    O[("OpenAI Realtime")]
    D[("SQLite<br/>phrase bank")]

    B -- "1. POST /voice/realtime/session" --> S
    S -- "2. client secret<br/>(prompt, voice, tools)" --> O
    B <-- "3. WebRTC: audio + events" --> O
    B -- "4. POST /voice/tools/save_phrase" --> S
    S --> D
    B -- "5. POST /agent/tutor/feedback" --> S
```

1. The browser asks the server for a session with the chosen character, scenario and level.
2. The server builds the system prompt (including the character's memory note) and exchanges
   its OpenAI key for a short-lived client secret bound to that prompt, a voice and the
   `save_phrase` tool. The real key never leaves the server.
3. The browser opens a WebRTC call straight to OpenAI with that secret: microphone up, the
   partner's voice down, and captions, turn-taking and tool calls as events on a data channel.
4. When the partner calls `save_phrase`, the browser sends it to the server, which writes it
   to SQLite (once per tool call id, once per phrase) and returns the result; the browser
   hands it back to the model, which confirms aloud.
5. When the learner ends the session, the character says goodbye, the microphone is released,
   and the transcript goes to the server for the feedback report.

The interface the UI uses for all of this is documented in
[docs/voice-session-interface.md](docs/voice-session-interface.md).

The first version ran a cascade instead (LiveKit Cloud, Deepgram speech-to-text, an LLM, then
Cartesia, Inworld or a local Piper voice). It is tagged `v1-cascade-pipeline`, and its worker
(`backend/voice_agent.py`, `POST /voice/token`) still runs if you configure LiveKit.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, browser WebRTC |
| Backend API | Python, FastAPI, Pydantic, SQLite |
| Voice | OpenAI Realtime (`gpt-realtime` by default, voice `marin`), speech-to-speech over WebRTC |
| Captions of the learner | Realtime input transcription (`gpt-4o-mini-transcribe`, German) |
| Feedback report | OpenAI (`gpt-4o` by default) |

## Run it locally

You need Node.js 20+, Python 3.11+ and an OpenAI API key with Realtime access.

```bash
# Frontend
npm install

# Backend
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt   # macOS/Linux: .venv/bin/pip
cp .env.example .env.local                      # then set OPENAI_API_KEY
```

Start two processes, each in its own terminal, from the repository root:

```bash
npm run dev                                          # web app on http://localhost:5173
backend/.venv/Scripts/python backend/server.py       # API on http://127.0.0.1:8787
```

Open http://localhost:5173, allow the microphone, and press **Sprich mit mir**.
Saved phrases: http://localhost:5173/voice/phrases

## Tests

```bash
cd backend
.venv/Scripts/python -m unittest discover -s tests -t .
```

50 tests cover the tutor configuration and prompt building, the Realtime session request
(prompt, voice, tool, errors), the phrase bank (retries with the same call id, concurrent
retries, the same phrase from a new call), request validation, feedback parsing, the memory
notes, and the Piper adapter.

`scripts/session-harness.mts` drives the real `tutorSession.ts` with a fake WebRTC peer and a
fake OpenAI, against the running API: greeting, a turn, an interruption, a `save_phrase` call
delivered twice, hang-up and microphone release, readback.

```bash
npx tsx scripts/session-harness.mts      # with the API running on port 8787
```

 and error handling, the memory notes, and the Piper adapter.

## Project layout

```
src/
  components/GermanTutorScreen.tsx  the whole UI: setup, live conversation, feedback, prompt console
  voice/tutorSession.ts             Realtime WebRTC call, transcript, tools, farewell
backend/
  server.py        FastAPI: config, prompt preview, Realtime session, tools, feedback
  realtime.py      Realtime session config and the client-secret request
  phrase_bank.py   SQLite phrase bank, idempotent per tool call
  voice_agent.py   (v1) LiveKit Agents worker: STT -> LLM -> TTS
  scenarios.py     characters, scenarios, levels, correction modes, prompt assembly
  tutor_memory.py  per-character memory notes between sessions
  piper_tts.py     (v1) local Piper voices as a LiveKit TTS provider
  tests/
docs/voice-session-interface.md     how the UI starts, follows and ends a call
scripts/session-harness.mts         scripted end-to-end check of tutorSession.ts
```

## Background

The first version of this tutor was built as an experiment on top of a hackathon project,
[medkit](https://github.com/bedriyan/medkit-app) by [bedriyan](https://github.com/bedriyan),
a voice-based clinical training simulator. This repository contains only the German tutor,
rewritten to run on its own; none of the simulator is included.

## License

MIT. See [LICENSE](LICENSE).
