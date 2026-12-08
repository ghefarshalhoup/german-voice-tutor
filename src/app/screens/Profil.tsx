/**
 * #/profil: what the app has saved about the learner, read-only.
 *
 *   Als Nächstes    the one shared next step (backend/learning.py): a subskill, a short reason, and
 *                   two ways to work on it, Studio and Stimme, both for the same subskill
 *   B1-Grammatik    the B1 index; a skill opens to its subskills with the dated evidence from
 *                   Studio (schriftlich) and Stimme (gesprochen). Unassessed: „Noch nicht geprüft“
 *   Notizen         the Studio coach's own notes and skill list (older profiles)
 *   Sitzungen       every Studio session with its scores, and the saved calls
 *   Sätze           phrases saved during Stimme calls (the phrase bank)
 *
 * "Profil zurücksetzen" starts over as a new learner. The server keeps the old files as backups;
 * saved phrases stay.
 */

import { useEffect, useState, type ReactNode } from 'react';
import {
  fetchLearning,
  fetchPhrases,
  fetchProfile,
  resetProfile,
  type Evidence,
  type IndexSkill,
  type LearningOverview,
  type SavedPhrase,
  type StudioProfile,
  type Subskill,
} from '../api';
import { navigate } from '../router';
import { rich } from '../studio/Blocks';
import { Button, Card } from '../ui';

type CoachStatus = NonNullable<StudioProfile['skills']>[number]['status'];

const COACH_STATUS: Record<CoachStatus, string> = {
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
  const [learning, setLearning] = useState<LearningOverview | null>(null);
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const [phrases, setPhrases] = useState<SavedPhrase[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetNote, setResetNote] = useState('');

  const load = () => {
    setFailed(false);
    fetchLearning().then(setLearning).catch(() => setFailed(true));
    fetchProfile().then(setProfile).catch(() => setProfile({}));
    fetchPhrases().then(setPhrases).catch(() => setPhrases([]));
  };

  useEffect(load, []);

  const onReset = async () => {
    setResetting(true);
    try {
      const res = await resetProfile();
      const files = [res.backup, res.learningBackup].filter(Boolean).join(' und ');
      setResetNote(files ? `Zurückgesetzt. Die alte Fassung liegt als ${files} auf diesem Rechner.` : 'Es gab noch kein Profil.');
      setConfirming(false);
      load();
    } catch {
      setResetNote('Das hat nicht geklappt. Läuft der Server?');
    } finally {
      setResetting(false);
    }
  };

  const history = [...(profile?.history ?? [])].reverse();
  const coachSkills = profile?.skills ?? [];
  const calls = (learning?.sessions ?? []).filter((s) => s.kind === 'stimme');
  const hasAnything = history.length > 0 || calls.length > 0 || !!profile?.notes;

  return (
    <Card className="er-card--wide er-profil" label="Profil">
      <header className="er-card__head">
        <h1 className="er-title">Profil</h1>
        {learning && <span className="er-muted">Niveau {learning.level}</span>}
      </header>

      {failed && (
        <div className="er-error" role="alert">
          Das Profil konnte nicht geladen werden.{' '}
          <button type="button" className="er-link" onClick={load}>
            Erneut versuchen
          </button>
        </div>
      )}

      {learning === null && !failed && <p className="er-muted">Wird geladen …</p>}

      {learning && (
        <>
          <NextStepCard learning={learning} />

          {/* ------------------------------------------------ B1-Grammatik */}
          <section className="pf-section" aria-labelledby="pf-index">
            <h2 id="pf-index" className="er-label">
              B1-Grammatik
            </h2>
            <p className="er-muted pf-index__note">
              Gezeigt: zweimal ohne Hilfe richtig, an verschiedenen Beispielen. Später bestätigt: noch einmal ohne Hilfe, an
              einem späteren Tag.
            </p>
            <div className="pf-areas">
              {learning.areas.map((area) => (
                <AreaCard key={area.id} area={area} focus={learning.next_step?.subskill ?? null} />
              ))}
            </div>
          </section>
        </>
      )}

      {/* ------------------------------------------------ Notizen des Coaches (Studio profile) */}
      {(profile?.notes || coachSkills.length > 0) && (
        <section className="pf-section" aria-labelledby="pf-notes">
          <h2 id="pf-notes" className="er-label">
            Notizen des Coaches
          </h2>
          {profile?.next_step && <p className="er-muted">{profile.next_step}</p>}
          {coachSkills.length > 0 && (
            <ul className="pf-skills">
              {coachSkills.map((s) => (
                <li key={s.label} className="pf-skill">
                  <span className="pf-skill__label">{s.label}</span>
                  <span className={`pf-status pf-status--${s.status}`}>{COACH_STATUS[s.status] ?? s.status}</span>
                  {s.evidence && <span className="pf-skill__evidence">{s.evidence}</span>}
                </li>
              ))}
            </ul>
          )}
          {profile?.notes && (
            <details className="pf-notes">
              <summary>Alle Notizen</summary>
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
      )}

      {/* ------------------------------------------------ Sitzungen */}
      {hasAnything && (
        <section className="pf-section" aria-labelledby="pf-sessions">
          <h2 id="pf-sessions" className="er-label">
            Sitzungen
          </h2>
          <div className="pf-stats">
            <Stat n={profile?.sessions_completed ?? history.length} one="Studio-Sitzung" many="Studio-Sitzungen" />
            <Stat n={calls.length} one="Gespräch" many="Gespräche" />
            {phrases && <Stat n={phrases.length} one="Satz" many="Sätze" />}
          </div>
          {calls.length > 0 && (
            <ul className="pf-calls">
              {calls.map((c) => (
                <li key={c.id} className="pf-call">
                  <span className="pf-session__title">{c.title}</span>
                  <span className="er-muted">
                    {formatDate(c.date, true)} · {c.evidence > 0 ? `${c.evidence} ${c.evidence === 1 ? 'Beispiel' : 'Beispiele'}` : 'Fähigkeiten unverändert'}
                  </span>
                </li>
              ))}
            </ul>
          )}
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
      {hasAnything && (
        <footer className="pf-reset">
          {confirming ? (
            <div className="pf-reset__confirm" role="group" aria-label="Profil zurücksetzen">
              <p>
                Studio und B1-Profil beginnen dann wie beim ersten Mal. Die alte Fassung bleibt als Sicherung auf diesem
                Rechner; deine Sätze bleiben.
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

// ---------------------------------------------------------------- Als Nächstes

function NextStepCard({ learning }: { learning: LearningOverview }) {
  const step = learning.next_step;
  if (!step) return null;
  const later = step.due && step.due > todayIso();
  const go = (route: 'studio' | 'stimme') => navigate(route, { skill: step.subskill });
  return (
    <section className="pf-section pf-next" aria-labelledby="pf-next">
      <h2 id="pf-next" className="er-label">
        Als Nächstes
      </h2>
      <p className="er-lead pf-next__skill">
        {step.skill_label ?? step.label}
        {step.short && <span className="pf-next__short"> · {step.short}</span>}
      </p>
      <p className="pf-next__reason">{step.reason}</p>
      {step.due && <p className={later ? 'er-muted' : 'pf-due'}>{later ? `Ab ${formatDate(step.due)}` : 'Fällig'}</p>}
      <div className="pf-next__actions">
        <Button variant={step.activity === 'studio' ? 'primary' : 'secondary'} onClick={() => go('studio')}>
          Im Studio üben
        </Button>
        <Button variant={step.activity === 'stimme' ? 'primary' : 'secondary'} onClick={() => go('stimme')}>
          Im Gespräch anwenden
        </Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- the index

function StatusChip({ status, label, recheck = false }: { status: string; label: string; recheck?: boolean }) {
  return (
    <span className={`pf-status pf-status--${status}`}>
      {label}
      {recheck ? ' · erneut prüfen' : ''}
    </span>
  );
}

function Chevron() {
  return (
    <svg className="pf-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** A disclosure that remembers being opened or closed while the Profil is on screen. */
function Fold({ className, open, summary, children }: { className: string; open: boolean; summary: ReactNode; children: ReactNode }) {
  const [isOpen, setOpen] = useState(open);
  return (
    <details className={className} open={isOpen} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className={`${className}__summary`}>
        {summary}
        <Chevron />
      </summary>
      {isOpen && <div className={`${className}__body`}>{children}</div>}
    </details>
  );
}

/** One area of the B1 index (Kasus & Endungen, Sätze verbinden …) as a card that folds. */
function AreaCard({ area, focus }: { area: LearningOverview['areas'][number]; focus: string | null }) {
  const tested = area.skills.filter((s) => s.status !== 'untested').length;
  const hasFocus = area.skills.some((s) => s.subskills.some((sub) => sub.id === focus));
  return (
    <Fold
      className="pf-area"
      open={hasFocus}
      summary={
        <span className="pf-area__head">
          <span className="pf-area__label">{area.label}</span>
          <span className="pf-area__count">
            {tested} von {area.skills.length} geprüft
          </span>
        </span>
      }
    >
      <ul className="pf-index">
        {area.skills.map((skill) => (
          <SkillRow key={skill.id} skill={skill} focus={focus} />
        ))}
      </ul>
    </Fold>
  );
}

function SkillRow({ skill, focus }: { skill: IndexSkill; focus: string | null }) {
  const hasFocus = skill.subskills.some((s) => s.id === focus);
  return (
    <li className="pf-skill-item">
      <Fold
        className="pf-skillfold"
        open={hasFocus}
        summary={
          <span className="pf-skillfold__head">
            <span className="pf-skill__label">{skill.label}</span>
            <StatusChip status={skill.status} label={skill.statusLabel} />
          </span>
        }
      >
        {skill.subskills.length > 0 ? (
          <ul className="pf-subskills">
            {skill.subskills.map((sub) => (
              <SubskillRow key={sub.id} sub={sub} focus={sub.id === focus} />
            ))}
          </ul>
        ) : (
          <p className="pf-sub__counts">
            Noch keine Übungen dazu.{skill.vhs.length > 0 ? ` VHS-Lernportal B1, Lektion ${skill.vhs.join(' und ')}.` : ''}
          </p>
        )}
      </Fold>
    </li>
  );
}

function counts(sub: Subskill): string {
  const w = sub.counts.written;
  const s = sub.counts.spoken;
  const part = (name: string, c: typeof w) =>
    `${name} ${c.independent} ohne Hilfe${c.guided ? `, ${c.guided} mit Hilfe` : ''}${c.wrong ? `, ${c.wrong} falsch` : ''}`;
  return `${part('Schriftlich', w)} · ${part('Gesprochen', s)}`;
}

function SubskillRow({ sub, focus }: { sub: Subskill; focus: boolean }) {
  return (
    <li className={`pf-sub${focus ? ' pf-sub--focus' : ''}`}>
      <div className="pf-sub__head">
        <span className="pf-sub__label">{sub.short}</span>
        <StatusChip status={sub.status} label={sub.statusLabel} recheck={sub.recheck} />
      </div>
      {sub.evidence.length > 0 ? (
        <>
          <p className="pf-sub__counts">{counts(sub)}</p>
          <ul className="pf-evidence">
            {sub.evidence.map((e) => (
              <EvidenceRow key={e.id} e={e} />
            ))}
          </ul>
        </>
      ) : (
        <p className="pf-sub__counts">Noch kein Beispiel.</p>
      )}
    </li>
  );
}

const OUTCOME: Record<Evidence['outcome'], string> = { correct: 'richtig', wrong: 'falsch', partly: 'teilweise' };

function EvidenceRow({ e }: { e: Evidence }) {
  return (
    <li className={`pf-ev pf-ev--${e.channel}`}>
      <span className="pf-ev__channel">{e.channel === 'written' ? 'Schriftlich' : 'Gesprochen'}</span>
      <span className="pf-ev__example" lang="de">
        „{e.example}“
      </span>
      <span className="pf-ev__meta">
        {formatDate(e.date)} · {e.source === 'studio' ? 'Studio' : 'Stimme'} · {OUTCOME[e.outcome]} · {e.help ? 'mit Hilfe' : 'ohne Hilfe'}
        {e.outcome !== 'correct' && e.expected ? ` · richtig: ${e.expected}` : ''}
      </span>
    </li>
  );
}
