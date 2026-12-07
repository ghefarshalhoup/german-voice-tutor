# Voice session interface

Everything a screen or widget needs from a live call goes through one class:
`TutorSession` in [`src/voice/tutorSession.ts`](../src/voice/tutorSession.ts).
The UI never touches WebRTC, OpenAI events or the backend directly.

## Lifecycle

```ts
import { TutorSession, type SessionEvent } from '../voice/tutorSession';

const audioCtx = new AudioContext();            // create it inside the click handler
const session = new TutorSession(audioCtx, listeners, {
  scenario: 'spaeti_nacht',                     // keys from GET /voice/tutor/config
  level: 'B1',
  vibe: 'der_nachbar',                          // the character
  correctionMode: 'subtle_recast',              // optional, as today
  stretch: 'gentle',                            // optional
  promptMode: 'default',                        // optional: 'appendContext' | 'custom' + their fields
});

// Milestone 2 call: only enums; the server builds the prompt and wrap-up note, picks the voice
// (weiblich → marin, maennlich → cedar) and uses semantic_vad (eagerness low, interrupt_response
// false: the session stops the partner only when the learner keeps talking, see barge-in). No opener:
// the first response.create has no instructions and the model greets on its own.
const call = new TutorSession(audioCtx, {}, { mood: 'geduldig', length: 10, voiceGender: 'weiblich' });

await session.init();          // mic permission, client secret, WebRTC; the partner then greets
// ... conversation ...
await session.sayFarewell();   // mutes the mic, partner says goodbye aloud, resolves when done
session.dispose();             // closes the call and releases the microphone (safe to repeat)
```

`init()` throws (and emits `error`) if the mic is refused, the backend cannot create a client
secret, or OpenAI rejects the call. Call `dispose()` after a failed `init()` too: it releases
anything already opened.

`voiceProvider`, `voiceKey` and `voiceId` are still accepted but ignored: Realtime speaks with
one configured voice (`REALTIME_VOICE`, default `marin`).

## Call controls (Milestone 2)

```ts
session.setMuted(true);        // enabled = false on the mic track; the browser mic light stays on
session.isMuted();
session.getLevels();           // { partner, you } loudness 0..1, read every animation frame
session.sendWrapUpNote();      // mood calls: the server's wrap-up note as a hidden system message
```

`getLevels()` reads analysers on the remote stream and the mic stream; they are not connected
to the speakers, so playback is unchanged. `sendWrapUpNote()` returns false when the session
has no note (the original screen) or is closed; the note does not trigger a reply by itself.
`dispose()` closes the data channel and the peer connection, stops every track, and pauses and
removes the audio element: the microphone indicator goes off.

In `npm run dev`, turn-taking events are logged (see `src/voice/audioDebug.ts`):
`window.__erAudioLog` holds the current call's entries.

## Subscribing

Two ways, use either or both.

**Listeners** (one consumer, passed to the constructor), as the current screen uses them:

```ts
const listeners = {
  onStatus: (status, detail) => {},   // ConversationStatus, below
  onSubtitle: (sub) => {},            // { who: 'partner' | 'you', text, partial? }
  onError: (message) => {},
  onToolResult: (result) => {},       // ToolResultEvent, below
};
```

**Event stream** (any number of widgets, subscribe and unsubscribe at will):

```ts
const unsubscribe = session.subscribeEvents((event: SessionEvent) => {
  switch (event.type) {
    case 'status':     /* event.status, event.detail */ break;
    case 'subtitle':   /* event.subtitle */ break;
    case 'messages':   /* event.messages: the whole transcript so far */ break;
    case 'toolResult': /* event.result */ break;
    case 'toolError':  /* event.tool, event.callId, event.error */ break;
    case 'error':      /* event.error */ break;
  }
});
```

Also: `session.subscribeMessages(fn)` (transcript only), `session.getMessages()`,
`session.getStatus()`.

## Connection state

`ConversationStatus`, in the order a call usually moves through it:

| Status | Meaning |
|---|---|
| `uninitialized` | no call (before `init`, after `dispose`) |
| `loading` | getting the client secret, opening the mic, connecting |
| `ready` | connected, nobody speaking |
| `speaking` | the partner's voice is playing |
| `listening` | the learner is speaking; while the partner talks, only once the learner has taken the floor (barge-in) |
| `thinking` | the learner stopped; the partner is preparing a reply |
| `error` | the call could not start or the connection failed; `detail` says why |

## Transcript

- `subtitle` with `partial: true` is the line being spoken right now (either side); without
  `partial` it is the final line. Show the live line from partials, the history from `messages`.
- `messages` is ordered by when each turn *started*. The learner's text arrives a moment after
  they stop speaking, but it keeps its place. A reply the learner interrupts is kept as far as
  it got.

## Tool results

The partner can call `save_phrase`. The browser sends the call to the backend, the backend
writes it, and only then does the partner hear `ok: true` and confirm aloud. The UI gets:

```ts
interface ToolResultEvent {
  tool: 'save_phrase';
  callId: string;
  status: 'saved' | 'already_saved';   // already_saved: the phrase was in the bank before
  replayed: boolean;                   // true: this call id had been applied (a retry)
  phrase: { id: number; phrase: string; meaning: string; character: string; createdAt: string };
}
```

A failed write emits `toolError` instead, and the partner is told it did not work.

## Backend endpoints behind it

| Endpoint | Used by |
|---|---|
| `POST /voice/realtime/session` | `init()`: returns `{ clientSecret, expiresAt, callsUrl, model, voice, opener, wrapUpNote }` (`wrapUpNote` only for mood calls; `opener` is "" for mood calls) |
| `POST /voice/tools/save_phrase` | tool calls: `{ callId, phrase, meaning?, character? }`, idempotent per `callId` |
| `GET /voice/phrases` | readback of the phrase bank (for a phrase-bank widget, too) |
