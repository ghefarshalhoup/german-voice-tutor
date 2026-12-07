/**
 * Studio (#/studio): the worksheet is the main canvas, the coach sits in a rail beside it.
 *
 *   Worksheet   one Übung at a time; after grading a result block on top (score, what went well,
 *               what to practise, Weiter, the coach's report) and ✓/✗ with the right answer on
 *               every item. A pager (dots, ← →, swipe) moves between the rounds; after the
 *               session the last page is the Rückblick.
 *   Coach       the conversation: the coach's sentences, your messages, small events, links to
 *               the round a message belongs to. Feedback language DE | EN sits on top.
 *
 * A session is several Übungen in a row. After Abgeben the coach grades the round and already
 * sends the next Übung; the worksheet stays on the graded round until "Weiter". Only "Sitzung
 * beenden" ends the session with a Rückblick: the button sends its turn with a finish id (a
 * request field typed text cannot set), a retry reuses that id so the session is saved once,
 * and "Profil gespeichert" shows only when the server confirms it wrote the profile.
 *
 * The conversation lives in the browser and in localStorage (a reload resumes the session);
 * every turn sends it to POST /api/studio. The coach (backend/studio.py) does the teaching.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent } from 'react';
import { sendStudio, type FeedbackLanguage } from '../api';
import { navigate } from '../router';
import { Button } from '../ui';
import { BlockView } from './Blocks';
import { ExercisePanel, answersMessage, type ExerciseState } from './ExercisePanel';
import { deriveRounds, isAnswersTurn, isFinishTurn, isVisual, roundLabel, type Round } from './pages';
import type { Answers, Block, StudioTurn } from './types';

const STORAGE_KEY = 'er-studio-session-v2';
const LANGUAGE_KEY = 'er-studio-feedback-language';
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

function loadLanguage(): FeedbackLanguage {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY) === 'de' ? 'de' : 'en';
  } catch {
    return 'en';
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
  const [language, setLanguage] = useState<FeedbackLanguage>(loadLanguage);
  const [pending, setPending] = useState(false);
  // A conversation that ends with the learner's turn was never answered (the request failed, or
  // the page was reloaded while waiting): offer the retry again instead of a stuck worksheet.
  const [failed, setFailed] = useState<StudioTurn[] | null>(() =>
    saved && saved.turns.length > 0 && saved.turns[saved.turns.length - 1].role === 'user' ? saved.turns : null,
  );
  const [draft, setDraft] = useState('');
  const [view, setView] = useState<number | null>(null); // null: follow the newest page
  const listRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const languageRef = useRef(language);
  languageRef.current = language;

  const { rounds, roundOfTurn } = useMemo(() => deriveRounds(turns), [turns]);
  const finalIndex = turns.findIndex((t) => t.reply?.session_done);
  const finalTurn = finalIndex >= 0 ? turns[finalIndex] : undefined;
  const done = finalTurn !== undefined;
  const reviewBlocks: Block[] = finalTurn?.reply?.chat.filter(isVisual) ?? [];
  const hasReview = done && reviewBlocks.length > 0;
  const pageCount = rounds.length + (hasReview ? 1 : 0);
  const index = pageCount === 0 ? -1 : Math.min(view ?? pageCount - 1, pageCount - 1);
  const onReview = hasReview && index === rounds.length;
  const round: Round | undefined = onReview ? undefined : rounds[index];
  const newest = rounds[rounds.length - 1];

  // Slide direction for the page change animation; a new page starts at the top of the sheet.
  const shown = useRef(index);
  const direction = index >= shown.current ? 'next' : 'prev';
  useEffect(() => {
    if (shown.current !== index) {
      const top = sheetRef.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) window.scrollTo({ top: window.scrollY + top - 80, behavior: 'smooth' });
    }
    shown.current = index;
  }, [index]);

  // A reply that grades a round and brings the next one keeps the graded round on screen, so
  // the corrections sit next to the answers; "Weiter" goes on. A new Übung alone, or the
  // session's Rückblick: show it.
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
    if (turns[last]?.reply?.session_done) setView(null);
    else if (graded >= 0) setView(graded === rounds.length - 1 ? null : graded);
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
    try {
      window.localStorage.setItem(LANGUAGE_KEY, language);
    } catch {
      // ignore
    }
  }, [language]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, pending]);

  const go = (next: number) => {
    if (pageCount === 0) return;
    const clamped = Math.max(0, Math.min(pageCount - 1, next));
    setView(clamped === pageCount - 1 ? null : clamped);
  };

  // ← / → move through the pages unless a field has focus.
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
        languageRef.current,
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
    say(answersMessage(round.exercise, answers[round.round] ?? {}, minutes), `${roundLabel(round)} abgegeben`);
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

  // "Weiter" on a graded round: to the next round while it is still open, or to the Rückblick.
  const nextRound = round && index < rounds.length - 1 ? rounds[index + 1] : undefined;
  const next = round?.results
    ? nextRound && !done
      ? { label: roundLabel(nextRound), onClick: () => go(index + 1) }
      : hasReview && index === rounds.length - 1
        ? { label: 'Rückblick', onClick: () => go(rounds.length) }
        : null
    : null;

  // The retry for a worksheet that was handed in but never graded.
  const retry =
    failed && !pending && round && round === newest && round.submitted && !round.results
      ? () => void ask(failed)
      : undefined;

  const pageLabel = (i: number) => (i === rounds.length ? 'Rückblick' : roundLabel(rounds[i]));

  return (
    <div className="st-studio">
      {/* ------------------------------------------------ Worksheet */}
      <section className="st-sheet" ref={sheetRef} aria-label="Übung" {...swipeHandlers}>
        {pageCount > 1 && (
          <div className="st-sheet__bar">
            <Pager count={pageCount} index={index} label={pageLabel} isDone={(i) => i < rounds.length && !!rounds[i].results} onGo={go} />
          </div>
        )}
        <div key={index} className={`st-slide st-slide--${direction}`}>
          {onReview ? (
            <SessionReview blocks={reviewBlocks} profileSaved={!!finalTurn?.profileSaved} rounds={rounds} onGo={go} onNew={newSession} />
          ) : round ? (
            <ExercisePanel
              exercise={round.exercise}
              state={exerciseState(round)}
              answers={answers[round.round] ?? {}}
              results={round.results}
              summary={round.summary}
              report={round.report}
              fresh={round.gradedBy !== null && round.gradedBy === turns.length - 1}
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
      </section>

      {/* ------------------------------------------------ Coach */}
      <aside className="st-rail" aria-label="Coach">
        <header className="st-rail__head">
          <span className="st-avatar" aria-hidden="true">
            C
          </span>
          <span className="st-rail__who">
            <span className="st-rail__name">Coach</span>
            <span className="st-rail__sub">
              {done ? 'Sitzung beendet' : rounds.length > 0 ? `${rounds.length} ${rounds.length === 1 ? 'Übung' : 'Übungen'} in dieser Sitzung` : 'Neue Sitzung'}
            </span>
          </span>
          <div className="st-lang" role="group" aria-label="Sprache der Erklärungen">
            <span className="st-lang__label">Feedback</span>
            {(['de', 'en'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={language === l} onClick={() => setLanguage(l)}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </header>

        <div className="st-rail__list" ref={listRef} role="log" aria-live="polite" aria-label="Gespräch mit dem Coach">
          {turns.map((turn, i) => {
            if (turn.role === 'user') {
              if (isFinishTurn(turn)) return <Event key={i}>Sitzung beenden</Event>;
              if (isAnswersTurn(turn)) return <Event key={i} tick>{turn.display ?? 'Antworten abgegeben'}</Event>;
              return <MeMessage key={i} text={turn.display ?? turn.content} />;
            }
            if (!turn.reply) return null;
            const target = roundOfTurn.get(i);
            const graded = rounds.findIndex((r) => r.gradedBy === i);
            const brought = turn.reply.exercise ? rounds.findIndex((r) => r.turn === i) : -1;
            const isFinal = i === finalIndex;
            // The visuals of a grading reply live in that round's report, the Rückblick's on its
            // own page; anything else (an answer to a question) stays here.
            const keepVisuals = graded < 0 && !(isFinal && hasReview);
            const blocks = turn.reply.chat.filter((b) => keepVisuals || !isVisual(b));
            const links: ReactNode[] = [];
            if (graded >= 0 && graded !== index) {
              links.push(
                <button key="r" type="button" className="st-pill" onClick={() => go(graded)}>
                  Ergebnis {roundLabel(rounds[graded])} <span aria-hidden="true">→</span>
                </button>,
              );
            }
            if (brought >= 0 && brought !== index && brought !== graded) {
              links.push(
                <button key="b" type="button" className="st-pill st-pill--quiet" onClick={() => go(brought)}>
                  {roundLabel(rounds[brought])} <span aria-hidden="true">→</span>
                </button>,
              );
            }
            if (isFinal && hasReview && !onReview) {
              links.push(
                <button key="f" type="button" className="st-pill" onClick={() => go(rounds.length)}>
                  Rückblick ansehen <span aria-hidden="true">→</span>
                </button>,
              );
            }
            if (blocks.length === 0 && links.length === 0) return null;
            return (
              <CoachMessage key={i} active={target === index || brought === index || (isFinal && onReview)}>
                {blocks.map((b, k) => (
                  <BlockView key={k} block={b} />
                ))}
                {links.length > 0 && <div className="st-msg__links">{links}</div>}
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
          {done && <Event tick={!!finalTurn?.profileSaved}>{finalTurn?.profileSaved ? 'Sitzung beendet · Profil gespeichert' : 'Sitzung beendet'}</Event>}
        </div>

        {done ? (
          <div className="st-rail__end">
            <button type="button" className="er-link" onClick={() => navigate('profil')}>
              Profil ansehen
            </button>
            <Button onClick={newSession}>Neue Sitzung</Button>
          </div>
        ) : (
          <div className="st-rail__compose">
            <form className="er-composer" onSubmit={onSend}>
              <label htmlFor="st-chat-input" className="er-visually-hidden">
                Nachricht an den Coach
              </label>
              <textarea
                id="st-chat-input"
                ref={inputRef}
                className="er-composer__input"
                rows={1}
                placeholder="Frag den Coach …"
                value={draft}
                maxLength={MAX_MESSAGE_CHARS}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onComposerKey}
              />
              <button type="submit" className="er-link" disabled={pending || !draft.trim()} aria-label="Senden">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
            {rounds.length > 0 && (
              <button type="button" className="st-quiet st-finish" disabled={pending} onClick={() => say(FINISH_MESSAGE, 'Sitzung beenden', newFinishId())}>
                Sitzung beenden
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Pager({
  count,
  index,
  label,
  isDone,
  onGo,
}: {
  count: number;
  index: number;
  label: (i: number) => string;
  isDone: (i: number) => boolean;
  onGo: (i: number) => void;
}) {
  return (
    <nav className="st-pager" aria-label="Übungen">
      <button type="button" className="st-pager__arrow" onClick={() => onGo(index - 1)} disabled={index <= 0} aria-label="Vorherige Seite">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <ol className="st-pager__dots">
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <button
              type="button"
              className={`st-pager__dot${isDone(i) ? ' st-pager__dot--done' : ''}`}
              aria-current={i === index ? 'step' : undefined}
              aria-label={label(i)}
              title={label(i)}
              onClick={() => onGo(i)}
            />
          </li>
        ))}
      </ol>
      <span className="st-pager__label" aria-live="polite">
        <strong>{label(index)}</strong> · {index + 1} von {count}
      </span>
      <button
        type="button"
        className="st-pager__arrow"
        onClick={() => onGo(index + 1)}
        disabled={index >= count - 1}
        aria-label="Nächste Seite"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </nav>
  );
}

/** The last page after "Sitzung beenden": the coach's Rückblick blocks, big. */
function SessionReview({
  blocks,
  profileSaved,
  rounds,
  onGo,
  onNew,
}: {
  blocks: Block[];
  profileSaved: boolean;
  rounds: Round[];
  onGo: (i: number) => void;
  onNew: () => void;
}) {
  return (
    <section className="st-exercise st-review" aria-label="Rückblick">
      <header className="st-exercise__head">
        <p className="st-exercise__number">Sitzung beendet{profileSaved ? ' · Profil gespeichert' : ''}</p>
        <h2 className="st-exercise__title">Rückblick</h2>
      </header>
      <div className="st-review__blocks">
        {blocks.map((block, i) => (
          <div key={i} className="st-rise" style={{ animationDelay: `${Math.min(i, 5) * 70}ms` }}>
            <BlockView block={block} />
          </div>
        ))}
      </div>
      {rounds.length > 0 && (
        <div className="st-review__rounds">
          <h3 className="er-label">Übungen dieser Sitzung</h3>
          <ol>
            {rounds.map((r, i) => {
              const right = r.results ? Object.values(r.results).filter((x) => x.verdict === 'right').length : null;
              return (
                <li key={i}>
                  <button type="button" className="st-review__round" onClick={() => onGo(i)}>
                    <span>{r.exercise.title}</span>
                    <span className="st-caption">
                      {right === null ? 'nicht korrigiert' : `${right} / ${r.exercise.items.length} richtig`} <span aria-hidden="true">→</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}
      <div className="st-review__actions">
        <Button onClick={onNew}>Neue Sitzung</Button>
        <button type="button" className="er-link" onClick={() => navigate('profil')}>
          Profil ansehen <span aria-hidden="true">→</span>
        </button>
      </div>
    </section>
  );
}

function Event({ children, tick = false }: { children: ReactNode; tick?: boolean }) {
  return (
    <div className="st-event">
      <span className="st-event__text">
        {tick && (
          <span className="st-event__icon" aria-hidden="true">
            ✓
          </span>
        )}
        {children}
      </span>
    </div>
  );
}

function CoachMessage({ children, active = false }: { children: ReactNode; active?: boolean }) {
  return (
    <article className={`st-msg st-msg--coach${active ? ' st-msg--active' : ''}`}>
      <span className="st-avatar st-avatar--small" aria-hidden="true">
        C
      </span>
      <div className="st-msg__body">
        <span className="er-visually-hidden">Coach:</span>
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
