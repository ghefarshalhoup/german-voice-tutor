/**
 * Stimme · Rückblick (Figma 18:612): corrections from the existing feedback logic, shown as
 * suggestions, a "Transkript anzeigen" toggle, and a client-side "Transkript herunterladen".
 * Nothing about the call is stored on the server.
 */

import { useEffect, useState } from 'react';
import { fetchRueckblick, type CallLength, type Mood, type Rueckblick } from '../api';
import { navigate } from '../router';
import { Button, Card } from '../ui';
import type { ChatMessage } from '../../voice/tutorSession';

interface Props {
  mood: Mood;
  length: CallLength;
  messages: ReadonlyArray<ChatMessage>;
  onNewCall: () => void;
}

type Load = { state: 'loading' } | { state: 'ready'; data: Rueckblick } | { state: 'error' };

function transcriptText(messages: ReadonlyArray<ChatMessage>): string {
  return messages
    .filter((m) => m.content.trim())
    .map((m) => `${m.role === 'assistant' ? 'Tutor' : 'Du'}: ${m.content.trim()}`)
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

export function RueckblickCard({ mood, length, messages, onNewCall }: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [showTranscript, setShowTranscript] = useState(false);
  const hasTranscript = messages.some((m) => m.content.trim());

  useEffect(() => {
    let active = true;
    setLoad({ state: 'loading' });
    // Timer: React's development double-mount cancels it, so the model is asked once.
    const timer = window.setTimeout(() => {
      fetchRueckblick(mood, length, messages)
        .then((data) => active && setLoad({ state: 'ready', data }))
        .catch(() => active && setLoad({ state: 'error' }));
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mood, length, messages, attempt]);

  return (
    <Card label="Rückblick">
      <h1 className="er-title">Rückblick</h1>

      <div className="er-grow" aria-live="polite">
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
                      <dd lang="de">„{c.better}“</dd>
                      {c.why && <dd className="er-correction__why">{c.why}</dd>}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
            <p className="er-muted" style={{ marginTop: 'var(--space-4)', marginBottom: 0 }}>
              Nur Vorschläge: Die Transkription kann deine Fehler glätten oder falsch hören.
            </p>
          </>
        )}
      </div>

      {showTranscript && (
        <pre className="er-transcript" lang="de" aria-label="Transkript">
          {hasTranscript ? transcriptText(messages) : 'Kein Transkript.'}
        </pre>
      )}

      <div className="er-actions">
        <Button onClick={onNewCall}>Neues Gespräch</Button>
        <button
          type="button"
          className="er-link"
          aria-expanded={showTranscript}
          onClick={() => setShowTranscript((on) => !on)}
        >
          {showTranscript ? 'Transkript ausblenden' : 'Transkript anzeigen'}
        </button>
        <button
          type="button"
          className="er-link"
          disabled={!hasTranscript}
          onClick={() => downloadTranscript(messages, mood, length)}
        >
          Transkript herunterladen
        </button>
        <button type="button" className="er-link er-back" onClick={() => navigate('home')}>
          Startseite
        </button>
      </div>
    </Card>
  );
}
