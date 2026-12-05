# einfach reden — Milestone 2 plan (handoff for Claude Code)

Goal: build the two working paths first — real Chat and the redesigned live call — plus a compact
Rückblick after each call. Use Figma, the existing Realtime session, and the existing feedback logic.
Keep the audio settings at baseline.

Read this whole file before changing anything. Then read `docs/voice-session-interface.md`,
`src/voice/tutorSession.ts`, and the existing feedback code (frontend call + FastAPI endpoint).
Report what you found before you start building.

## 0. Setup and permissions

- Work in the local clone. `feature/realtime-webrtc` should be checked out and clean; confirm with `git status`.
- Create the branch: `git switch -c feature/m2-chat-stimme`.
- You are authorized, without asking each time: creating/switching this local branch, local commits on it,
  installing dependencies, running the frontend build, the backend tests, and dev servers.
- Ask me first for: any push, any PR, deleting files, changing `.env`.
- `DESIGN.md` is optional. Look for it (any `DESIGN*.md` in my Downloads folder or the repo root).
  If you find it, copy it into the repo root. If not, use Figma as the only design source.

## 1. Design rules

- Figma (DeutschOS file) is the source for layout, labels and identity:
  warm ivory, terracotta actions, serif headings, simple controls.
- If DESIGN.md is present, use it only for the system ("Grammatik"): type scale, spacing steps, radii,
  input height, focus ring, "color blocks instead of shadows", accent only for the main action.
  Keep my identity ("Wortschatz"): my terracotta, my wordmark, my layout. Never copy a logo mark.
- Put all tokens in one `src/styles/tokens.css` (CSS variables). New components read only from it.
- Fonts: free substitutes only (a serif such as EB Garamond for headings, Inter for body).

## 2. Scope

### In scope
- Home: wordmark, "was soll es sein?", Chat (secondary) and Stimme (primary) buttons.
- Chat path: topic picker, real text conversation with a German coach.
- Stimme path: mood + length, phone-call screen, mute, captions, hang up, retry state, timer.
- Rückblick: compact card after each call, built on the existing feedback logic.
- Dev-only audio event logging (see section 6).

### Out of scope (later)
Fixing false turns (separate task), automatic transcript storage on the server, exercises, profile,
new agent tools beyond `save_phrase`, the "Im Chat üben" bridge, accounts, hosting.

## 3. Frontend

Do not rewrite the existing big component. Add new screens next to it. Keep the old screen
reachable at `#/alt`.

| Screen | Contents |
|---|---|
| Home | Wordmark, prompt, Chat + Stimme buttons |
| Chat · Start | „Ich möchte heute [wheel] üben?" + "Chat starten" |
| Chat · Gespräch | Messages (coach in serif, mine right), composer „Nachricht schreiben …" + Senden, typing indicator, per-message retry |
| Stimme · Start | Mood (locker / geduldig / streng), length (5 / 10 / 15 Min), "Gespräch starten" |
| Stimme · Anruf | Character placeholder in the orb, ripple following speech, status line, timer, round Stumm / Untertitel / red Beenden, captions panel |
| Stimme · Fehler | Clear message (connection failed / microphone blocked) + "Erneut versuchen" |
| Stimme · Rückblick | Corrections from the existing feedback logic, shown as suggestions; "Transkript anzeigen" toggle; "Transkript herunterladen" button (client-side file, no server write) |

Topic picker: **vertical wheel inside the sentence** (decided). Topics: Artikel, Satzbau, Wortschatz.
Must work with: arrow up/down keys, mouse wheel, drag/swipe, clicking a neighbor.
Semantics: `role="listbox"` + `aria-activedescendant`, visible focus ring.

Accessibility:
- Every icon button has an `aria-label` (Stummschalten / Stummschaltung aufheben, Untertitel an/aus, Anruf beenden).
- `prefers-reduced-motion`: ripple becomes three still bars plus a text status of who is speaking.

## 4. Backend (FastAPI)

- `POST /api/chat`: body `{ topic, messages: [{role, content}] }` → `{ reply }`.
  - OpenAI key only on the server (`.env`).
  - Topic must be in the allowed list. Cap each message length. Forward only the last ~20 turns.
  - Check the current OpenAI docs for the text model call before writing it. Use a small, cheap model.
- Existing session-key route: accept `mood` and `length` as enums. Build the tutor instructions
  server-side from them. The browser never sends prompt text. Leave all audio/VAD/transcription
  settings exactly as they are.
- Rückblick: reuse the existing feedback logic. The current feedback endpoint also writes character
  memory; for the Rückblick, call its underlying feedback function through a thin route (or a flag)
  that returns the structured corrections **without** the memory write. Do not duplicate the prompt.
- Tests: use the repo's existing `unittest` setup, with a fake OpenAI client (no real API calls):
  chat reply, input validation, mood/length → instructions mapping, Rückblick route returns
  corrections and does not write memory.

## 5. Agent behaviour

### Chat
- History lives in the browser; each turn sends the conversation; server keeps nothing.
- Coach: replies in German, short, one question at a time, corrects by recasting, stays on the topic.
- The chosen topic is sent as the first message: „Ich möchte heute <Thema> üben."

### Call: mood → instructions (prompt only)
| | locker | geduldig | streng |
|---|---|---|---|
| Tone | Café friend, du, light humor | Calm, warm, encouraging | Focused teacher, friendly but demanding |
| Language | Natural pace, everyday phrases | Slow, short sentences, simple words | Normal pace, expects full sentences |
| Corrections | Only meaning-breaking mistakes | Recast without pointing | Name the mistake, ask to repeat correctly |
| Initiative | Learner leads | Offers a word when stuck | Tutor leads, returns to weak spots |

### Call: length (prompt + app timer)
- Prompt: 5 Min = one topic, warm-up, ~4 exchanges; 10 Min = one topic with follow-ups;
  15 Min = topic + one side branch + short recap.
- App timer (the prompt alone cannot keep time): visible countdown; ~1 minute before the end,
  send a hidden wrap-up note to the tutor over the data channel; 2 minutes after the limit,
  hang up automatically and open the Rückblick.

### Call: mechanics
- Reuse the existing session for audio, interruption, captions and `save_phrase`.
- Mute: toggle `enabled` on the outgoing mic track. (The browser mic light stays on while muted — expected.)
- Hang up (and leaving the screen mid-call): close data channel + peer connection, stop every track,
  stop the audio element. The mic light must go off.
- Rückblick corrections are suggestions: transcription can smooth over the learner's mistakes.
  Say so in the card in one short line.

## 6. False turns: logging only in this milestone

Baseline stays: browser echo cancellation, noise suppression and auto gain on; `server_vad` with the
API default threshold; German transcription. Do not change any of these in Milestone 2.

Add dev-only logging (behind a flag, off in production builds) for `input_audio_buffer.speech_started`,
`speech_stopped`, response start/cancel, with timestamps and whether the tutor was speaking at that moment.

My later test (separate task): stay silent **while the tutor is talking**, once with speakers and once
with headphones, ideally the same mic. If false turns disappear with headphones, that points to echo
(it does not prove it). Tuning (noise reduction, threshold, semantic VAD, push-to-talk) is a follow-up.

## 7. Done when

- I choose Artikel, get a real German reply, and send a follow-up.
- I start a German call with a mood and length, interrupt the tutor, mute and unmute,
  toggle captions, and hang up. The mic light goes off.
- A Rückblick card appears after the call with corrections and the transcript toggle.
- Frontend build passes. Backend `unittest` suite passes.
- You give me the exact startup commands for Windows PowerShell: which window, every `cd`,
  one command at a time, and what I should see after each.
- You tell me which checks you ran yourself and which ones only I can do (anything with the microphone).
