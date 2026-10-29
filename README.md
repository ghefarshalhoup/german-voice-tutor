# einfach reden: a German voice conversation partner

Practise spoken German by talking, in real time, with characters who live in everyday and
personal scenes: a late-night Späti, a shared-flat kitchen, a walk through a park, a
sleepless night. You speak into the microphone, the character answers out loud, and after
the conversation you get a detailed feedback report on your German.

![Main screen: choose character, scenario, level, correction mode, voice and feedback style](docs/main-screen.png)

## Features

- **Real-time voice conversation** over WebRTC: German speech-to-text, an LLM in character,
  and text-to-speech, with turn-taking by voice activity detection (no push-to-talk).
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
- **Three text-to-speech providers**: Cartesia Sonic-2, Inworld TTS-2, or **Piper running
  locally** (a small adapter that plugs Piper's ONNX voices into LiveKit's TTS interface).
  The voice picker lists the German voices each provider offers.
- **Prompt console** for prompt engineering: see the system prompt as editable blocks
  (base rules, scenario, character, correction, memory, closing rules), add your own
  context, or write the whole prompt yourself, and save presets.

![Prompt console: the system prompt as editable blocks](docs/prompt-console.jpg)

## How it works

```mermaid
flowchart LR
    B["Browser<br/>React + livekit-client"]
    S["FastAPI server"]
    L[("LiveKit Cloud")]
    W["Voice worker<br/>LiveKit Agents"]

    B -- "1. POST /voice/token" --> S
    S -- "2. create room<br/>(prompt + voice in metadata)" --> L
    L -- "3. dispatch worker" --> W
    B <-- "4. audio + live transcripts" --> L
    L <--> W
    W --- P["Deepgram STT (de)<br/>→ OpenAI LLM<br/>→ Cartesia / Inworld / Piper TTS"]
    B -- "5. POST /agent/tutor/feedback" --> S
```

1. The browser asks the server for a session with the chosen character, scenario, level and
   voice.
2. The server builds the system prompt (including the character's memory note) and creates a
   LiveKit room with the prompt and voice settings in its metadata.
3. LiveKit dispatches the voice worker into the room.
4. The worker runs the conversation: Deepgram transcribes the learner's German, the OpenAI
   model answers in character, and the TTS provider speaks the answer. Transcripts of both
   sides stream back to the browser.
5. When the learner ends the session, the character says goodbye out loud (an RPC to the
   worker), and the browser sends the transcript to the server for the feedback report.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, `livekit-client` |
| Backend API | Python, FastAPI, Pydantic |
| Real-time voice | LiveKit Cloud (WebRTC), LiveKit Agents |
| Speech-to-text | Deepgram Nova-3 (German) |
| Language model | OpenAI (conversation: `gpt-4o-mini`; feedback: `gpt-4o`), both configurable |
| Text-to-speech | Cartesia Sonic-2, Inworld TTS-2, or Piper (local ONNX) |

## Run it locally

You need Node.js 20+, Python 3.11+, an OpenAI API key, LiveKit Cloud and Deepgram accounts
(both have free tiers), and either a Cartesia or Inworld key or a downloaded Piper voice.

```bash
# Frontend
npm install

# Backend: one environment for the API server and the voice worker
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt   # macOS/Linux: .venv/bin/pip
cp .env.example .env.local                      # then fill in your keys
```

Start three processes, each in its own terminal, from the repository root:

```bash
npm run dev                                          # web app on http://localhost:5173
backend/.venv/Scripts/python backend/server.py       # API on http://127.0.0.1:8787
backend/.venv/Scripts/python backend/voice_agent.py start
```

Open http://localhost:5173, allow the microphone, and press **Sprich mit mir**.
Sessions end automatically after 15 minutes.

## Tests

```bash
cd backend
.venv/Scripts/python -m unittest discover -s tests -t .
```

36 tests cover the tutor configuration and prompt building, request validation, the voice
catalog, feedback parsing and error handling, the memory notes, and the Piper adapter.

## Project layout

```
src/
  components/GermanTutorScreen.tsx  the whole UI: setup, live conversation, feedback, prompt console
  voice/tutorSession.ts             LiveKit connection, transcripts, farewell
backend/
  server.py        FastAPI: config, voice catalog, prompt preview, room + token, feedback
  voice_agent.py   LiveKit Agents worker: STT -> LLM -> TTS
  scenarios.py     characters, scenarios, levels, correction modes, prompt assembly
  tutor_memory.py  per-character memory notes between sessions
  piper_tts.py     local Piper voices as a LiveKit TTS provider
  tests/
```

## Background

The first version of this tutor was built as an experiment on top of a hackathon project,
[medkit](https://github.com/bedriyan/medkit-app) by [bedriyan](https://github.com/bedriyan),
a voice-based clinical training simulator. This repository contains only the German tutor,
rewritten to run on its own; none of the simulator is included.

## License

MIT. See [LICENSE](LICENSE).
