/**
 * Stimme · Rückblick (Figma 18:612): corrections from the existing feedback logic, shown as
 * suggestions. A switch at the top (Rückblick | Transkript) shows the whole conversation in
 * place of the corrections, and "Transkript herunterladen" saves it on the client. Phrases the
 * coach saved during the call are listed under the corrections, with a link to the Profil.
 *
 * With a callId the server also saves the call to the B1 profile (once per id): the learner's own
 * uses of a B1 subskill become spoken evidence. "Im Profil gespeichert" shows only when the server
 * says it saved; a call with no such use is saved and leaves every skill unchanged.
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
  /** One per call: the server records it once, a retry replays the same result. */
  callId?: string;
  /** Guided call: the B1 subskill and its label. */
  target?: string | null;
  targetLabel?: string | null;
  onNewCall: () => void;
}

type Load = { state: 'loading' } | { state: 'ready'; data: Rueckblick } | { state: 'error' };
type View = 'feedback' | 'transcript';

const VIEWS: ReadonlyArray<{ id: View; label: string }> = [
  { id: 'feedback', label: 'Rückblick' },
  { id: 'transcript', label: 'Transkript' },
];

function transcriptText(messages: ReadonlyArray<ChatMessage>): string {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => `${m.role === 'assistant' ? 'Coach' : 'Du'}: ${m.content.trim()}`)
    .join('\n');
}

function downloadTranscript(messages: ReadonlyArray<ChatMessage>, mood: Mood, length: CallLength) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const header = `einfach reden · Gespräch vom ${now.toLocaleString('de-DE')} · ${mood}, ${length} Min\n\n`;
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

export function RueckblickCard({ mood, length, messages, saved = [], callId, target = null, targetLabel = null, onNewCall }: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>('feedback');
  const lines = messages.filter((m) => m.content.trim());
  const hasTranscript = lines.length > 0;

  useEffect(() => {
    let active = true;
    setLoad({ state: 'loading' });
    // Timer: React's development double-mount cancels it, so the model is asked once.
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

  // Left/right arrows move between the two tabs, as in any tab list.
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next: View = view === 'feedback' ? 'transcript' : 'feedback';
    setView(next);
    document.getElementById(`er-tab-${next}`)?.focus();
  };

  return (
    <Card className="er-card--wide" label="Rückblick">
      <div className="er-card__head">
        <div className="er-rueckblick__title">
          <h1 className="er-title">Rückblick</h1>
          <span className="er-muted">
            {mood.charAt(0).toUpperCase() + mood.slice(1)} · {length} Min
            {target ? ` · Geführt: ${targetLabel ?? target}` : ''}
          </span>
        </div>
        <div className="er-tabs" role="tablist" aria-label="Ansicht" onKeyDown={onTabKey}>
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
                    <span className="er-line__who">{who === 'coach' ? 'Coach' : 'Du'}</span>
                    <div className={`er-msg er-msg--${who}`}>{m.content.trim()}</div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="er-lead">Kein Transkript.</p>
          ))}

        {view === 'feedback' && (
          <div aria-live="polite">
            {load.state === 'loading' && <p className="er-muted">Ich lese dein Gespräch …</p>}

            {load.state === 'error' && (
              <div className="er-error" role="alert">
                Der Rückblick konnte nicht erstellt werden.{' '}
                <button type="button" className="er-link" onClick={() => setAttempt((n) => n + 1)}>
                  Erneut versuchen
                </button>
              </div>
            )}

            {load.state === 'ready' && load.data.tooShort && (
              <p className="er-lead">Das Gespräch war zu kurz für einen Rückblick.</p>
            )}

            {load.state === 'ready' && !load.data.tooShort && (
              <>
                {load.data.corrections.length > 0 && (
                  <p className="er-muted" style={{ marginTop: 0, marginBottom: 'var(--space-5)' }}>
                    Nur Vorschläge: Die Transkription kann deine Fehler glätten oder falsch hören.
                  </p>
                )}
                {load.data.corrections.length === 0 ? (
                  <p className="er-lead">Keine Korrekturen. Gut gemacht!</p>
                ) : (
                  <ul className="er-corrections">
                    {load.data.corrections.map((c, i) => (
                      <li key={i}>
                        <dl className="er-correction">
                          <dt>Du sagtest</dt>
                          <dd lang="de">„{c.said}“</dd>
                          <dt>Vorschlag</dt>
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
                  Gespeichert in diesem Gespräch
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
                  Im Profil ansehen <span aria-hidden="true">→</span>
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
            Transkript herunterladen
          </button>
        </div>
        <div className="er-footer__go">
          <button type="button" className="er-link er-back" onClick={() => navigate('home')}>
            Startseite
          </button>
          <Button onClick={onNewCall}>Neues Gespräch</Button>
        </div>
      </div>
    </Card>
  );
}

/** What the call did to the B1 profile, as the server confirmed it. */
function ProfileNote({ data, onRetry }: { data: Rueckblick; onRetry: () => void }) {
  if (!data.profileSaved) {
    return (
      <div className="er-error er-profile-note" role="alert">
        Noch nicht im Profil gespeichert.{' '}
        <button type="button" className="er-link" onClick={onRetry}>
          Erneut versuchen
        </button>
      </div>
    );
  }
  const evidence = data.evidence ?? [];
  const step = data.nextStep;
  return (
    <section className="er-profile-note" aria-labelledby="er-profile-note-title">
      <h2 id="er-profile-note-title" className="er-label">
        <span aria-hidden="true">✓ </span>Im Profil gespeichert
      </h2>
      {evidence.length > 0 ? (
        <ul className="er-profile-note__list">
          {evidence.map((e, i) => (
            <li key={i}>
              <span lang="de" className="er-profile-note__quote">
                „{e.example}“
              </span>
              <span className="er-muted">
                Gesprochen · {e.label} · {e.outcome === 'correct' ? 'richtig' : 'falsch'} · {e.help ? 'mit Hilfe (nachgesprochen)' : 'ohne Hilfe'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="er-muted">Kein eigener Satz zu einer B1-Fähigkeit erkannt · Fähigkeiten unverändert.</p>
      )}
      {step && (
        <p className="er-muted">
          Als Nächstes: {step.activity === 'stimme' ? 'Im Gespräch anwenden' : 'Im Studio üben'} · {step.short ?? step.label}
        </p>
      )}
      <button type="button" className="er-link" onClick={() => navigate('profil')}>
        Im Profil ansehen <span aria-hidden="true">→</span>
      </button>
    </section>
  );
}
