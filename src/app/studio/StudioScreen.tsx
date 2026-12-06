/**
 * Studio (#/studio): the Übung on the left, the coach on the right.
 *
 * The coach (backend/studio.py) follows the Adaptive Learning Studio skill. It talks first,
 * agrees on scope, style and length, puts each Übung on the left, grades the answers on
 * Abgeben, shows the evaluation with visuals in the chat and picks the next Übung from the
 * result. At the end it writes the learner profile on the server.
 *
 * The conversation (the session model) lives here in the browser and in localStorage, so a
 * reload resumes the session; every turn sends it to POST /api/studio.
 */

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { sendStudio } from '../api';
import { navigate } from '../router';
import { BackLink, Button } from '../ui';
import { Blocks } from './Blocks';
import { ExercisePanel, answersMessage, type ExerciseState } from './ExercisePanel';
import type { Answers, Exercise, StudioTurn } from './types';

const STORAGE_KEY = 'er-studio-session-v1';
const MAX_MESSAGE_CHARS = 2000;
const FINISH_MESSAGE = 'Ich möchte die Sitzung jetzt beenden. Bitte gib mir den Rückblick.';

interface Saved {
  turns: StudioTurn[];
  exercise: Exercise | null;
  exerciseState: ExerciseState;
  answers: Answers;
  done: boolean;
}

function loadSaved(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

export function StudioScreen() {
  const saved = useRef(loadSaved()).current;
  const [turns, setTurns] = useState<StudioTurn[]>(saved?.turns ?? []);
  const [exercise, setExercise] = useState<Exercise | null>(saved?.exercise ?? null);
  const [exerciseState, setExerciseState] = useState<ExerciseState>(saved?.exerciseState ?? 'none');
  const [answers, setAnswers] = useState<Answers>(saved?.answers ?? {});
  const [done, setDone] = useState(saved?.done ?? false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<StudioTurn[] | null>(null);
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const exerciseRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  useEffect(() => {
    const data: Saved = { turns, exercise, exerciseState, answers, done };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Storage full or blocked: the session still works, it just will not survive a reload.
    }
  }, [turns, exercise, exerciseState, answers, done]);

  // A new Übung starts at its top.
  useEffect(() => {
    exerciseRef.current?.scrollTo({ top: 0 });
  }, [exercise]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, pending]);

  /** Send the conversation (ending with the learner's turn, or empty to start) to the coach. */
  const ask = async (history: StudioTurn[]) => {
    setPending(true);
    setFailed(null);
    try {
      const res = await sendStudio(history.map(({ role, content }) => ({ role, content })));
      const coach: StudioTurn = { role: 'assistant', content: res.raw, reply: res.reply };
      setTurns([...history, coach]);
      if (res.reply.exercise) {
        setExercise(res.reply.exercise);
        setAnswers({});
        setExerciseState('open');
      }
      if (res.reply.session_done) {
        setDone(true);
        setExerciseState((s) => (s === 'none' ? 'none' : 'done'));
      }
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
    const turn: StudioTurn = { role: 'user', content, display };
    const history = [...turnsRef.current, turn];
    setTurns(history);
    void ask(history);
  };

  const onSubmitAnswers = () => {
    if (!exercise || pending) return;
    setExerciseState('submitted');
    say(answersMessage(exercise, answers), `Antworten zu „${exercise.title}“ abgegeben.`);
  };

  const onSend = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text || pending || done) return;
    setDraft('');
    say(text);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend(event);
    }
  };

  const newSession = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setTurns([]);
    setExercise(null);
    setExerciseState('none');
    setAnswers({});
    setDone(false);
    setFailed(null);
    void ask([]);
  };

  return (
    <div className="st-studio">
      <header className="st-top">
        <h1 className="er-title">Studio</h1>
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </header>

      <div className="st-columns">
        <div className="st-col st-col--exercise" ref={exerciseRef}>
          <ExercisePanel
            exercise={exercise}
            state={exerciseState}
            answers={answers}
            busy={pending}
            onChange={(id, values) => setAnswers((prev) => ({ ...prev, [id]: values }))}
            onSubmit={onSubmitAnswers}
          />
        </div>

        <section className="st-col st-col--chat st-chat" aria-label="Coach">
          <div className="st-chat__list" ref={listRef} role="log" aria-live="polite" aria-label="Gespräch mit dem Coach">
            {turns.map((turn, i) =>
              turn.role === 'user' ? (
                <div key={i} className="er-line er-line--me">
                  <span className="er-line__who">Du</span>
                  <div className="er-msg er-msg--me st-me" lang="de">
                    {turn.display ?? turn.content}
                  </div>
                </div>
              ) : (
                <div key={i} className="st-coach">
                  <span className="er-line__who">Coach</span>
                  {turn.reply && <Blocks blocks={turn.reply.chat} />}
                </div>
              ),
            )}
            {pending && (
              <div className="st-coach">
                <span className="er-line__who">Coach</span>
                <div className="er-typing" role="status" aria-label="Der Coach schreibt">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
            {failed && !pending && (
              <div className="er-error" role="alert">
                Der Coach hat nicht geantwortet.{' '}
                <button type="button" className="er-link" onClick={() => void ask(failed)}>
                  Erneut versuchen
                </button>
              </div>
            )}
          </div>

          {done ? (
            <div className="st-chat__end">
              <span className="er-muted">Sitzung beendet. Dein Profil ist gespeichert.</span>
              <Button onClick={newSession}>Neue Sitzung</Button>
            </div>
          ) : (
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
                onKeyDown={onKeyDown}
              />
              <button type="submit" className="er-link" disabled={pending || !draft.trim()}>
                Senden <span aria-hidden="true">→</span>
              </button>
            </form>
          )}
          {!done && turns.length > 1 && (
            <button
              type="button"
              className="er-link st-finish"
              disabled={pending}
              onClick={() => say(FINISH_MESSAGE)}
            >
              Sitzung beenden
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
