# einfach reden

**A calm B1 German voice & grammar tutor where written drills and real-time spoken conversations share one evidence-based learning loop.**

![einfach reden — Sunrise clouds cover](docs/cover-hero.png)

> **Demo video:** _Coming soon — 2-minute walkthrough link will go here._

---

## What It Does

Most language apps split speaking and grammar into disconnected tools. **einfach reden** unites them in one quiet, frosted-glass workspace floating over a multi-plane parallax sunrise sky:

![Pathway portal — Learn a rule, Speak, and Quick challenge](docs/pathways.png)

### 1. Learn a rule (`#/studio`)
- Starts with a **calm conversational check-in** with your coach (no premature lesson forms) plus quick-reply starter pills and a `Feedback DE / EN` toggle.
- Once you align on a rule or topic, the coach offers an editable **Plan card** (topic, style: `Gaps`, `Choice`, `Free text`, `Mixed`, item count, and time).
- Clicking **Start exercise** glides open **two side-by-side frosted-glass cards**: a keyboard-driven German worksheet (`1–9`, `↑/↓`, `Enter`, `←/→`) on the left and your coach on the right.
- Every submitted round is graded inline (`✓` / `✗` / `◐`) with plain-language takeaways, expandable visual breakdowns (`scorecard`, `error_table`, `comparison`, `noun_cards`), and a full session **Report** on **End session** (idempotent via `finishId`).

![Learn a rule — conversational coach floating in frosted glass](docs/studio-coach.png)

### 2. Quick challenge (`#/studio?quick=1`)
- Skips the planning chat and proposes a ready-to-start exercise plan immediately on Turn 1 for your current B1 focus (or resumes your open Studio session).

### 3. Speak (`#/stimme`)
- **Real-time speech-to-speech over WebRTC** with OpenAI Realtime (`gpt-realtime`), `semantic_vad` turn detection, OpenAI noise reduction, and deliberate browser-side barge-in (so a cough or *"mhm"* never cuts the coach off).
- Remembered **Mood** (`Casual` / `Patient` / `Strict`), **Length** (`5` / `10` / `15 min`), and **Voice** (`Female` → `marin`, `Male` → `cedar`), plus **guided B1 roleplays** that naturally elicit your current grammar target without lecturing.
- During a call: a clean floating **live audio waveform**, **boxless newest-on-top live captions** in `Newsreader` serif, countdown timer with hidden 1-minute wrap-up cue, and voice-triggered **phrase saving** (`save_phrase` tool → SQLite, idempotent per tool call id).
- Hanging up opens a **Report** showing your **Highlight** (`oneBigWin` + level estimate), itemized suggestions, verified spoken B1 evidence, saved phrases, and a `.txt` transcript download.

![Speak — voice orb stage and call settings](docs/voice-speak.png)

### 4. Profile & Shared B1 Evidence Loop (`#/profil`)
- One deterministic learner model ([backend/learning.py](backend/learning.py), [backend/b1_index.json](backend/b1_index.json)) tracks B1 grammar subskills across **both written (Studio) and spoken (Speak)** channels:
  `Not checked` → `Building` → `Shown` *(2 independent correct uses on distinct examples)* → `Confirmed` *(1 more independent use on a later day + new example)*.
- Guided/assisted answers are logged transparently without inflating independent mastery.
- Browse everything through a **3-card horizontal deck switcher** (**B1 Grammar** with direct `Studio` / `Speak` launchers per subskill, **Saved Phrases**, and **Sessions**), plus safe **Reset profile** (keeps dated disk backups).

![Profile — Next step, 3-card deck switcher, and written/spoken B1 evidence](docs/profile-hub.png)

---

## Architecture

```mermaid
flowchart LR
    UI["Browser<br/>React 18 + TS + CloudStage"]
    API["FastAPI Backend<br/>backend/server.py"]
    RT[("OpenAI Realtime<br/>WebRTC Audio + Events")]
    LLM[("OpenAI Responses API<br/>Structured Outputs")]
    DB[("Local Store<br/>learning.json + SQLite")]

    UI -- "POST /api/studio" --> API
    API -- "Coach turn + grading" --> LLM
    API -- "Written B1 evidence" --> DB

    UI -- "POST /voice/realtime/session" --> API
    API -- "Ephemeral client secret" --> RT
    UI <-- "WebRTC audio + captions + save_phrase" --> RT
    UI -- "POST /voice/tools/save_phrase" --> API
    UI -- "POST /api/rueckblick" --> API
    API -- "Feedback + verified spoken evidence" --> LLM
    API -- "Spoken B1 evidence + phrases" --> DB
    UI -- "GET /api/learning & /voice/phrases" --> API
```

---

## Design & Visual System

- **Sunrise Clouds & Frosted Glass**: Multi-plane parallax hero (`sky-plate.jpg`, verified RGBA alpha `clouds-mid.png`, and laterally parting `clouds-fore-left.png` / `clouds-fore-right.png`) driven by one `requestAnimationFrame` scroll loop with `prefers-reduced-motion` static fallback and separate mobile art direction.
- **Typography**: Self-hosted `Newsreader` (italic display & German language content) paired with `Plus Jakarta Sans` (English UI chrome).
- **Documentation**: Full design tokens and rules live in [DESIGN.md](DESIGN.md); objective pixel-verification criteria live in [bar.md](bar.md).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, WebRTC, Canvas waveform, CSS custom properties |
| Backend | Python 3.11+, FastAPI, Pydantic, SQLite, atomic JSON persistence |
| Real-Time Voice | OpenAI Realtime (`gpt-realtime`, voices `marin` / `cedar`), `gpt-4o-mini-transcribe` |
| Adaptive Studio & Evidence | OpenAI Responses API with Strict Structured Outputs (`STUDIO_MODEL`, `EVIDENCE_MODEL`) |
| Call Feedback Report | OpenAI (`TUTOR_FEEDBACK_MODEL`, default `gpt-4o`) |

---

## Run Locally

Requires **Node.js 20+**, **Python 3.11+**, and an **OpenAI API key** with Realtime access.

```bash
# 1. Frontend
npm install

# 2. Backend
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt   # macOS/Linux: .venv/bin/pip
cp .env.example .env.local                      # set OPENAI_API_KEY
```

Start both servers from the repository root:

```bash
npm run dev                                     # http://127.0.0.1:5173
backend/.venv/Scripts/python backend/server.py  # http://127.0.0.1:8787
```

Open http://127.0.0.1:5173.

---

## Tests & Harnesses

```bash
# Backend unit tests (mocked OpenAI calls, zero API spend)
cd backend
.venv/Scripts/python -m unittest discover -s tests -t .

# Frontend voice & barge-in harnesses
npx tsx scripts/m2-call-harness.mts
npx tsx scripts/barge-in-harness.mts
```

---

## Project Layout

```text
public/clouds/           Multi-plane sunrise sky plate + verified RGBA cloud layers
src/
  app/cloud/             CloudStage parallax engine (scroll + room modes)
  app/screens/           Home (Cover + Pathway Portal + Profile deck), Speak, CallScreen, Report, Profile
  app/studio/            Learn a rule: StudioScreen, ExercisePanel, visual Blocks, round derivation
  voice/                 WebRTC TutorSession, barge-in, audio level metering, dev audio log
  styles/                tokens.css, cloud.css, app.css, studio.css
backend/
  server.py              FastAPI routes (/api/studio, /api/learning, /api/rueckblick, /voice/*)
  learning.py            Deterministic B1 evidence store, mastery status ladder, shared next step
  b1_index.json          VHS-Lernportal B1 grammar index and guided roleplay briefs
  studio.py              Studio coach contract, strict JSON schema, guards, learner profile
  coach.py               Voice call prompts, moods, lengths, semantic VAD settings
  realtime.py            OpenAI Realtime ephemeral client secret builder
  phrase_bank.py         Idempotent SQLite phrase bank
  tests/                 Unit tests for learning loop, Studio, Realtime, phrase bank, and feedback
DESIGN.md / bar.md       Sunrise Clouds & Frosted Glass design system and visual acceptance bar
```

<details>
<summary><strong>Earlier prototypes (still accessible by direct hash route)</strong></summary>

- **`#/alt`** ([GermanTutorScreen.tsx](src/components/GermanTutorScreen.tsx)): The original character/scenario/memory voice tutor (*Der alte Dichter*, *Der Nachbar aus Cottbus*, *Die Sufi-Freundin*, *Dein zukünftiges Ich*) with an editable Prompt Console and saved presets. Archived screenshots live in `docs/legacy/`.
- **`#/chat`** ([ChatFlow.tsx](src/app/screens/ChatFlow.tsx)): Stateless topic-wheel German text chat (`Artikel`, `Satzbau`, `Wortschatz`).
- **`v1-cascade-pipeline`** tag: Earlier LiveKit + Deepgram STT + LLM + Cartesia/Inworld/Piper cascade (`backend/voice_agent.py`).

</details>

---

## License

MIT. See [LICENSE](LICENSE).
