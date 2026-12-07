/**
 * The left panel: the worksheet. The learner answers here and presses Abgeben; nothing is
 * graded before that. After the coach grades it, every item shows its verdict and the right
 * answer next to what the learner wrote. Answers live in the screen's state, so asking the
 * coach a question in the chat never loses a draft.
 */

import type { Answers, Exercise, Item, ItemResult } from './types';

export type ExerciseState = 'none' | 'open' | 'submitted' | 'graded' | 'skipped' | 'done';

type Results = Record<string, ItemResult> | null;

interface Props {
  exercise: Exercise | null;
  state: ExerciseState;
  answers: Answers;
  results?: Results;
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
  right: { mark: '✓', label: 'richtig' },
  wrong: { mark: '✗', label: 'falsch' },
  partly: { mark: '◐', label: 'teilweise richtig' },
} as const;

const same = (a: string, b: string) => a.trim().toLocaleLowerCase('de') === b.trim().toLocaleLowerCase('de');

/** Per-field verdicts for a gaps item, when the solution lists one value per field. */
function fieldVerdicts(item: Extract<Item, { kind: 'gaps' }>, values: string[], result: ItemResult): (boolean | null)[] {
  if (result.verdict === 'right') return item.fields.map(() => true);
  const parts = (result.solution ?? '').split(' · ');
  if (parts.length !== item.fields.length) return item.fields.map(() => null);
  return parts.map((part, i) => same(values[i] ?? '', part));
}

function Feedback({ result, showSolution }: { result: ItemResult; showSolution: boolean }) {
  if (!showSolution && !result.note) return null;
  return (
    <div className="st-feedback">
      {showSolution && result.solution && (
        <p className="st-feedback__solution">
          <span className="st-caption">Richtig:</span> <span lang="de">{result.solution}</span>
        </p>
      )}
      {result.note && <p className="st-caption">{result.note}</p>}
    </div>
  );
}

function Mark({ result }: { result: ItemResult }) {
  const v = VERDICT[result.verdict];
  return (
    <span className={`st-mark st-mark--${result.verdict}`} role="img" aria-label={v.label} title={v.label}>
      {v.mark}
    </span>
  );
}

function ItemView({
  item,
  index,
  values,
  result,
  disabled,
  onChange,
}: {
  item: Item;
  index: number;
  values: string[];
  result: ItemResult | undefined;
  disabled: boolean;
  onChange: (values: string[]) => void;
}) {
  const number = <span className="st-item__num">{index + 1}.</span>;
  const graded = result ? ` st-item--${result.verdict}` : '';
  const mark = result && <Mark result={result} />;

  if (item.kind === 'choice') {
    const correct = result && (result.verdict === 'right' ? values[0] : result.solution);
    return (
      <fieldset className={`st-item st-item--choice${graded}`} disabled={disabled}>
        <legend className="st-item__prompt" lang="de">
          {number} {item.prompt}
        </legend>
        {item.hint && <p className="st-caption">{item.hint}</p>}
        <div className="st-options">
          {item.options.map((option) => {
            const chosen = values[0] === option;
            const tone = !result
              ? ''
              : correct && same(option, correct)
                ? ' st-option--correct'
                : chosen
                  ? ' st-option--wrong'
                  : '';
            return (
              <label key={option} className={`st-option${tone}`}>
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
          {mark}
        </div>
        {/* The right option is already marked; only a note needs words. */}
        {result && <Feedback result={result} showSolution={!correct || !item.options.some((o) => same(o, correct))} />}
      </fieldset>
    );
  }

  if (item.kind === 'gaps') {
    const verdicts = result ? fieldVerdicts(item, values, result) : null;
    return (
      <fieldset className={`st-item${graded}`} disabled={disabled}>
        <legend className="st-item__prompt" lang="de">
          {number} {item.prompt} {mark}
        </legend>
        {item.hint && <p className="st-caption">{item.hint}</p>}
        <div className="st-fields">
          {item.fields.map((label, i) => {
            const id = `st-${item.id}-${i}`;
            const v = verdicts?.[i];
            const tone = v === true ? ' st-input--right' : v === false ? ' st-input--wrong' : '';
            return (
              <div key={i} className="st-field">
                <label htmlFor={id} className="st-caption">
                  {label}
                </label>
                <input
                  id={id}
                  className={`st-input${tone}`}
                  lang="de"
                  autoComplete="off"
                  spellCheck={false}
                  value={values[i] ?? ''}
                  placeholder={disabled ? '—' : '…'}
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
    <div className={`st-item${graded}`}>
      <label htmlFor={id} className="st-item__prompt" lang="de">
        {number} {item.prompt} {mark}
      </label>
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
      {item.hint && !result && <p className="st-caption">{item.hint}</p>}
      {result && <Feedback result={result} showSolution={result.verdict !== 'right'} />}
    </div>
  );
}

function scoreLine(exercise: Exercise, results: Results, answered: number): string {
  const total = exercise.items.length;
  if (!results) return `${answered}/${total}`;
  const verdicts = exercise.items.map((item) => results[item.id]?.verdict);
  const right = verdicts.filter((v) => v === 'right').length;
  const partly = verdicts.filter((v) => v === 'partly').length;
  return `${right}/${total} richtig${partly ? ` · ${partly} teilweise` : ''}`;
}

export function ExercisePanel({ exercise, state, answers, results = null, busy, onChange, onSubmit, next, onRetry }: Props) {
  if (!exercise || state === 'none') {
    return (
      <section className="st-exercise st-exercise--empty" aria-label="Übung">
        <p className="er-label">Übung</p>
        <p className="er-lead">Hier erscheint deine Übung.</p>
        <p className="er-muted">Sprich mit dem Coach: was du üben möchtest und wie viele Fragen pro Übung.</p>
      </section>
    );
  }

  const answered = exercise.items.filter((item) => isAnswered(item, answers)).length;
  const total = exercise.items.length;
  const locked = state !== 'open';

  return (
    <section className="st-exercise" aria-label="Übung">
      <header className="st-exercise__head">
        <h2 className="st-exercise__title">{exercise.title}</h2>
        <span className={`st-caption${results ? ' st-score' : ''}`} aria-live="polite">
          {scoreLine(exercise, results, answered)}
        </span>
      </header>
      {exercise.instructions && <p className="st-text">{exercise.instructions}</p>}

      <form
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
            onChange={(values) => onChange(item.id, values)}
          />
        ))}

        <div className="st-exercise__foot">
          {state === 'open' && (
            <>
              {answered < total && (
                <span className="st-caption">{total - answered} noch offen · zählt als falsch</span>
              )}
              <button type="submit" className="er-button er-button--primary" disabled={busy}>
                Abgeben
              </button>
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
              <span className="st-caption">{busy ? 'Der Coach korrigiert …' : 'Abgegeben.'}</span>
            ))}
          {state === 'graded' &&
            (next ? (
              <button type="button" className="er-button er-button--primary" onClick={next.onClick}>
                Weiter: {next.label} <span aria-hidden="true">→</span>
              </button>
            ) : (
              <span className="st-caption">Korrigiert.</span>
            ))}
          {state === 'skipped' && <span className="st-caption">Nicht abgegeben.</span>}
          {state === 'done' && <span className="st-caption">Sitzung beendet.</span>}
        </div>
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
