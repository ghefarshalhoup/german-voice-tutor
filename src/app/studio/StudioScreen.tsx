/**
 * Studio (#/studio): three panels.
 *
 *   Übung (left)     the exercise of the page on screen
 *   Coach (middle)   the conversation: the coach's text, your messages, app events
 *   Visuals (right)  the charts, scores and tables of the page on screen
 *
 * Every Übung and its result form one page (see pages.ts). The pages are a stack: the pager,
 * the arrow keys or a swipe move both side panels together, so an exercise always sits next to
 * its own result. A new page from the coach brings you to the newest page.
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
import { derivePages, isAnswersTurn, isVisual, pageLabel, type Page } from './pages';
import type { Answers, StudioTurn } from './types';

const STORAGE_KEY = 'er-studio-session-v2';
const MAX_MESSAGE_CHARS = 2000;
const FINISH_MESSAGE = 'Ich möchte die Sitzung jetzt beenden. Bitte gib mir den Rückblick.';
const SWIPE_PX = 60;
const WHEEL_PX = 90;

interface Saved {
  turns: StudioTurn[];
  answers: Record<number, Answers>; // per round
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
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<StudioTurn[] | null>(null);
  const [draft, setDraft] = useState('');
  const [view, setView] = useState<number | null>(null); // null: follow the newest page
  const [tab, setTab] = useState<'chat' | 'visuals'>('chat'); // narrow screens only
  const listRef = useRef<HTMLDivElement>(null);
  const exerciseCol = useRef<HTMLDivElement>(null);
  const visualsCol = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  const { pages, pageOfTurn } = useMemo(() => derivePages(turns), [turns]);
  const done = turns.some((t) => t.reply?.session_done);
  const index = pages.length === 0 ? -1 : Math.min(view ?? pages.length - 1, pages.length - 1);
  const page: Page | undefined = pages[index];
  const lastRound = [...pages].reverse().find((p) => p.kind === 'round');

  // Slide direction for the page change animation.
  const shown = useRef(index);
  const direction = index >= shown.current ? 'next' : 'prev';
  useEffect(() => {
    shown.current = index;
    // Each page starts at its top.
    exerciseCol.current?.scrollTo({ top: 0 });
    visualsCol.current?.scrollTo({ top: 0 });
  }, [index]);

  // A new coach reply moves the stack. An evaluation that also brings the next Übung first
  // shows the evaluated round (answers next to their result); "Zur aktuellen Übung" goes on.
  // Any other new page: go to it.
  const turnCount = useRef(turns.length);
  const pageCount = useRef(pages.length);
  useEffect(() => {
    const grewTurns = turns.length > turnCount.current;
    const grewPages = pages.length > pageCount.current;
    turnCount.current = turns.length;
    pageCount.current = pages.length;
    if (!grewTurns) return;
    const last = turns.length - 1;
    const reply = turns[last]?.reply;
    const evaluated = pageOfTurn.get(last);
    if (reply?.exercise && !reply.session_done && reply.chat.some(isVisual) && evaluated !== undefined) {
      setView(evaluated);
    } else if (grewPages) {
      setView(null);
    }
  }, [turns, pages.length, pageOfTurn]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ turns, answers } satisfies Saved));
    } catch {
      // Storage full or blocked: the session still works, it just will not survive a reload.
    }
  }, [turns, answers]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, pending]);

  const go = (next: number) => {
    if (pages.length === 0) return;
    const clamped = Math.max(0, Math.min(pages.length - 1, next));
    setView(clamped === pages.length - 1 ? null : clamped);
  };

  // ← / → move through the stack unless a field has focus.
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
      const res = await sendStudio(history.map(({ role, content }) => ({ role, content })));
      setTurns([...history, { role: 'assistant', content: res.raw, reply: res.reply }]);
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

  const say = (content: string, display?: string) => {
    if (pending) return;
    const history = [...turnsRef.current, { role: 'user' as const, content, display }];
    setTurns(history);
    void ask(history);
  };

  const onSubmitAnswers = () => {
    if (pending || page?.kind !== 'round') return;
    const title = page.exercise.title;
    say(answersMessage(page.exercise, answers[page.round] ?? {}), `Antworten zu „${title}“ abgegeben`);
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
    setView(null);
    setFailed(null);
    void ask([]);
  };

  const openPage = (target: number | undefined, showVisuals: boolean) => {
    if (target === undefined) return;
    go(target);
    if (showVisuals) setTab('visuals');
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

  const exerciseState = (p: Page): ExerciseState => {
    if (p.kind !== 'round') return 'none';
    if (p.submitted) return 'submitted';
    if (done) return 'done';
    if (p !== lastRound) return 'skipped';
    return 'open';
  };

  const stackClass = `st-stack${index > 0 ? ' st-stack--before' : ''}${index < pages.length - 1 ? ' st-stack--after' : ''}`;
  const slideKey = `${index}-${page?.kind ?? 'none'}`;

  return (
    <div className="st-studio" data-tab={tab}>
      <header className="st-top">
        <h1 className="er-title">Studio</h1>
        {pages.length > 0 && <Pager pages={pages} index={index} onGo={go} />}
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </header>

      <div className="st-columns">
        {/* ------------------------------------------------ Übung */}
        <div className={`st-col st-col--exercise ${stackClass}`} ref={exerciseCol} {...swipeHandlers}>
          <div key={slideKey} className={`st-slide st-slide--${direction}`}>
            {!page || page.kind === 'intro' ? (
              <ExercisePanel exercise={null} state="none" answers={{}} busy={pending} onChange={() => {}} onSubmit={() => {}} />
            ) : page.kind === 'review' ? (
              <ReviewList pages={pages} onGo={go} />
            ) : (
              <ExercisePanel
                exercise={page.exercise}
                state={exerciseState(page)}
                answers={answers[page.round] ?? {}}
                busy={pending}
                onChange={(id, values) =>
                  setAnswers((prev) => ({ ...prev, [page.round]: { ...(prev[page.round] ?? {}), [id]: values } }))
                }
                onSubmit={onSubmitAnswers}
              />
            )}
          </div>
          {lastRound && page !== lastRound && !done && lastRound.kind === 'round' && !lastRound.submitted && (
            <button type="button" className="st-back-to-current" onClick={() => go(pages.indexOf(lastRound))}>
              Zur aktuellen Übung →
            </button>
          )}
        </div>

        {/* ------------------------------------------------ Coach */}
        <section className="st-col st-col--chat st-chat" aria-label="Coach">
          <ViewSwitch tab={tab} onTab={setTab} />

          <div className="st-chat__list" ref={listRef} role="log" aria-live="polite" aria-label="Gespräch mit dem Coach">
            {turns.map((turn, i) => {
              if (turn.role === 'user') {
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
              const text = turn.reply.chat.filter((b) => !isVisual(b));
              const visuals = turn.reply.chat.filter(isVisual).length;
              const target = pageOfTurn.get(i);
              const exercisePage = turn.reply.exercise ? pages.findIndex((p) => p.kind === 'round' && p.turn === i) : -1;
              return (
                <CoachMessage key={i} active={target === index || exercisePage === index}>
                  {text.map((b, k) => (
                    <BlockView key={k} block={b} />
                  ))}
                  {(visuals > 0 || exercisePage >= 0) && (
                    <div className="st-msg__links">
                      {visuals > 0 && (
                        <button type="button" className="st-pill" onClick={() => openPage(target, true)}>
                          {visuals} {visuals === 1 ? 'Visual' : 'Visuals'} <span aria-hidden="true">→</span>
                        </button>
                      )}
                      {exercisePage >= 0 && turn.reply.exercise && (
                        <button type="button" className="st-pill st-pill--quiet" onClick={() => openPage(exercisePage, false)}>
                          {turn.reply.exercise.title.split(/\s+[—–-]\s+/)[0]} <span aria-hidden="true">←</span>
                        </button>
                      )}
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
            {done && <div className="st-event">Sitzung beendet · Profil gespeichert</div>}
          </div>

          {done ? (
            <div className="st-chat__end">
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
              {turns.length > 1 && (
                <button type="button" className="er-link st-finish" disabled={pending} onClick={() => say(FINISH_MESSAGE)}>
                  Sitzung beenden
                </button>
              )}
            </>
          )}
        </section>

        {/* ------------------------------------------------ Visuals */}
        <section className={`st-col st-col--visuals ${stackClass}`} ref={visualsCol} aria-label="Visuals" {...swipeHandlers}>
          <ViewSwitch tab={tab} onTab={setTab} />
          <div key={slideKey} className={`st-slide st-slide--${direction}`}>
            <VisualsPanel page={page} pending={pending} />
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

/** Chat | Visuals: only shown when the screen is too narrow for three panels (see studio.css). */
function ViewSwitch({ tab, onTab }: { tab: 'chat' | 'visuals'; onTab: (t: 'chat' | 'visuals') => void }) {
  return (
    <div className="st-switch" role="tablist" aria-label="Ansicht">
      {(['chat', 'visuals'] as const).map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} className="st-switch__tab" onClick={() => onTab(t)}>
          {t === 'chat' ? 'Chat' : 'Visuals'}
        </button>
      ))}
    </div>
  );
}

function Pager({ pages, index, onGo }: { pages: Page[]; index: number; onGo: (i: number) => void }) {
  return (
    <nav className="st-pager" aria-label="Übungen">
      <button type="button" className="st-pager__arrow" onClick={() => onGo(index - 1)} disabled={index <= 0} aria-label="Vorherige">
        ←
      </button>
      <ol className="st-pager__dots">
        {pages.map((p, i) => (
          <li key={i}>
            <button
              type="button"
              className="st-pager__dot"
              aria-current={i === index ? 'step' : undefined}
              aria-label={pageLabel(p)}
              title={pageLabel(p)}
              onClick={() => onGo(i)}
            />
          </li>
        ))}
      </ol>
      <span className="st-pager__label" aria-live="polite">
        {pageLabel(pages[index])} · {index + 1}/{pages.length}
      </span>
      <button
        type="button"
        className="st-pager__arrow"
        onClick={() => onGo(index + 1)}
        disabled={index >= pages.length - 1}
        aria-label="Nächste"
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

function VisualsPanel({ page, pending }: { page: Page | undefined; pending: boolean }) {
  if (!page || page.visuals.length === 0) {
    const waiting = page?.kind === 'round' && page.submitted && pending;
    return (
      <div className="st-visuals st-visuals--empty">
        <p className="er-label">Visuals</p>
        <p className="er-lead">{waiting ? 'Der Coach wertet aus …' : 'Noch keine Auswertung.'}</p>
        <p className="er-muted">
          {page?.kind === 'round' ? 'Gib die Übung ab: Ergebnis, Fehler und Verlauf erscheinen hier.' : 'Scores, Tabellen und Verläufe des Coaches erscheinen hier.'}
        </p>
      </div>
    );
  }
  const heading = page.kind === 'review' ? 'Rückblick' : page.kind === 'round' ? `Auswertung · ${pageLabel(page)}` : 'Vom Coach';
  return (
    <div className="st-visuals">
      <h2 className="st-visuals__title">{heading}</h2>
      {page.visuals.map((group, g) => (
        <div key={group.turn} className="st-visuals__group">
          {g > 0 && <p className="st-caption st-visuals__more">Nachtrag aus dem Chat</p>}
          {group.blocks.map((b, k) => (
            <div key={k} className="st-rise" style={{ animationDelay: `${Math.min(k, 6) * 70}ms` }}>
              <BlockView block={b} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function ReviewList({ pages, onGo }: { pages: Page[]; onGo: (i: number) => void }) {
  const rounds = pages.map((p, i) => ({ p, i })).filter(({ p }) => p.kind === 'round');
  return (
    <section className="st-exercise" aria-label="Übungen dieser Sitzung">
      <header className="st-exercise__head">
        <h2 className="st-exercise__title">Diese Sitzung</h2>
        <span className="st-caption">{rounds.length} Übungen</span>
      </header>
      <ol className="st-review-list">
        {rounds.map(({ p, i }) =>
          p.kind === 'round' ? (
            <li key={i}>
              <button type="button" className="st-review-list__item" onClick={() => onGo(i)}>
                <span>{p.exercise.title}</span>
                <span className="st-caption">
                  {p.exercise.items.length} {p.exercise.items.length === 1 ? 'Frage' : 'Fragen'} ·{' '}
                  {p.submitted ? 'abgegeben' : 'nicht abgegeben'} →
                </span>
              </button>
            </li>
          ) : null,
        )}
      </ol>
    </section>
  );
}
