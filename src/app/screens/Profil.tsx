/**
 * #/profil: what the app has saved about the learner, read-only.
 *
 *   Als Nächstes   the coach's next step and the review date (from the Studio profile)
 *   Fähigkeiten    each skill with its status and evidence (older profiles: the coach's notes)
 *   Sitzungen      every Studio session, newest first, with its scores
 *   Sätze          phrases saved during Stimme calls (the phrase bank)
 *
 * "Profil zurücksetzen" starts the Studio over as a new learner. The server keeps the old file
 * as a backup; saved phrases stay.
 */

import { useEffect, useState } from 'react';
import { fetchPhrases, fetchProfile, resetProfile, type SavedPhrase, type StudioProfile } from '../api';
import { navigate } from '../router';
import { rich } from '../studio/Blocks';
import { BackLink, Button, Card } from '../ui';

type Status = NonNullable<StudioProfile['skills']>[number]['status'];

const STATUS: Record<Status, string> = {
  unknown: 'Noch offen',
  developing: 'Im Aufbau',
  independent: 'Sicher',
  retained: 'Gefestigt',
};

function formatDate(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}) });
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function percent(correct: number, total: number): number {
  return total > 0 ? Math.round((100 * Math.min(correct, total)) / total) : 0;
}

function Stat({ n, one, many }: { n: number; one: string; many: string }) {
  return (
    <span>
      <strong>{n}</strong> {n === 1 ? one : many}
    </span>
  );
}

export function Profil() {
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const [phrases, setPhrases] = useState<SavedPhrase[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetNote, setResetNote] = useState('');

  const load = () => {
    setFailed(false);
    fetchProfile().then(setProfile).catch(() => setFailed(true));
    fetchPhrases().then(setPhrases).catch(() => setPhrases([]));
  };

  useEffect(load, []);

  const onReset = async () => {
    setResetting(true);
    try {
      const res = await resetProfile();
      setResetNote(res.backup ? `Zurückgesetzt. Die alte Fassung liegt als ${res.backup} auf diesem Rechner.` : 'Es gab noch kein Profil.');
      setConfirming(false);
      load();
    } catch {
      setResetNote('Das hat nicht geklappt. Läuft der Server?');
    } finally {
      setResetting(false);
    }
  };

  const history = [...(profile?.history ?? [])].reverse();
  const skills = profile?.skills ?? [];
  const isNew = profile !== null && !profile.notes && history.length === 0;
  const due = profile?.next_review && profile.next_review <= todayIso();

  return (
    <Card className="er-card--wide er-profil" label="Profil">
      <header className="er-card__head">
        <h1 className="er-title">Profil</h1>
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </header>

      {failed && (
        <div className="er-error" role="alert">
          Das Profil konnte nicht geladen werden.{' '}
          <button type="button" className="er-link" onClick={load}>
            Erneut versuchen
          </button>
        </div>
      )}

      {profile === null && !failed && <p className="er-muted">Wird geladen …</p>}

      {isNew && (
        <section className="pf-section pf-next">
          <p className="er-lead">Noch kein Profil.</p>
          <p className="er-muted">Nach deiner ersten Studio-Sitzung steht hier, was du kannst und was als Nächstes kommt.</p>
          <div>
            <Button onClick={() => navigate('studio')}>Im Studio üben</Button>
          </div>
        </section>
      )}

      {profile && !isNew && (
        <>
          {/* ------------------------------------------------ Als Nächstes */}
          <section className="pf-section pf-next" aria-labelledby="pf-next">
            <h2 id="pf-next" className="er-label">
              Als Nächstes
            </h2>
            {profile.next_step && <p className="er-lead">{profile.next_step}</p>}
            {profile.next_review && (
              <p className={due ? 'pf-due' : 'er-muted'}>
                {due ? 'Wiederholung fällig' : 'Wiederholung'} · {formatDate(profile.next_review)}
              </p>
            )}
            <div className="pf-stats">
              <Stat n={profile.sessions_completed ?? history.length} one="Sitzung" many="Sitzungen" />
              <Stat n={profile.exercise_counter ?? 0} one="Übung" many="Übungen" />
              {phrases && <Stat n={phrases.length} one="Satz" many="Sätze" />}
            </div>
            <div>
              <Button onClick={() => navigate('studio')}>Im Studio üben</Button>
            </div>
          </section>

          {/* ------------------------------------------------ Fähigkeiten */}
          <section className="pf-section" aria-labelledby="pf-skills">
            <h2 id="pf-skills" className="er-label">
              Fähigkeiten
            </h2>
            {skills.length > 0 ? (
              <ul className="pf-skills">
                {skills.map((s) => (
                  <li key={s.label} className="pf-skill">
                    <span className="pf-skill__label">{s.label}</span>
                    <span className={`pf-status pf-status--${s.status}`}>{STATUS[s.status] ?? s.status}</span>
                    {s.evidence && <span className="pf-skill__evidence">{s.evidence}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="er-muted">Nach der nächsten Sitzung ordnet der Coach deine Fähigkeiten hier ein.</p>
            )}
            {profile.notes && (
              <details className="pf-notes" open={skills.length === 0}>
                <summary>Notizen des Coaches</summary>
                <ul>
                  {profile.notes
                    .split('\n')
                    .map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
                    .filter(Boolean)
                    .map((line, i) => (
                      <li key={i}>{rich(line)}</li>
                    ))}
                </ul>
              </details>
            )}
          </section>

          {/* ------------------------------------------------ Sitzungen */}
          <section className="pf-section" aria-labelledby="pf-sessions">
            <h2 id="pf-sessions" className="er-label">
              Sitzungen
            </h2>
            <ol className="pf-sessions">
              {history.map((entry, i) => (
                <li key={i} className="pf-session">
                  <div className="pf-session__head">
                    <span className="pf-session__title">{entry.title}</span>
                    <span className="er-muted">{formatDate(entry.date, true)}</span>
                  </div>
                  <ul className="pf-results">
                    {entry.results.map((r, k) => (
                      <li key={k} className="pf-result">
                        <span>{r.label}</span>
                        <span className="pf-bar" aria-hidden="true">
                          <span style={{ width: `${percent(r.correct, r.total)}%` }} />
                        </span>
                        <span className="pf-result__count">
                          {r.correct}/{r.total}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}

      {/* ------------------------------------------------ Sätze */}
      <section className="pf-section" aria-labelledby="pf-phrases">
        <h2 id="pf-phrases" className="er-label">
          Gespeicherte Sätze
        </h2>
        {phrases && phrases.length > 0 ? (
          <ul className="pf-phrases">
            {[...phrases].reverse().map((p) => (
              <li key={p.id} className="pf-phrase">
                <span className="pf-phrase__text" lang="de">
                  {p.phrase}
                </span>
                {p.meaning && <span className="er-muted">{p.meaning}</span>}
                <span className="pf-phrase__date">{formatDate(p.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="er-muted">
            {phrases ? 'Noch keine. Bitte im Stimme-Gespräch den Coach, einen Satz zu speichern.' : 'Wird geladen …'}
          </p>
        )}
      </section>

      {/* ------------------------------------------------ Zurücksetzen */}
      {profile && !isNew && (
        <footer className="pf-reset">
          {confirming ? (
            <div className="pf-reset__confirm" role="group" aria-label="Profil zurücksetzen">
              <p>
                Das Studio beginnt dann wie beim ersten Mal. Die alte Fassung bleibt als Sicherung auf diesem Rechner;
                deine Sätze bleiben.
              </p>
              <div className="pf-reset__actions">
                <button type="button" className="er-link" onClick={() => setConfirming(false)} disabled={resetting}>
                  Abbrechen
                </button>
                <Button onClick={onReset} disabled={resetting}>
                  Zurücksetzen
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" className="er-link er-muted" onClick={() => setConfirming(true)}>
              Profil zurücksetzen
            </button>
          )}
        </footer>
      )}
      {resetNote && (
        <p className="er-muted" role="status">
          {resetNote}
        </p>
      )}
    </Card>
  );
}
