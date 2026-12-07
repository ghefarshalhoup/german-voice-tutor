/**
 * Studio (#/studio): two panels.
 *
 *   Übung (left)    the worksheet: one Übung at a time, then its corrections item by item
 *   Coach (right)   the conversation: the coach's text, short scores and pictures, your messages
 *
 * A session is several Übungen in a row. After Abgeben the coach grades the round (✓/✗ on the
 * worksheet, a short score in the chat) and already sends the next Übung; the worksheet stays
 * on the graded round until "Weiter". Only "Sitzung beenden" ends the session with a Rückblick:
 * the button sends its turn with a finish id (a request field typed text cannot set), a retry
 * reuses that id so the session is saved once, and "Profil gespeichert" shows only when the
 * server confirms it wrote the profile.
 * Earlier rounds stay reachable with the pager, the arrow keys or a swipe.
 *
 * The conversation lives in the browser and in localStorage (a reload resumes the session);
 * every turn sends it to POST /api/studio. The coach (backend/studio.py) does the teaching.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
import { sendStudio } from '../api';
import { navigate } from '../router';
import { BackLink, Button } from '../ui';
import { BlockView } from './Blocks';
import { ExercisePanel, answersMessage, type ExerciseState } from './ExercisePanel';
import { deriveRounds, isAnswersTurn, isFinishTurn, roundLabel, type Round } from './pages';
import type { Answers, StudioTurn } from './types';

const STORAGE_KEY = 'er-studio-session-v2';
const MAX_MESSAGE_CHARS = 2000;
const FINISH_MESSAGE = 'Ich möchte die Sitzung jetzt beenden. Bitte gib mir den Rückblick.';
const SWIPE_PX = 60;
const WHEEL_PX = 90;

function newFinishId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface Saved {
  turns: StudioTurn[];
  answers: Record<number, Answers>; // per round
  startedAt?: number;
}

function loadSaved(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

/** Arrow keys belong to the field that has focus (radio groups, text). */
function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && !!target.closest('input, textarea, select, [contenteditable="true"]');
}

export function StudioScreen() {
  const saved = useRef(loadSaved()).current;
  const [turns, setTurns] = useState<StudioTurn[]>(saved?.turns ?? []);
  const [answers, setAnswers] = useState<Record<number, Answers>>(saved?.answers ?? {});
  const [startedAt, setStartedAt] = useState<number>(saved?.startedAt ?? Date.now());
  const [pending, setPending] = useState(false);
  // A conversation that ends with the learner's turn was never answered (the request failed, or
  // the page was reloaded while waiting): offer the retry again instead of a stuck worksheet.
  const [failed, setFailed] = useState<StudioTurn[] | null>(() =>
    saved && saved.turns.length > 0 && saved.turns[saved.turns.length - 1].role === 'user' ? saved.turns : null,
  );
  const [draft, setDraft] = useState('');
  const [view, setView] = useState<number | null>(null); // null: follow the newest round
  const listRef = useRef<HTMLDivElement>(null);
  const exerciseCol = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  const { rounds, roundOfTurn } = useMemo(() => deriveRounds(turns), [turns]);
  const finalTurn = turns.find((t) => t.reply?.session_done);
  const done = finalTurn !== undefined;
  const index = rounds.length === 0 ? -1 : Math.min(view ?? rounds.length - 1, rounds.length - 1);
  const round: Round | undefined = rounds[index];
  const newest = rounds[rounds.length - 1];

  // Slide direction for the round change animation; each round starts at its top.
  const shown = useRef(index);
  const direction = index >= shown.current ? 'next' : 'prev';
  useEffect(() => {
    shown.current = index;
    exerciseCol.current?.scrollTo({ top: 0 });
  }, [index]);

  // A reply that grades a round and brings the next one keeps the graded round on screen, so
  // the corrections sit next to the answers; "Weiter" goes on. A new Übung alone: show it.
  const turnCount = useRef(turns.length);
  const roundCount = useRef(rounds.length);
  useEffect(() => {
    const grewTurns = turns.length > turnCount.current;
    const grewRounds = rounds.length > roundCount.current;
    turnCount.current = turns.length;
    roundCount.current = rounds.length;
    if (!grewTurns) return;
    const last = turns.length - 1;
    const graded = rounds.findIndex((r) => r.gradedBy === last);
    if (graded >= 0) setView(graded === rounds.length - 1 ? null : graded);
    else if (grewRounds) setView(null);
  }, [turns, rounds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ turns, answers, startedAt } satisfies Saved));
    } catch {
      // Storage full or blocked: the session still works, it just will not survive a reload.
    }
  }, [turns, answers, startedAt]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, pending]);

  const go = (next: number) => {
    if (rounds.length === 0) return;
    const clamped = Math.max(0, Math.min(rounds.length - 1, next));
    setView(clamped === rounds.length - 1 ? null : clamped);
  };

  // ← / → move through the rounds unless a field has focus.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      if (event.key === 'ArrowLeft') go(index - 1);
      if (event.key === 'ArrowRight') go(index + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** Send the conversation (ending with the learner's turn, or empty to start) to the coach. */
  const ask = async (history: StudioTurn[]) => {
    setPending(true);
    setFailed(null);
    try {
      // A finish (or its retry) sends the button's id; any other turn sends none.
      const finishId = history[history.length - 1]?.finishId;
      const res = await sendStudio(
        history.map(({ role, content }) => ({ role, content })),
        finishId,
      );
      setTurns([...history, { role: 'assistant', content: res.raw, reply: res.reply, profileSaved: res.profileSaved }]);
    } catch {
      setFailed(history);
    } finally {
      setPending(false);
    }
  };

  // Start: the coach speaks first. A timer so React's development double-mount asks once.
  useEffect(() => {
    if (turnsRef.current.length > 0) return;
    const timer = window.setTimeout(() => void ask([]), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const say = (content: string, display?: string, finishId?: string) => {
    if (pending) return;
    const history = [...turnsRef.current, { role: 'user' as const, content, display, finishId }];
    setTurns(history);
    void ask(history);
  };

  const onSubmitAnswers = () => {
    if (pending || !round) return;
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60_000));
    say(answersMessage(round.exercise, answers[round.round] ?? {}, minutes), `Antworten zu „${round.exercise.title}“ abgegeben`);
  };

  const onSend = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text || pending || done) return;
    setDraft('');
    say(text);
    inputRef.current?.focus();
  };

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend(event);
    }
  };

  const newSession = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setTurns([]);
    setAnswers({});
    setStartedAt(Date.now());
    setView(null);
    setFailed(null);
    void ask([]);
  };

  // ---------------------------------------------------------------- swipe (touch, pen, trackpad)
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const wheel = useRef({ dx: 0, last: 0 });
  const swipeHandlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'mouse') swipe.current = { x: e.clientX, y: e.clientY };
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const s = swipe.current;
      swipe.current = null;
      if (!s) return;
      const dx = e.clientX - s.x;
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) go(index + (dx < 0 ? 1 : -1));
    },
    onPointerCancel: () => (swipe.current = null),
    onWheel: (e: WheelEvent<HTMLElement>) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const now = performance.now();
      const w = wheel.current;
      if (now - w.last > 400) w.dx = 0; // a new gesture
      w.dx += e.deltaX;
      if (Math.abs(w.dx) > WHEEL_PX) {
        go(index + (w.dx > 0 ? 1 : -1));
        w.dx = -Math.sign(w.dx) * 10_000; // ignore the rest of this gesture
      }
      w.last = now;
    },
  };

  const exerciseState = (r: Round): ExerciseState => {
    if (r.results) return 'graded';
    if (r.submitted) return 'submitted';
    if (done) return 'done';
    if (r !== newest) return 'skipped';
    return 'open';
  };

  // "Weiter" on a graded round: to the next round, while it is still open.
  const nextRound = round && index < rounds.length - 1 ? rounds[index + 1] : undefined;
  const next =
    round?.results && nextRound && !done
      ? { label: roundLabel(nextRound), onClick: () => go(index + 1) }
      : null;

  // The retry for a worksheet that was handed in but never graded.
  const retry =
    failed && !pending && round && round === newest && round.submitted && !round.results
      ? () => void ask(failed)
      : undefined;

  const stackClass = `st-stack${index > 0 ? ' st-stack--before' : ''}${index < rounds.length - 1 ? ' st-stack--after' : ''}`;

  return (
    <div className="st-studio">
      <header className="st-top">
        <h1 className="er-title">Studio</h1>
        {rounds.length > 1 && <Pager rounds={rounds} index={index} onGo={go} />}
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </header>

      <div className="st-columns">
        {/* ------------------------------------------------ Übung */}
        <div className={`st-col st-col--exercise ${stackClass}`} ref={exerciseCol} {...swipeHandlers}>
          <div key={index} className={`st-slide st-slide--${direction}`}>
            {round ? (
              <ExercisePanel
                exercise={round.exercise}
                state={exerciseState(round)}
                answers={answers[round.round] ?? {}}
                results={round.results}
                busy={pending}
                next={next}
                onRetry={retry}
                onChange={(id, values) =>
                  setAnswers((prev) => ({ ...prev, [round.round]: { ...(prev[round.round] ?? {}), [id]: values } }))
                }
                onSubmit={onSubmitAnswers}
              />
            ) : (
              <ExercisePanel exercise={null} state="none" answers={{}} busy={pending} onChange={() => {}} onSubmit={() => {}} />
            )}
          </div>
        </div>

        {/* ------------------------------------------------ Coach */}
        <section className="st-col st-col--chat st-chat" aria-label="Coach">
          <div className="st-chat__list" ref={listRef} role="log" aria-live="polite" aria-label="Gespräch mit dem Coach">
            {turns.map((turn, i) => {
              if (turn.role === 'user') {
                if (isFinishTurn(turn)) {
                  return (
                    <div key={i} className="st-event">
                      Sitzung beenden
                    </div>
                  );
                }
                if (isAnswersTurn(turn)) {
                  return (
                    <div key={i} className="st-event">
                      <span className="st-event__icon" aria-hidden="true">✓</span>
                      {turn.display ?? 'Antworten abgegeben'}
                    </div>
                  );
                }
                return <MeMessage key={i} text={turn.display ?? turn.content} />;
              }
              if (!turn.reply) return null;
              const target = roundOfTurn.get(i);
              const brought = turn.reply.exercise ? rounds.findIndex((r) => r.turn === i) : -1;
              return (
                <CoachMessage key={i} active={target === index || brought === index}>
                  {turn.reply.chat.map((b, k) => (
                    <BlockView key={k} block={b} />
                  ))}
                  {brought >= 0 && brought !== index && (
                    <div className="st-msg__links">
                      <button type="button" className="st-pill st-pill--quiet" onClick={() => go(brought)}>
                        <span aria-hidden="true">←</span> {roundLabel(rounds[brought])}
                      </button>
                    </div>
                  )}
                </CoachMessage>
              );
            })}
            {pending && (
              <CoachMessage>
                <div className="er-typing" role="status" aria-label="Der Coach schreibt">
                  <span />
                  <span />
                  <span />
                </div>
              </CoachMessage>
            )}
            {failed && !pending && (
              <div className="er-error" role="alert">
                Der Coach hat nicht geantwortet.{' '}
                <button type="button" className="er-link" onClick={() => void ask(failed)}>
                  Erneut versuchen
                </button>
              </div>
            )}
            {done && (
              <div className="st-event">
                {finalTurn?.profileSaved ? 'Sitzung beendet · Profil gespeichert' : 'Sitzung beendet'}
              </div>
            )}
          </div>

          {done ? (
            <div className="st-chat__end">
              <button type="button" className="er-link" onClick={() => navigate('profil')}>
                Profil ansehen
              </button>
              <Button onClick={newSession}>Neue Sitzung</Button>
            </div>
          ) : (
            <>
              <form className="er-composer st-composer" onSubmit={onSend}>
                <label htmlFor="st-chat-input" className="er-visually-hidden">
                  Nachricht an den Coach
                </label>
                <textarea
                  id="st-chat-input"
                  ref={inputRef}
                  className="er-composer__input"
                  rows={1}
                  placeholder="Nachricht an den Coach …"
                  value={draft}
                  maxLength={MAX_MESSAGE_CHARS}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onComposerKey}
                />
                <button type="submit" className="er-link" disabled={pending || !draft.trim()}>
                  Senden <span aria-hidden="true">→</span>
                </button>
              </form>
              {rounds.length > 0 && (
                <button type="button" className="er-link st-finish" disabled={pending} onClick={() => say(FINISH_MESSAGE, 'Sitzung beenden', newFinishId())}>
                  Sitzung beenden
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Pager({ rounds, index, onGo }: { rounds: Round[]; index: number; onGo: (i: number) => void }) {
  return (
    <nav className="st-pager" aria-label="Übungen">
      <button type="button" className="st-pager__arrow" onClick={() => onGo(index - 1)} disabled={index <= 0} aria-label="Vorherige Übung">
        ←
      </button>
      <ol className="st-pager__dots">
        {rounds.map((r, i) => (
          <li key={i}>
            <button
              type="button"
              className="st-pager__dot"
              aria-current={i === index ? 'step' : undefined}
              aria-label={roundLabel(r)}
              title={roundLabel(r)}
              onClick={() => onGo(i)}
            />
          </li>
        ))}
      </ol>
      <span className="st-pager__label" aria-live="polite">
        {roundLabel(rounds[index])} · {index + 1}/{rounds.length}
      </span>
      <button
        type="button"
        className="st-pager__arrow"
        onClick={() => onGo(index + 1)}
        disabled={index >= rounds.length - 1}
        aria-label="Nächste Übung"
      >
        →
      </button>
    </nav>
  );
}

function CoachMessage({ children, active = false }: { children: ReactNode; active?: boolean }) {
  return (
    <article className={`st-msg st-msg--coach${active ? ' st-msg--active' : ''}`}>
      <span className="st-avatar" aria-hidden="true">
        C
      </span>
      <div className="st-msg__body">
        <span className="st-msg__who">Coach</span>
        <div className="st-msg__content">{children}</div>
      </div>
    </article>
  );
}

function MeMessage({ text }: { text: string }) {
  return (
    <article className="st-msg st-msg--me">
      <span className="er-visually-hidden">Du:</span>
      <div className="st-bubble" lang="de">
        {text}
      </div>
    </article>
  );
}
