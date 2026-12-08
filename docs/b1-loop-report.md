# Report: the shared B1 learning loop (branch `feature/b1-loop`)

For Codex and the next reviewer. It covers what the brief asked, where each part lives, what was
tested and what still needs a live check. Only one subskill is built end to end, as agreed:
**Dativ nach „mit“ · bestimmter Artikel**. The rest of B1 waits for an OK.

## Branch

`feature/b1-loop` starts from `feature/app-redesign` (e8067ec, the "quiet and sharp" redesign),
merges `feature/voice-barge-in` (5c9fc98), then adds:

| Commit | What |
|---|---|
| d2d34b6 | The B1 loop: index, evidence store, rules, Studio plan, guided Stimme, Profil |
| 7b7292f | Profil cards that fold, coach chat bubbles, resizable Studio, faster call turns |
| fd23c9a, fa04a5a | Design scale (5 font sizes, 3 radii, one spacing scale), readable helper text |

## The brief, point by point

**1. Profil.** `Als Nächstes` is the one shared next step: subskill, a short reason, and two
buttons, `Im Studio üben` and `Im Gespräch anwenden`, both opening with `?skill=<id>`. Under it is
the B1 index (`backend/b1_index.json`, from the VHS-Lernportal B1 grammar), as area cards that fold,
each skill folding open to its subskills with dated evidence (Schriftlich / Gesprochen, the
learner's own sentence, ohne / mit Hilfe, richtig / falsch). Untested skills read „Noch nicht
geprüft“. The old Studio notes and the session history stay below.

**2. Evidence, one tested place: `backend/learning.py`.** An observation has subskill, session,
date, source, channel, the learner's actual answer, outcome and help.
- Studio: `studio_observations()` reads the conversation itself (the ANTWORTEN message and the
  graded results). Only items the coach tagged with a subskill count; skipped items count nothing;
  `assisted` marks help for that item only.
- Stimme: the model proposes quotes (`extract_call_candidates`, strict schema), and
  `verify_call_evidence()` keeps a quote only if it is in a learner line and matches the
  subskill's pattern. If the coach's previous line had the same words, it counts as guided.
  „mit meinem Bruder“ does not match the definite-article pattern; it belongs to
  `dativ_mit_possessiv`.
- Status: `subskill_status()`. Gezeigt = two independent correct uses on different examples.
  Später bestätigt = a new independent success on a later day, on an example not used for
  Gezeigt. An independent mistake after Gezeigt sets "erneut prüfen".

**3. Studio starts with the coach alone.** The coach sends a `plan` (subskill, topic, style,
items, minutes); the app shows it as a card the learner can change; `Starten` sends
`PLAN ANGENOMMEN …`. The server strips any worksheet sent before that message. Submit → feedback
→ next exercise is unchanged. `studio_skill.md` is aligned to B1 and the app's exercise types
(choice, gaps, free_text); the method table (Understand → Isolate → Integrate → Improvise →
Retain) is unchanged.

**4. Stimme uses the same target.** From Profil: a guided call. `coach.call_prompt(mood, length,
target)` adds a B1 level line and the subskill's role, goal and first question; the coach must not
supply the form. A free call: B1 level, the learner picks the topic and the coach follows it.
Evidence is taken in the Rückblick only; no live note_mistake tool.

**5. Reliable finish.** `learning.record_session()` saves once per session id (Studio `finishId`,
Stimme `callId`); a retry replays the stored result. A call with no relevant evidence is saved and
changes no skill. „Profil gespeichert“ shows only when the server says it saved. If the evidence
model fails, the Rückblick still shows the feedback, says „Noch nicht im Profil gespeichert“ and
offers a retry with the same callId.

**The next step stays stable.** `next_step_after()` keeps the saved step unless the session added
evidence for its subskill. The rules pick subskill and activity; the coach's `next_target` reason is
used only when it agrees with the rule.

## Decisions to review

- One rule beyond the brief: after one written success and no spoken use yet, the next step is
  Stimme (not Studio), so the acceptance path Studio → Stimme reads naturally.
- Voice turn-taking: `semantic_vad` eagerness is now `medium` by default (was `low`, up to ~8 s of
  waiting; testers said "I speak and wait, there's no flow"). Set it with `REALTIME_EAGERNESS`
  (`low`, `medium`, `high`, `auto`). In `npm run dev` the console prints
  `[audio-log] reply after X s` and `window.__erReplyDelays` collects them.
- Storage is a JSON file, `LEARNING_PATH` (default `backend/data/learning.json`), atomic writes
  under a lock. „Profil zurücksetzen“ moves it to a dated backup; nothing is deleted.

## Tests

- Backend: 120 tests pass (`backend/tests`, every OpenAI call faked), 31 new in
  `test_learning.py`: status rules, guided vs independent, later-day confirmation, recheck,
  stable next step, coach reason, replay, Studio observations, quote verification („Ich laufe“,
  quotes not in the transcript, the coach's own line, possessive vs definite), the Rückblick save,
  the guided call prompt, refused targets.
- `npm run build` passes; `scripts/barge-in-harness.mts`, `m2-call-harness.mts` and
  `session-harness.mts` (against a mock on 8797) pass.
- Browser, with a fake OpenAI: the acceptance path Profil → Studio (plan, Starten, „dem“, finish)
  → written example in Profil → guided Stimme start → Rückblick with „Ich laufe“ (saved, no
  change) and „Ich fahre mit dem Zug“ (spoken example, Gezeigt, a retry adds nothing).

## Not yet checked live

- The real Studio model: does it send one plan, wait for Starten, tag items and set `assisted`?
- The real evidence model on a real call transcript.
- The guided call with the microphone, and how `medium` eagerness feels.
- The Rückblick's „Im Profil gespeichert“ box after a real call (its data is tested).

## Next, after an OK

Add subskills for the next B1 skills in `b1_index.json` (each with a description, a pattern for
spoken evidence and a call brief); the rules, the Profil and both agents pick them up without code
changes.
