/**
 * The left panel: the current Übung. The learner answers here and presses Abgeben; nothing is
 * graded before that. Answers live in the screen's state, so asking the coach a question in the
 * chat never loses a draft.
 */

import type { Answers, Exercise, Item } from './types';

export type ExerciseState = 'none' | 'open' | 'submitted' | 'skipped' | 'done';

interface Props {
  exercise: Exercise | null;
  state: ExerciseState;
  answers: Answers;
  busy: boolean;
  onChange: (id: string, values: string[]) => void;
  onSubmit: () => void;
}

export function isAnswered(item: Item, answers: Answers): boolean {
  const values = answers[item.id] ?? [];
  if (item.kind === 'gaps') return item.fields.every((_, i) => (values[i] ?? '').trim() !== '');
  return (values[0] ?? '').trim() !== '';
}

function ItemView({
  item,
  index,
  values,
  disabled,
  onChange,
}: {
  item: Item;
  index: number;
  values: string[];
  disabled: boolean;
  onChange: (values: string[]) => void;
}) {
  const number = <span className="st-item__num">{index + 1}.</span>;

  if (item.kind === 'choice') {
    return (
      <fieldset className="st-item st-item--choice" disabled={disabled}>
        <legend className="st-item__prompt" lang="de">
          {number} {item.prompt}
        </legend>
        {item.hint && <p className="st-caption">{item.hint}</p>}
        <div className="st-options">
          {item.options.map((option) => (
            <label key={option} className="st-option">
              <input
                type="radio"
                name={`st-item-${item.id}`}
                value={option}
                checked={values[0] === option}
                onChange={() => onChange([option])}
              />
              <span lang="de">{option}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  if (item.kind === 'gaps') {
    return (
      <fieldset className="st-item" disabled={disabled}>
        <legend className="st-item__prompt" lang="de">
          {number} {item.prompt}
        </legend>
        {item.hint && <p className="st-caption">{item.hint}</p>}
        <div className="st-fields">
          {item.fields.map((label, i) => {
            const id = `st-${item.id}-${i}`;
            return (
              <div key={i} className="st-field">
                <label htmlFor={id} className="st-caption">
                  {label}
                </label>
                <input
                  id={id}
                  className="st-input"
                  lang="de"
                  autoComplete="off"
                  spellCheck={false}
                  value={values[i] ?? ''}
                  placeholder="…"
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
      </fieldset>
    );
  }

  const id = `st-${item.id}`;
  return (
    <div className="st-item">
      <label htmlFor={id} className="st-item__prompt" lang="de">
        {number} {item.prompt}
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
      {item.hint && <p className="st-caption">{item.hint}</p>}
    </div>
  );
}

export function ExercisePanel({ exercise, state, answers, busy, onChange, onSubmit }: Props) {
  if (!exercise || state === 'none') {
    return (
      <section className="st-exercise st-exercise--empty" aria-label="Übung">
        <p className="er-label">Übung</p>
        <p className="er-lead">Hier erscheint deine Übung.</p>
        <p className="er-muted">Sprich mit dem Coach: was du üben möchtest, wie und wie lange.</p>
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
        <span className="st-caption" aria-live="polite">
          {answered}/{total}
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
          {state === 'submitted' && <span className="st-caption">Abgegeben. Die Auswertung steht rechts.</span>}
          {state === 'skipped' && <span className="st-caption">Nicht abgegeben.</span>}
          {state === 'done' && <span className="st-caption">Sitzung beendet.</span>}
        </div>
      </form>
    </section>
  );
}

/** The message the coach receives on Abgeben (it starts with ANTWORTEN, see the app contract). */
export function answersMessage(exercise: Exercise, answers: Answers): string {
  const lines = exercise.items.map((item, i) => {
    const values = answers[item.id] ?? [];
    const none = '(keine Antwort)';
    if (item.kind === 'gaps') {
      const filled = item.fields.map((label, k) => `${label}: ${(values[k] ?? '').trim() || none}`).join(' | ');
      return `${i + 1}. ${item.prompt} → ${filled}`;
    }
    return `${i + 1}. ${item.prompt} → ${(values[0] ?? '').trim() || none}`;
  });
  return `ANTWORTEN zu „${exercise.title}“\n${lines.join('\n')}`;
}
