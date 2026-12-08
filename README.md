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

Open http://localhost:5173. The start page offers **Studio** and **Stimme**, with **Profil** in
the corner (Milestone 4, below).
The original single-screen tutor is still at http://localhost:5173/#/alt (press
**Sprich mit mir**). Saved phrases: http://localhost:5173/voice/phrases

## Milestone 2: Chat and Stimme

New screens live next to the original component (`src/app/`), styled only from
`src/styles/tokens.css` (Figma "DeutschOS" for identity; `DESIGN.md` for spacing, type
scale, radii and focus rings). The plan is in [docs/milestone-2-plan.md](docs/milestone-2-plan.md).

| Route | Screen |
|---|---|
| `#/` | Home: Studio or Stimme, and Profil in the corner |
| `#/studio` | the Studio: worksheet and coach (see below) |
| `#/profil` | what the app saved: next step and review date, skills, Studio sessions, phrases saved in calls, Profil zurücksetzen |
| `#/chat` | not on Home any more: „Ich möchte heute [Artikel / Satzbau / Wortschatz] üben?", then a text chat with a German coach |
| `#/stimme` | „Gespräch starten“ (mood, length and voice behind „Einstellungen“, remembered), the call (Coach spricht / Du sprichst, Stumm, Untertitel, Auflegen, a note when a phrase is saved), then the Rückblick with the phrases saved in the call |
| `#/alt` | not on Home any more: the original screen |

- **Chat** (`POST /api/chat`): the browser keeps the history and sends it each turn; the
  server keeps nothing. Allowed topics only, 1000 characters per message, last 20 turns.
  Model: `CHAT_MODEL` (default `gpt-6-luna`) through the Responses API.
- **Stimme**: the browser sends only `mood`, `length` and `voiceGender` to
  `POST /voice/realtime/session`; the server builds the instructions and the wrap-up note from
  fixed text in `backend/coach.py` (`call_prompt`): language and accent, the mood's style and
  corrections, the length, the timing note, and the save_phrase tool. No character, scenario,
  level, memory or scripted first line: the model greets on its own. `weiblich` speaks with
  the voice `marin`, `maennlich` with `cedar` (the voice is fixed for the whole call). Turn
  detection is `semantic_vad` with eagerness `low`, so a thinking pause is not taken as the
  end of a turn; the original screen keeps `server_vad`.
  Interrupting is deliberate (barge-in): the server no longer cuts the coach off at any sound
  (`interrupt_response: false`). While the coach talks, the browser listens to the microphone
  and stops the coach only after about half a second of voice, so a „mhm“, a cough or the
  coach's own echo does not interrupt. OpenAI's noise filter (`far_field` by default,
  `REALTIME_NOISE_REDUCTION`) cleans the audio before turn detection, for every call.
  The app keeps time: about one minute before the end it sends the wrap-up note as a hidden
  system message; two minutes after the limit it hangs up and opens the Rückblick.
- **Rückblick** (`POST /api/rueckblick`): the same feedback function and prompt as
  `/agent/tutor/feedback`, but the message carries only the mood's feedback style and the
  transcript (no scenario, character or level), and there is no character-memory write. Nothing about the call is
  stored on the server; the transcript can be downloaded as a text file in the browser.
  The corrections are suggestions: input transcription can smooth over the learner's
  mistakes, so the report can miss some.
- **Dev-only audio log** (for "false turns"): in `npm run dev` every speech start/stop,
  response start/done/cancel and tutor-audio start/stop is logged to the browser console
  with a timestamp and whether the tutor was speaking. All entries of the current call are in
  `window.__erAudioLog` (`console.table(window.__erAudioLog)`). Off in production builds;
  set `VITE_AUDIO_LOG=0` to turn it off in dev.

## Milestone 3 and 4: Studio

`#/studio` has the worksheet (Übung) as the main canvas and the coach in a narrow rail on the
right. The coach follows the Adaptive Learning Studio skill
(`backend/studio_skill.md`) plus a short app contract in `backend/studio.py`:

1. It talks first: what was practised last time, a review if one is due, and two or three
   options for today.
2. Learner and coach agree on the scope, the style (choice or gaps; free text for production)
   and the set size (items per Übung). The coach then puts the first Übung on the left.
3. **Abgeben** sends the answers (with item ids and the minutes used so far). The coach grades
   them: every item on the worksheet gets ✓, ✗ or ◐ and the right answer, and the top of the
   sheet shows the score („4 / 6 richtig“), two short lines (what went well, what to look at
   again) and **Weiter**. Charts and tables of that grading sit behind **Bericht anzeigen**; the
   chat keeps one line on what comes next. The next Übung is already chosen from that result.
4. A session is as many Übungen as the learner wants. Only **Sitzung beenden** ends it, with
   the Rückblick (score, trend, progress) and a rewritten learner profile.

- `POST /api/studio` takes the whole conversation (empty to start) and returns one reply:
  `{ chat: blocks[], exercise | null, results | null, summary | null, session_done, profile | null }`,
  where `summary` is `{ good, practise }` on a graded turn and null otherwise,
  enforced with Structured Outputs and validated again on the server. Model: `STUDIO_MODEL`
  (default `gpt-6.2-sol`).
- Guards in code (`apply_guards`): charts with fewer than two points are dropped, scores are
  kept between 0 and the total, and a profile is only saved at the end of a session.
- Only the **Sitzung beenden** button ends a session. It sends a separate `finishId` with the
  request; text typed in the chat never ends a session, even if it starts with
  `SITZUNG BEENDEN`. The server ignores a finish the coach sends at any other time. A finish
  without a profile is an error the browser can retry; „Profil gespeichert“ appears only when
  the server confirms the write.
- A retry sends the same `finishId` again, and the server saves each finish id only once, so
  a reply lost on the way back never counts the session twice.
- A reload while the coach is still grading (or after a failed request) brings the retry back:
  „Erneut senden“ on the worksheet, „Erneut versuchen“ in the chat.
- The conversation is the session model. It lives in the browser (localStorage, so a reload
  resumes the session).
- The learner model is one JSON file on this machine, `backend/data/studio_profile.json`
  (`STUDIO_PROFILE_PATH` to move it): the coach's notes, each skill with its status and
  evidence, the next step and review date, the Übung counter and the scores of every session
  for the trend charts. `GET /api/studio/profile` returns it; `POST /api/studio/profile/reset`
  starts over and keeps the old file next to it as `studio_profile.backup-<time>.json`.
- Earlier rounds stay reachable with ← / →, the dots, or a swipe, with their answers and
  corrections. The rounds are derived from the conversation (`src/app/studio/pages.ts`);
  nothing extra is stored.
- **Feedback DE / EN** (in the coach rail, remembered): the language of the coach's
  explanations, sent as `feedbackLanguage`. Exercises, examples and solutions stay German.
- After Sitzung beenden the Rückblick is the last page of the sheet; the chat links to it.
- Keyboard: 1–9 pick an option and move on, ↑ / ↓ change the question, Enter submits,
  ← / → change the page.
- Below 1080 px the rail moves under the sheet.
- The coach grades, not the server, so a grade can occasionally be wrong, as in a plain
  ChatGPT conversation.

## Milestone 4: one finished app

One app with two ways to practise and one place to see what was saved:

- **Home** (`#/`): a greeting, two tiles (Studio with the next step, Stimme with its
  settings) and a progress line. A top bar with Studio | Stimme | Profil is on every screen
  (hidden during a call). Chat and the original screen are off Home; `#/chat` and `#/alt`
  still work.
- **Studio** (`#/studio`): see above. Corrections appear on the worksheet, a session runs as
  many Übungen as you like, and only Sitzung beenden ends it.
- **Stimme** (`#/stimme`): one „Gespräch starten“ button; mood, length and voice behind
  „Einstellungen“ (remembered). During the call: one indicator (Coach spricht / Du sprichst),
  Stumm, Untertitel, Auflegen, and a short note when the coach saves a phrase. The Rückblick
  lists the phrases saved in the call.
- **Profil** (`#/profil`): the next step and review date, each skill with its status, every
  Studio session with its scores, and the phrases saved in calls. „Profil zurücksetzen“ starts
  the Studio over and keeps the old file as a backup.

Milestone 4 is done when you can finish a Studio session, make a call and save a phrase, then
reload and find both in Profil.

## Design

„Quiet and sharp“: a light grey page with white surfaces and soft shadows instead of borders,
one blue accent for the main action, focus and progress, green and red only next to ✓ / ✗.
Inter for the interface, Newsreader (serif) only for German text: prompts, options, answers,
solutions and the words the coach puts in bold. Every value lives in `src/styles/tokens.css`.

## Tests

```bash
cd backend
.venv/Scripts/python -m unittest discover -s tests -t .
```

The tests cover the tutor configuration and prompt building, the Realtime session request
(prompt, voice, tool, errors), the phrase bank (retries with the same call id, concurrent
retries, the same phrase from a new call), request validation, feedback parsing, the memory
notes, the Piper adapter, and the Studio (the strict reply schema, per-item results, the
guards against one-point charts and impossible scores, saving and resetting the profile).

`scripts/session-harness.mts` drives the real `tutorSession.ts` with a fake WebRTC peer and a
fake OpenAI, against the running API: greeting, a turn, an interruption, a `save_phrase` call
delivered twice, hang-up and microphone release, readback. It writes a real phrase, so point
`BACKEND` at an API whose `TUTOR_DB_PATH` is a scratch file, not your own phrase bank.
`scripts/m2-call-harness.mts` checks the Milestone 2 call mechanics the same way, without a
backend: mood + length + voice as the only settings, the unscripted greeting, mute, the hidden wrap-up note, an interruption,
and that hang-up stops every track.
`scripts/barge-in-harness.mts` checks the barge-in, without a backend: a short sound does not
stop the coach, talking on does (cancel, clear, truncate), muted never does.

```bash
BACKEND=http://127.0.0.1:8797 npx tsx scripts/session-harness.mts   # API with a scratch TUTOR_DB_PATH
npx tsx scripts/m2-call-harness.mts      # no API needed
npx tsx scripts/barge-in-harness.mts     # no API needed
```

## Project layout

```
src/
  app/screens/                      Home, Stimme (start, call, Rückblick), Profil, Chat (hash routes)
  app/studio/                       the Studio: screen, worksheet, chat blocks, rounds
  styles/tokens.css                 design tokens; app.css and studio.css use only these
  voice/audioDebug.ts               dev-only turn-taking log
  components/GermanTutorScreen.tsx  the original UI (#/alt): setup, live conversation, feedback, prompt console
  voice/tutorSession.ts             Realtime WebRTC call, transcript, tools, farewell
backend/
  server.py        FastAPI: config, prompt preview, Realtime session, tools, feedback, chat, Rückblick
  coach.py         Milestone 2: chat coach prompt, call moods and lengths
  studio.py        Studio coach contract, reply schema, guards, learner profile and reset
  studio_skill.md  the Adaptive Learning Studio skill the coach follows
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
