import { useEffect, useState } from 'react';
import { fetchProfile, type StudioProfile } from '../api';
import { navigate } from '../router';
import { MicIcon, SheetIcon } from '../ui';

/**
 * Home: a greeting, the two ways to practise and one line of progress.
 *
 *   Guten Abend.
 *   Was übst du heute?
 *   [ Studio            ]  [ Stimme            ]
 *     what comes next        mood · length
 *   3 Sitzungen · 36 Übungen · Wiederholung fällig      Profil →
 *
 * Chat (#/chat) and the original screen (#/alt) still work by address; they are not on Home.
 */

function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 11) return 'Guten Morgen';
  if (h < 18) return 'Guten Tag';
  return 'Guten Abend';
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** An unfinished Studio session in this browser (the Studio resumes it). */
function hasOpenStudioSession(): boolean {
  try {
    const saved = JSON.parse(window.localStorage.getItem('er-studio-session-v2') ?? 'null') as {
      turns?: { reply?: { session_done?: boolean } }[];
    } | null;
    const turns = saved?.turns ?? [];
    return turns.length > 1 && !turns.some((t) => t.reply?.session_done);
  } catch {
    return false;
  }
}

function stimmeSummary(): string {
  try {
    const s = JSON.parse(window.localStorage.getItem('er-stimme-settings-v1') ?? 'null') as {
      mood?: string;
      length?: number;
    } | null;
    return `${s?.mood ?? 'geduldig'} · ${s?.length ?? 10} Min`;
  } catch {
    return 'geduldig · 10 Min';
  }
}

export function Home() {
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const open = hasOpenStudioSession();

  useEffect(() => {
    fetchProfile()
      .then(setProfile)
      .catch(() => setProfile(null));
  }, []);

  const sessions = profile?.sessions_completed ?? profile?.history?.length ?? 0;
  const due = !!profile?.next_review && profile.next_review <= todayIso();
  const isNew = !profile || (!profile.notes && sessions === 0);

  return (
    <main className="er-home" aria-label="einfach reden">
      <header className="er-home__hello">
        <h1 className="er-display">{greeting()}.</h1>
        <p className="er-home__ask">Was übst du heute?</p>
      </header>

      <div className="er-home__grid">
        <button type="button" className="er-tile er-tile--primary" onClick={() => navigate('studio')}>
          <span className="er-tile__icon">
            <SheetIcon />
          </span>
          <span className="er-tile__title">Studio</span>
          <span className="er-tile__sub">Übungen mit dem Coach. Er korrigiert jede Antwort und wählt die nächste Runde.</span>
          <span className="er-tile__meta">
            {open
              ? 'Deine Sitzung läuft noch.'
              : profile?.next_step
                ? `Als Nächstes: ${profile.next_step}`
                : isNew
                  ? 'Zum Start: ein kurzer Einstufungstest.'
                  : 'Der Coach schlägt dir drei Themen vor.'}
          </span>
          <span className="er-tile__go">
            {open ? 'Sitzung fortsetzen' : 'Sitzung starten'} <span aria-hidden="true">→</span>
          </span>
        </button>

        <button type="button" className="er-tile" onClick={() => navigate('stimme')}>
          <span className="er-tile__icon">
            <MicIcon />
          </span>
          <span className="er-tile__title">Stimme</span>
          <span className="er-tile__sub">Ein Gespräch auf Deutsch. Danach siehst du, was du besser sagen kannst.</span>
          <span className="er-tile__meta">{stimmeSummary()}</span>
          <span className="er-tile__go">
            Gespräch starten <span aria-hidden="true">→</span>
          </span>
        </button>
      </div>

      {profile && !isNew && (
        <footer className="er-home__progress">
          <span>
            <strong>{sessions}</strong> {sessions === 1 ? 'Sitzung' : 'Sitzungen'}
          </span>
          <span>
            <strong>{profile.exercise_counter ?? 0}</strong> {profile.exercise_counter === 1 ? 'Übung' : 'Übungen'}
          </span>
          {profile.next_review && (
            <span className={due ? 'er-home__due' : undefined}>{due ? 'Wiederholung fällig' : 'Nächste Wiederholung geplant'}</span>
          )}
          <a href="#/profil" className="er-link er-home__profil">
            Profil <span aria-hidden="true">→</span>
          </a>
        </footer>
      )}
    </main>
  );
}
