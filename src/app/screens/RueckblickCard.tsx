/**
 * Speak · Report (Rückblick): floating frosted-glass report hovering in the clouds.
 *
 * Renders the highlight win (`oneBigWin` + `levelEstimate` returned by POST /api/rueckblick),
 * itemized suggestions (`You said` -> `Suggestion` + `Why`), confirmed spoken B1 evidence,
 * phrases saved during the call, full Transcript tab, and client-side .txt download.
 */

import { useEffect, useState, type KeyboardEvent } from 'react';
import { fetchRueckblick, type CallLength, type Mood, type Rueckblick } from '../api';
import { navigate } from '../router';
import { Button, Card } from '../ui';
import type { ChatMessage, SavedPhrase } from '../../voice/tutorSession';

interface Props {
  mood: Mood;
  length: CallLength;
  messages: ReadonlyArray<ChatMessage>;
  saved?: ReadonlyArray<SavedPhrase>;
  callId?: string;
  target?: string | null;
  targetLabel?: string | null;
  onNewCall: () => void;
}

type Load = { state: 'loading' } | { state: 'ready'; data: Rueckblick } | { state: 'error' };
type View = 'feedback' | 'transcript';

const VIEWS: ReadonlyArray<{ id: View; label: string }> = [
  { id: 'feedback', label: 'Report' },
  { id: 'transcript', label: 'Transcript' },
];

const MOOD_LABEL: Record<Mood, string> = {
  locker: 'Casual',
  geduldig: 'Patient',
  streng: 'Strict',
};

function transcriptText(messages: ReadonlyArray<ChatMessage>): string {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => `${m.role === 'assistant' ? 'Coach' : 'You'}: ${m.content.trim()}`)
    .join('\n');
}

function downloadTranscript(messages: ReadonlyArray<ChatMessage>, mood: Mood, length: CallLength) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const header = `einfach reden · Call on ${now.toLocaleString('en-GB')} · ${MOOD_LABEL[mood]}, ${length} min\n\n`;
  const blob = new Blob([header + transcriptText(messages) + '\n'], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `einfach-reden-${stamp}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RueckblickCard({
  mood,
  length,
  messages,
  saved = [],
  callId,
  target = null,
  targetLabel = null,
  onNewCall,
}: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>('feedback');
  const lines = messages.filter((m) => m.content.trim());
  const hasTranscript = lines.length > 0;

  useEffect(() => {
    let active = true;
    setLoad({ state: 'loading' });
    const timer = window.setTimeout(() => {
      fetchRueckblick(mood, length, messages, callId, target)
        .then((data) => active && setLoad({ state: 'ready', data }))
        .catch(() => active && setLoad({ state: 'error' }));
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mood, length, messages, callId, target, attempt]);

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: View = view === 'feedback' ? 'transcript' : 'feedback';
    setView(next);
    document.getElementById(`er-tab-${next}`)?.focus();
  };

  return (
    <Card className="er-card--wide" label="Report">
      <div className="er-card__head">
        <div className="er-rueckblick__title">
          <h1 className="er-title">Report</h1>
          <span className="er-muted">
            {MOOD_LABEL[mood]} · {length} min
            {target ? ` · Guided: ${targetLabel ?? target}` : ''}
          </span>
        </div>
        <div className="er-tabs" role="tablist" aria-label="View" onKeyDown={onTabKey}>
          {VIEWS.map((v) => (
            <button
              key={v.id}
              id={`er-tab-${v.id}`}
              type="button"
              role="tab"
              className="er-tab"
              aria-selected={view === v.id}
              aria-controls="er-rueckblick-panel"
              tabIndex={view === v.id ? 0 : -1}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div id="er-rueckblick-panel" className="er-grow" role="tabpanel" aria-labelledby={`er-tab-${view}`}>
        {view === 'transcript' &&
          (hasTranscript ? (
            <div className="er-transcript-lines" lang="de">
              {lines.map((m, i) => {
                const who = m.role === 'assistant' ? 'coach' : 'me';
                return (
                  <div key={i} className={`er-line er-line--${who}`}>
                    <span className="er-line__who">{who === 'coach' ? 'Coach' : 'You'}</span>
                    <div className={`er-msg er-msg--${who}`}>{m.content.trim()}</div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="er-lead">No transcript recorded.</p>
          ))}

        {view === 'feedback' && (
          <div aria-live="polite">
            {load.state === 'loading' && <p className="er-muted">Reviewing your conversation…</p>}

            {load.state === 'error' && (
              <div className="er-error" role="alert">
                Could not generate the report.{' '}
                <button type="button" className="er-link" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              </div>
            )}

            {load.state === 'ready' && load.data.tooShort && (
              <p className="er-lead">The conversation was too short for a full report.</p>
            )}

            {load.state === 'ready' && !load.data.tooShort && (
              <>
                {(load.data.oneBigWin || load.data.levelEstimate) && (
                  <section className="er-win" aria-label="Highlight">
                    <div className="er-win__head">
                      <h2 className="er-label">Highlight</h2>
                      {load.data.levelEstimate && <span className="er-win__level">{load.data.levelEstimate}</span>}
                    </div>
                    {load.data.oneBigWin && <p className="er-win__text">{load.data.oneBigWin}</p>}
                  </section>
                )}

                {load.data.corrections.length > 0 && (
                  <p className="er-muted" style={{ marginTop: 0, marginBottom: 'var(--space-5)' }}>
                    Suggestions only: speech transcription can smooth over or mishear small endings.
                  </p>
                )}
                {load.data.corrections.length === 0 ? (
                  <p className="er-lead">No corrections needed. Great job!</p>
                ) : (
                  <ul className="er-corrections">
                    {load.data.corrections.map((c, i) => (
                      <li key={i}>
                        <dl className="er-correction">
                          <dt>You said</dt>
                          <dd lang="de">„{c.said}“</dd>
                          <dt>Suggestion</dt>
                          <dd lang="de" className="er-correction__better">
                            „{c.better}“
                          </dd>
                          {c.why && <dd className="er-correction__why">{c.why}</dd>}
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {load.state === 'ready' && callId && <ProfileNote data={load.data} onRetry={() => setAttempt((n) => n + 1)} />}

            {saved.length > 0 && (
              <section className="er-saved" aria-labelledby="er-saved-title">
                <h2 id="er-saved-title" className="er-label">
                  Saved in this call
                </h2>
                <ul>
                  {saved.map((p) => (
                    <li key={p.id}>
                      <span lang="de">{p.phrase}</span>
                      {p.meaning && <span className="er-muted">{p.meaning}</span>}
                    </li>
                  ))}
                </ul>
                <button type="button" className="er-link" onClick={() => navigate('profil')}>
                  Open profile <span aria-hidden="true">→</span>
                </button>
              </section>
            )}
          </div>
        )}
      </div>

      <div className="er-footer">
        <div className="er-footer__tools">
          <button
            type="button"
            className="er-link"
            disabled={!hasTranscript}
            onClick={() => downloadTranscript(messages, mood, length)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M12 4v11 M7 10l5 5 5-5 M5 20h14" />
            </svg>
            Download transcript
          </button>
        </div>
        <div className="er-footer__go">
          <button type="button" className="er-link er-back" onClick={() => navigate('home')}>
            Cover
          </button>
          <Button onClick={onNewCall}>New call</Button>
        </div>
      </div>
    </Card>
  );
}

function ProfileNote({ data, onRetry }: { data: Rueckblick; onRetry: () => void }) {
  if (!data.profileSaved) {
    return (
      <div className="er-error er-profile-note" role="alert">
        Not saved to profile yet.{' '}
        <button type="button" className="er-link" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  const evidence = data.evidence ?? [];
  const step = data.nextStep;
  return (
    <section className="er-profile-note" aria-labelledby="er-profile-note-title">
      <h2 id="er-profile-note-title" className="er-label">
        <span aria-hidden="true">✓ </span>Saved to profile
      </h2>
      {evidence.length > 0 ? (
        <ul className="er-profile-note__list">
          {evidence.map((e, i) => (
            <li key={i}>
              <span lang="de" className="er-profile-note__quote">
                „{e.example}“
              </span>
              <span className="er-muted">
                Spoken · {e.label} · {e.outcome === 'correct' ? 'correct' : 'incorrect'} · {e.help ? 'guided' : 'independent'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="er-muted">No standalone B1 skill use detected · Skills unchanged.</p>
      )}
      {step && (
        <p className="er-muted">
          Next step: {step.activity === 'stimme' ? 'Apply in voice' : 'Practise in Studio'} · {step.short ?? step.label}
        </p>
      )}
      <button type="button" className="er-link" onClick={() => navigate('profil')}>
        Open profile <span aria-hidden="true">→</span>
      </button>
    </section>
  );
}
