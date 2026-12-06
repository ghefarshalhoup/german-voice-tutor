/**
 * The coach's chat blocks: one small component per block type. Every colour comes with a text
 * label (percent, ✓/✗ with a name, a status word), never colour alone.
 */

import { Fragment, type ReactNode } from 'react';
import type { Block, ScoreRow } from './types';

/** **bold** inside plain text; everything else stays text (no HTML from the model). */
export function rich(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

function pct(correct: number, total: number): number {
  return total > 0 ? Math.round((correct / total) * 1000) / 10 : 0;
}

/** Skill colours: green supported success, amber developing, coral repair. */
function tone(percent: number): 'good' | 'developing' | 'repair' {
  if (percent >= 80) return 'good';
  if (percent >= 50) return 'developing';
  return 'repair';
}

function Bar({ percent }: { percent: number }) {
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div className="st-bar" aria-hidden="true">
      <div className={`st-bar__fill st-bar__fill--${tone(p)}`} style={{ width: `${p}%` }} />
    </div>
  );
}

function Title({ text }: { text?: string | null }) {
  return text ? <h3 className="st-block__title">{text}</h3> : null;
}

function Scorecard({ title, rows, diagnosis }: { title?: string | null; rows: ScoreRow[]; diagnosis?: string | null }) {
  return (
    <section className="st-block st-panel">
      <Title text={title} />
      <ul className="st-scores">
        {rows.map((r, i) => {
          const p = pct(r.correct, r.total);
          return (
            <li key={i} className="st-score">
              <div className="st-score__head">
                <span className="st-score__label">{r.label}</span>
                <span className="st-score__value">{p.toLocaleString('de-DE')} %</span>
              </div>
              <Bar percent={p} />
              <span className="st-caption">
                {r.correct}/{r.total} richtig{r.note ? ` · ${r.note}` : ''}
              </span>
            </li>
          );
        })}
      </ul>
      {diagnosis && <p className="st-text st-diagnosis">{rich(diagnosis)}</p>}
    </section>
  );
}

function Mark({ value, dimension }: { value: boolean | null; dimension: string }) {
  if (value === null) return <span className="st-mark st-mark--none" aria-label={`${dimension}: nicht geprüft`}>–</span>;
  return value ? (
    <span className="st-mark st-mark--ok" aria-label={`${dimension}: richtig`}>✓</span>
  ) : (
    <span className="st-mark st-mark--bad" aria-label={`${dimension}: falsch`}>✗</span>
  );
}

const SERIES_COLOURS = ['var(--st-blue)', 'var(--st-coral)', 'var(--st-green)', 'var(--st-amber)', 'var(--st-slate)'];

function LineChart({
  title,
  labels,
  series,
  note,
}: {
  title?: string | null;
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
  note?: string | null;
}) {
  // A trend needs two points (the server drops such charts too; this covers older sessions).
  series = series.filter((s) => s.values.filter((v) => v !== null).length >= 2);
  if (labels.length < 2 || series.length === 0) return null;
  const W = 560;
  const H = 240;
  const pad = { l: 44, r: 16, t: 14, b: 30 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const n = Math.max(labels.length, 1);
  const x = (i: number) => pad.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
  const y = (v: number) => pad.t + ih - (ih * Math.max(0, Math.min(100, v))) / 100;
  const summary = series
    .map((s) => `${s.name}: ${s.values.map((v, i) => `${labels[i] ?? i + 1} ${v === null ? '–' : `${Math.round(v)} %`}`).join(', ')}`)
    .join('; ');

  return (
    <section className="st-block st-panel">
      <Title text={title} />
      <svg className="st-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title ?? 'Verlauf'}. ${summary}`}>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="st-chart__grid" />
            <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" className="st-chart__axis">
              {v}%
            </text>
          </g>
        ))}
        {labels.map((label, i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="st-chart__axis">
            {label}
          </text>
        ))}
        {series.map((s, si) => {
          const colour = SERIES_COLOURS[si % SERIES_COLOURS.length];
          // Break the line at missing values.
          const segments: string[] = [];
          let current = '';
          s.values.forEach((v, i) => {
            if (v === null) {
              if (current) segments.push(current);
              current = '';
            } else current += `${current ? 'L' : 'M'}${x(i)},${y(v)} `;
          });
          if (current) segments.push(current);
          return (
            <g key={si}>
              {segments.map((d, k) => (
                <path key={k} d={d} fill="none" stroke={colour} strokeWidth={2.5} />
              ))}
              {s.values.map((v, i) =>
                v === null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={colour} />,
              )}
            </g>
          );
        })}
      </svg>
      <ul className="st-legend">
        {series.map((s, si) => (
          <li key={si}>
            <span className="st-legend__dot" style={{ background: SERIES_COLOURS[si % SERIES_COLOURS.length] }} />
            {s.name}
          </li>
        ))}
      </ul>
      {note && <p className="st-caption">{note}</p>}
    </section>
  );
}

const STATUS_LABEL: Record<string, string> = {
  done: 'Geschafft',
  developing: 'Im Aufbau',
  repair: 'Braucht Übung',
  upcoming: 'Kommt noch',
};

export function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case 'text':
      return <p className="st-block st-text">{rich(block.text)}</p>;

    case 'heading':
      return (
        <header className="st-block st-heading">
          <h2>{block.title}</h2>
          {block.meta && <span className="st-caption">{block.meta}</span>}
        </header>
      );

    case 'scorecard':
      return <Scorecard title={block.title} rows={block.rows} diagnosis={block.diagnosis} />;

    case 'error_table':
      return (
        <section className="st-block">
          <Title text={block.title} />
          <div className="st-table-wrap">
            <table className="st-table">
              <thead>
                <tr>
                  <th scope="col">Deine Antwort</th>
                  <th scope="col">Richtig</th>
                  {block.dimensions.map((d) => (
                    <th key={d} scope="col" className="st-table__mark">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((r, i) => (
                  <tr key={i}>
                    <td lang="de">{r.answer}</td>
                    <td lang="de" className="st-strong">
                      {r.correct}
                    </td>
                    {block.dimensions.map((d, k) => (
                      <td key={d} className="st-table__mark">
                        <Mark value={r.marks[k] ?? null} dimension={d} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      );

    case 'comparison':
      return (
        <section className="st-block">
          <Title text={block.title} />
          <dl className="st-panel st-compare">
            <dt>Original</dt>
            <dd lang="de">{block.original}</dd>
            <dt>Korrigiert</dt>
            <dd lang="de" className="st-strong">
              {block.corrected}
            </dd>
            {block.alternative && (
              <>
                <dt>Alternative</dt>
                <dd lang="de">{block.alternative}</dd>
              </>
            )}
          </dl>
          {block.rows.length > 0 && (
            <div className="st-table-wrap">
              <table className="st-table">
                <thead>
                  <tr>
                    <th scope="col">Dein Ausdruck</th>
                    <th scope="col">Korrektur</th>
                    <th scope="col">Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((r, i) => (
                    <tr key={i}>
                      <td lang="de">{r.yours}</td>
                      <td lang="de" className="st-strong">
                        {r.correction}
                      </td>
                      <td>{r.problem}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      );

    case 'noun_cards':
      return (
        <section className="st-block">
          <Title text={block.title} />
          <ul className="st-nouns">
            {block.nouns.map((n, i) => (
              <li key={i} className="st-noun st-panel" lang="de">
                <span className="st-noun__word">
                  <span className={`st-article st-article--${n.article}`}>{n.article}</span> {n.noun}
                </span>
                {n.example && <span className="st-caption">{n.example}</span>}
              </li>
            ))}
          </ul>
        </section>
      );

    case 'line_chart':
      return <LineChart title={block.title} labels={block.labels} series={block.series} note={block.note} />;

    case 'pipeline':
      return (
        <section className="st-block st-panel">
          <Title text={block.title} />
          <ol className="st-pipeline">
            {block.steps.map((s, i) => (
              <li key={i} className="st-score">
                <div className="st-score__head">
                  <span className="st-score__label">{s.label}</span>
                  <span className="st-score__value st-score__value--small">
                    {Math.round(s.percent * 10) / 10} %
                  </span>
                </div>
                <Bar percent={s.percent} />
              </li>
            ))}
          </ol>
          {block.note && <p className="st-text">{rich(block.note)}</p>}
        </section>
      );

    case 'progress_log':
      return (
        <section className="st-block st-panel">
          <Title text={block.title} />
          {block.stats.length > 0 && (
            <dl className="st-stats">
              {block.stats.map((s, i) => (
                <div key={i}>
                  <dt>{s.label}</dt>
                  <dd>{s.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <ul className="st-log">
            {block.items.map((item, i) => (
              <li key={i} className="st-log__item">
                <span className={`st-status st-status--${item.status}`} aria-hidden="true" />
                <span>
                  <span className="st-strong">{item.label}</span>
                  <span className="st-caption">
                    {' '}
                    {STATUS_LABEL[item.status]}
                    {item.note ? ` · ${item.note}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      );

    default:
      return null;
  }
}

export function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="st-blocks">
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} />
      ))}
    </div>
  );
}
