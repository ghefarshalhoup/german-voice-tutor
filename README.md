# Einfach Reden

**A voice tutor for B1 German. You talk, it answers in real time, and it remembers what you still need to practise.**

[![Tests](https://github.com/ghefarshalhoup/german-voice-tutor/actions/workflows/tests.yml/badge.svg)](https://github.com/ghefarshalhoup/german-voice-tutor/actions/workflows/tests.yml)

![The Speak screen, with a Start call button and settings for mood, length and voice](docs/voice-speak.png)

*Einfach reden* means "just talk". Most language apps keep speaking and grammar apart. Here they share one memory: a mistake you make in a call can become the next written exercise, and what you practise in writing shapes the next call.

## What it does

- **Speak:** a live phone-style call with captions. Choose the tutor's mood, the length and the voice. Say "save that phrase" and it does.
- **Learn a rule:** a short chat about what you need, then an exercise that is graded as you go.
- **Quick challenge:** straight to an exercise on your current weak spot.
- **Profile:** every B1 grammar point, marked from "not checked" to "confirmed".

![The coach asks what you want to work on before it builds an exercise](docs/studio-coach.png)

## The decision that shaped it

**A cough shouldn't interrupt your tutor.** Voice assistants often stop talking at any sound. A learner makes a lot of sounds: "hm", "ja", a breath while searching for a word.

So the automatic interruption is switched off, and the browser decides. The tutor stops only after about half a second of real voice within a second and a half. The trade-off is that a real interruption also takes about half a second to land. The logic is in [tutorSession.ts](src/voice/tutorSession.ts), and a [test with a fake microphone](scripts/barge-in-harness.mts) covers both cases.

## When does it believe you know something?

One correct answer proves little. A grammar point counts as **shown** after two correct uses in different sentences without help, and as **confirmed** after another one on a later day. Answers given with a hint are recorded, but don't count. These rules are plain code, not a model's opinion: [learning.py](backend/learning.py).

![The profile screen with the next step and progress in each grammar point](docs/profile-hub.png)

## Run it

You need Node 20 or newer, Python 3.11 or newer, and an OpenAI API key with Realtime access. Calls cost money on your OpenAI account.

```bash
npm install
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env.local         # then set OPENAI_API_KEY
python server.py                   # http://127.0.0.1:8787
```

In a second terminal, from the main folder, run `npm run dev` and open http://127.0.0.1:5173.

The tests need no key and make no API calls:

```bash
cd backend && python -m unittest discover -s tests -t . && cd ..
npx tsx scripts/barge-in-harness.mts
npx tsx scripts/m2-call-harness.mts
```

## How it works

```mermaid
flowchart LR
    B["Browser<br/>React + TypeScript"] <-- "live audio (WebRTC)" --> R["OpenAI Realtime"]
    B <--> S["FastAPI server"]
    S -- "coaching, grading, call report" --> O["OpenAI text models"]
    S <--> D["Your progress<br/>local file + SQLite"]
```

Audio goes straight from the browser to OpenAI, so it doesn't make a detour through the server. The API key never reaches the browser, which only gets a short-lived one.

| Where to look | What is there |
|---|---|
| [src/voice/](src/voice/) | The live call, interruptions and sound levels |
| [backend/learning.py](backend/learning.py) | The rules for what you have shown |
| [backend/studio.py](backend/studio.py) | The coach, its exercises and grading |
| [docs/voice-session-interface.md](docs/voice-session-interface.md) | How screens talk to a call |
| [docs/design/](docs/design/DESIGN.md) | Colours, type and visual checks |

An earlier version ran on LiveKit with separate speech and language models. That code is still in [voice_agent.py](backend/voice_agent.py), but the app no longer uses it.

## Limits

- It is built for one learner on one computer. There are no accounts and no hosted version.
- Corrections come from a language model and can be wrong.
- The level it shows is a practice estimate, not an exam result.

## About

Made by [Ghefar Shalhoup](https://github.com/ghefarshalhoup). Built with Claude as a coding assistant, which is credited in the commits.

[MIT licence](LICENSE)
