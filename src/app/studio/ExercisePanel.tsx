/**
 * The worksheet: one Übung at a time. The learner answers here and presses Abgeben; nothing is
 * graded before that. After the coach grades it, a result block sits on top (score, what went
 * well, what to practise, Weiter, and the coach's report behind "Bericht anzeigen") and every
 * item shows its verdict and the right answer next to what the learner wrote. Answers live in
 * the screen's state, so asking the coach a question never loses a draft.
 *
 * Keyboard while the Übung is open: 1–9 picks an option of the current question and moves on,
 * ↑/↓ change the question, Enter hands in.
 */

import { useEffect, useRef, useState } from 'react';
import { BlockView, rich } from './Blocks';
import type { Answers, Block, Exercise, Item, ItemResult, ResultSummary } from './types';

export type ExerciseState = 'none' | 'open' | 'submitted' | 'graded' | 'skipped' | 'done';

type Results = Record<string, ItemResult> | null;

interface Props {
  exercise: Exercise | null;
  state: ExerciseState;
  answers: Answers;
  results?: Results;
  summary?: ResultSummary | null;
  report?: Block[];
  /** The grading just arrived: count the score up. */
  fresh?: boolean;
  busy: boolean;
  onChange: (id: string, values: string[]) => void;
  onSubmit: () => void;
  /** Shown on a graded round when the next Übung is ready. */
  next?: { label: string; onClick: () => void } | null;
  /** Handed in, but the grading never arrived: send the answers again. */
  onRetry?: () => void;
}

export function isAnswered(item: Item, answers: Answers): boolean {
  const values = answers[item.id] ?? [];
  if (item.kind === 'gaps') return item.fields.every((_, i) => (values[i] ?? '').trim() !== '');
  return (values[0] ?? '').trim() !== '';
}

const VERDICT = {
  right: 'richtig',
  wrong: 'falsch',
  partly: 'teilweise richtig',
} as const;

const same = (a: string, b: string) => a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de');

/** Keys belong to a text field that has focus; radios are fine (they are our options). */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement && target.type === 'radio') return false;
  return !!target.closest('input, textarea, select, [contenteditable="true"]');
}

/** Per-field verdicts for a gaps item, when the solution lists one value per field. */
function fieldVerdicts(item: Extract<Item, { kind: 'gaps' }>, values: string[], result: ItemResult): (boolean | null)[] {
  if (result.verdict === 'right') return item.fields.map(() => true);
  const parts = (result.solution ?? '').split(' · ');
  if (parts.length !== item.fields.length) return item.fields.map(() => null);
  return parts.map((part, i) => same(values[i] ?? '', part));
}

// ---------------------------------------------------------------- small pieces

/** Gap labels that only name the kind of answer; on a single gap they add nothing visible. */
const GENERIC_LABELS = new Set(['artikel', 'antwort', 'lösung', 'wort', 'form', 'verb', 'endung', 'lücke']);

function MarkIcon({ verdict }: { verdict: ItemResult['verdict'] }) {
  return (
    <span className={`st-mark st-mark--${verdict}`} role="img" aria-label={VERDICT[verdict]} title={VERDICT[verdict]}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {verdict === 'right' && <path d="M5 12.5l4.5 4.5L19 7.5" />}
        {verdict === 'wrong' && <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />}
        {verdict === 'partly' && <path d="M6 12h12" />}
      </svg>
    </span>
  );
}

function Feedback({ result, showSolution }: { result: ItemResult; showSolution: boolean }) {
  const solution = showSolution && result.solution;
  if (!solution && !result.note) return null;
  return (
    <p className={`st-feedback st-feedback--${result.verdict}`}>
      {solution && (
        <>
          <span className="st-feedback__label">Richtig:</span>{' '}
          <span className="st-de" lang="de">
            {result.solution}
          </span>
          {result.note && <span className="st-feedback__sep"> · </span>}
        </>
      )}
      {result.note}
    </p>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`st-chevron${open ? ' st-chevron--open' : ''}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function CountUp({ to, animate }: { to: number; animate: boolean }) {
  const [shown, setShown] = useState(animate ? 0 : to);
  useEffect(() => {
    if (!animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(to);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / 650);
      setShown(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, animate]);
  return <>{shown}</>;
}

// ---------------------------------------------------------------- result block

function ResultPanel({
  exercise,
  results,
  summary,
  report,
  fresh,
  next,
}: {
  exercise: Exercise;
  results: Record<string, ItemResult>;
  summary: ResultSummary | null;
  report: Block[];
  fresh: boolean;
  next?: { label: string; onClick: () => void } | null;
}) {
  const [open, setOpen] = useState(false);
  const total = exercise.items.length;
  const verdicts = exercise.items.map((item) => results[item.id]?.verdict);
  const right = verdicts.filter((v) => v === 'right').length;
  const partly = verdicts.filter((v) => v === 'partly').length;
  const missed = exercise.items.map((_, i) => i + 1).filter((_, i) => verdicts[i] !== 'right');

  return (
    <section className="st-result" aria-label="Ergebnis">
      <div className="st-result__score" aria-label={`${right} von ${total} richtig`}>
        <span className="st-result__num">
          <CountUp to={right} animate={fresh} />
        </span>
        <span className="st-result__of">/ {total}</span>
        <span className="st-result__label">richtig{partly ? ` · ${partly} teilweise` : ''}</span>
      </div>

      <div className="st-result__lines">
        {summary ? (
          <>
            <p className="st-result__line st-result__line--good">{rich(summary.good)}</p>
            <p className="st-result__line st-result__line--todo">{rich(summary.practise)}</p>
          </>
        ) : missed.length === 0 ? (
          <p className="st-result__line st-result__line--good">Alles richtig.</p>
        ) : (
          <p className="st-result__line st-result__line--todo">
            Noch einmal ansehen: {missed.length === 1 ? 'Frage' : 'Fragen'} {missed.join(', ')}.
          </p>
        )}
      </div>

      {(next || report.length > 0) && (
        <div className="st-result__actions">
          {next && (
            <button type="button" className="er-button er-button--primary" onClick={next.onClick}>
              Weiter: {next.label} <span aria-hidden="true">→</span>
            </button>
          )}
          {report.length > 0 && (
            <button type="button" className="st-quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? 'Bericht ausblenden' : 'Bericht anzeigen'} <Chevron open={open} />
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="st-report">
          {report.map((block, i) => (
            <div key={i} className="st-rise" style={{ animationDelay: `${Math.min(i, 5) * 60}ms` }}>
              <BlockView block={block} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- one item

function ItemView({
  item,
  index,
  values,
  result,
  disabled,
  focused,
  onFocus,
  onChange,
}: {
  item: Item;
  index: number;
  values: string[];
  result: ItemResult | undefined;
  disabled: boolean;
  focused: boolean;
  onFocus: () => void;
  onChange: (values: string[]) => void;
}) {
  const classes = `st-item st-item--${item.kind}${result ? ` st-item--${result.verdict}` : ''}${focused ? ' st-item--focus' : ''}`;
  const number = (
    <span className="st-item__num" aria-hidden="true">
      {index + 1}
    </span>
  );
  const prompt = (
    <span className="st-item__prompt st-de" lang="de" aria-hidden="true">
      {item.prompt}
    </span>
  );
  const mark = <span className="st-item__mark">{result && <MarkIcon verdict={result.verdict} />}</span>;

  if (item.kind === 'choice') {
    const correct = result && (result.verdict === 'right' ? values[0] : result.solution);
    const long = item.options.some((o) => o.length > 14) || item.options.length > 4;
    return (
      <fieldset className={`${classes}${long ? ' st-item--stack' : ''}`} disabled={disabled} onFocus={onFocus} onClick={onFocus}>
        <legend className="er-visually-hidden">
          {index + 1}. {item.prompt}
        </legend>
        {number}
        {prompt}
        <div className={`st-options${long ? ' st-options--list' : ''}`}>
          {item.options.map((option, k) => {
            const chosen = values[0] === option;
            const tone = !result
              ? ''
              : correct && same(option, correct)
                ? ' st-option--correct'
                : chosen
                  ? ' st-option--wrong'
                  : '';
            return (
              <label key={option} className={`st-option${tone}`} title={!disabled && k < 9 ? `Taste ${k + 1}` : undefined}>
                <input
                  type="radio"
                  name={`st-item-${item.id}`}
                  value={option}
                  checked={chosen}
                  onChange={() => onChange([option])}
                />
                <span lang="de">{option}</span>
              </label>
            );
          })}
        </div>
        {mark}
        {item.hint && !result && <p className="st-hint">{item.hint}</p>}
        {/* The right option is already marked; only a note needs words. */}
        {result && <Feedback result={result} showSolution={!correct || !item.options.some((o) => same(o, correct))} />}
      </fieldset>
    );
  }

  if (item.kind === 'gaps') {
    const verdicts = result ? fieldVerdicts(item, values, result) : null;
    return (
      <fieldset className={`${classes} st-item--stack`} disabled={disabled} onFocus={onFocus} onClick={onFocus}>
        <legend className="er-visually-hidden">
          {index + 1}. {item.prompt}
        </legend>
        {number}
        {prompt}
        {mark}
        {item.hint && <p className="st-hint">{item.hint}</p>}
        <div className="st-fields">
          {item.fields.map((label, i) => {
            const id = `st-${item.id}-${i}`;
            const v = verdicts?.[i];
            const tone = v === true ? ' st-input--right' : v === false ? ' st-input--wrong' : '';
            return (
              <div key={i} className="st-field">
                {/* A single gap with a generic label ("Artikel") repeats what the gap already says, so
                    that label is for screen readers only. A real hint ("mein-") stays visible. */}
                <label
                  htmlFor={id}
                  className={item.fields.length === 1 && GENERIC_LABELS.has(label.trim().toLowerCase()) ? 'er-visually-hidden' : 'st-field__label'}
                >
                  {label}
                </label>
                <input
                  id={id}
                  className={`st-input${tone}`}
                  lang="de"
                  autoComplete="off"
                  spellCheck={false}
                  value={values[i] ?? ''}
                  placeholder={disabled ? '—' : ''}
                  onChange={(e) => {
                    const next = item.fields.map((_, k) => values[k] ?? '');
                    next[i] = e.target.value;
                    onChange(next);
                  }}
                />
              </div>
            );
          })}
        </div>
        {result && <Feedback result={result} showSolution={result.verdict !== 'right'} />}
      </fieldset>
    );
  }

  const id = `st-${item.id}`;
  return (
    <div className={`${classes} st-item--stack`} onFocus={onFocus} onClick={onFocus}>
      {number}
      <label htmlFor={id} className="st-item__prompt st-de" lang="de">
        {item.prompt}
      </label>
      {mark}
      {item.bullets.length > 0 && (
        <ul className="st-bullets" lang="de">
          {item.bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      <textarea
        id={id}
        className="st-input st-textarea"
        lang="de"
        rows={5}
        disabled={disabled}
        value={values[0] ?? ''}
        placeholder={item.placeholder ?? ''}
        onChange={(e) => onChange([e.target.value])}
      />
      {item.hint && !result && <p className="st-hint">{item.hint}</p>}
      {result && <Feedback result={result} showSolution={result.verdict !== 'right'} />}
    </div>
  );
}

// ---------------------------------------------------------------- the worksheet

export function ExercisePanel({
  exercise,
  state,
  answers,
  results = null,
  summary = null,
  report = [],
  fresh = false,
  busy,
  onChange,
  onSubmit,
  next,
  onRetry,
}: Props) {
  const [focus, setFocus] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const open = state === 'open';

  // Keyboard: options, questions and Abgeben (only while the Übung is open).
  const live = useRef({ exercise, answers, focus, busy, onChange, onSubmit });
  live.current = { exercise, answers, focus, busy, onChange, onSubmit };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const { exercise: ex, focus: f, busy: b } = live.current;
      if (!ex || event.altKey || event.ctrlKey || event.metaKey || isTextTarget(event.target)) return;
      const item = ex.items[f];
      const move = (to: number) => {
        const n = Math.max(0, Math.min(ex.items.length - 1, to));
        setFocus(n);
        formRef.current?.querySelectorAll<HTMLElement>('.st-item')[n]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      };
      if (/^[1-9]$/.test(event.key) && item?.kind === 'choice') {
        const option = item.options[Number(event.key) - 1];
        if (!option) return;
        event.preventDefault();
        live.current.onChange(item.id, [option]);
        if (f < ex.items.length - 1) move(f + 1);
      } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        move(f + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement) && !b) {
        event.preventDefault();
        live.current.onSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!exercise || state === 'none') {
    return (
      <section className="st-exercise st-exercise--empty" aria-label="Übung">
        <span className="st-empty__icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4.5" y="3" width="15" height="18" rx="2.5" />
            <path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
          </svg>
        </span>
        <h2 className="st-empty__title">Hier erscheint deine Übung.</h2>
        <p className="er-muted">Sag dem Coach rechts, was du üben möchtest und wie viele Fragen pro Übung.</p>
      </section>
    );
  }

  const answered = exercise.items.filter((item) => isAnswered(item, answers)).length;
  const total = exercise.items.length;
  const locked = !open;
  // "Übung 001 — Unterwegs": the pager already says which Übung, so the heading shows the name only.
  const [, ...rest] = exercise.title.split(/\s+[—–-]\s+/);
  const name = rest.join(' — ');

  return (
    <section className="st-exercise" aria-label="Übung">
      <header className="st-exercise__head">
        <h2 className="st-exercise__title">{name || exercise.title}</h2>
        {exercise.instructions && <p className="st-exercise__lead">{exercise.instructions}</p>}
      </header>

      {open && (
        <div
          className="st-progress"
          role="progressbar"
          aria-label="Beantwortet"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={answered}
        >
          <span style={{ width: `${(answered / Math.max(total, 1)) * 100}%` }} />
        </div>
      )}

      {results && (
        <ResultPanel exercise={exercise} results={results} summary={summary} report={report} fresh={fresh} next={next} />
      )}

      <form
        ref={formRef}
        className="st-items"
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked && !busy) onSubmit();
        }}
      >
        {exercise.items.map((item, i) => (
          <ItemView
            key={item.id}
            item={item}
            index={i}
            values={answers[item.id] ?? []}
            result={results?.[item.id]}
            disabled={locked}
            focused={open && focus === i}
            onFocus={() => setFocus(i)}
            onChange={(values) => onChange(item.id, values)}
          />
        ))}

        {state !== 'graded' && (
          <div className="st-exercise__foot">
            {open && (
              <>
                <span className="st-exercise__submit">
                  {answered < total && (
                    <span className="st-caption">
                      {answered} von {total} beantwortet
                    </span>
                  )}
                  <button
                    type="submit"
                    className="er-button er-button--primary"
                    disabled={busy}
                    title="Tastatur: 1 2 3 wählen · ↑ ↓ Frage · ← → Runde · ↵ abgeben"
                  >
                    Abgeben <kbd className="st-kbd--on-accent">↵</kbd>
                  </button>
                </span>
              </>
            )}
            {state === 'submitted' &&
              (onRetry ? (
                <>
                  <span className="st-caption">Noch keine Korrektur angekommen.</span>
                  <button type="button" className="er-button er-button--primary" onClick={onRetry}>
                    Erneut senden
                  </button>
                </>
              ) : (
                <span className="st-caption st-pending">{busy ? 'Der Coach korrigiert …' : 'Abgegeben.'}</span>
              ))}
            {state === 'skipped' && <span className="st-caption">Nicht abgegeben · nur lesen</span>}
            {state === 'done' && <span className="st-caption">Sitzung beendet · nur lesen</span>}
          </div>
        )}
      </form>
    </section>
  );
}

/** The message the coach receives on Abgeben (it starts with ANTWORTEN, see the app contract). */
export function answersMessage(exercise: Exercise, answers: Answers, minutes: number): string {
  const lines = exercise.items.map((item, i) => {
    const values = answers[item.id] ?? [];
    const none = '(keine Antwort)';
    if (item.kind === 'gaps') {
      const filled = item.fields.map((label, k) => `${label}: ${(values[k] ?? '').trim() || none}`).join(' | ');
      return `${i + 1}. [id ${item.id}] ${item.prompt} → ${filled}`;
    }
    return `${i + 1}. [id ${item.id}] ${item.prompt} → ${(values[0] ?? '').trim() || none}`;
  });
  return `ANTWORTEN zu „${exercise.title}“\n${lines.join('\n')}\n(Zeit bisher: ${minutes} Min.)`;
}
