/**
 * Profile (#/profil): floating frosted-glass hub hovering over the sunrise clouds.
 *
 * Features the Next Step focus banner, the 3-card horizontal deck switcher from the storyboard
 * (B1 Grammar | Saved Phrases | Sessions), direct Studio/Voice launch buttons on testable B1
 * subskills, quiet coach notes, and safe profile reset with backup files.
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
type ProfileTab = 'grammar' | 'phrases' | 'sessions';

const COACH_STATUS: Record<CoachStatus, string> = {
  unknown: 'Open',
  developing: 'Building',
  independent: 'Solid',
  retained: 'Confirmed',
};

const SKILL_STATUS_EN: Record<string, string> = {
  untested: 'Not checked',
  building: 'Building',
  shown: 'Shown',
  confirmed: 'Confirmed',
};

function formatDate(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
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

function ArrowGlyph({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dir === 'left' ? <path d="M15 6l-6 6 6 6" /> : <path d="M9 6l6 6-6 6" />}
    </svg>
  );
}

export function Profil() {
  const [learning, setLearning] = useState<LearningOverview | null>(null);
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const [phrases, setPhrases] = useState<SavedPhrase[] | null>(null);
  const [tab, setTab] = useState<ProfileTab>('grammar');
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
      const files = [res.backup, res.learningBackup].filter(Boolean).join(' and ');
      setResetNote(files ? `Reset complete. Backups kept on disk as ${files}.` : 'Nothing to reset yet.');
      setConfirming(false);
      load();
    } catch {
      setResetNote('Reset failed. Is the backend server running?');
    } finally {
      setResetting(false);
    }
  };

  const history = [...(profile?.history ?? [])].reverse();
  const coachSkills = profile?.skills ?? [];
  const calls = (learning?.sessions ?? []).filter((s) => s.kind === 'stimme');
  const hasAnything = history.length > 0 || calls.length > 0 || !!profile?.notes;

  const totalSkills = learning ? learning.areas.reduce((sum, a) => sum + a.skills.length, 0) : 0;
  const testedSkills = learning
    ? learning.areas.reduce((sum, a) => sum + a.skills.filter((s) => s.status !== 'untested').length, 0)
    : 0;

  const tabs: ReadonlyArray<{ id: ProfileTab; title: string; meta: string }> = [
    { id: 'grammar', title: 'B1 Grammar', meta: learning ? `${testedSkills}/${totalSkills} checked` : 'B1 index' },
    { id: 'phrases', title: 'Saved Phrases', meta: phrases ? `${phrases.length} saved` : 'Phrase bank' },
    { id: 'sessions', title: 'Sessions', meta: `${history.length} studio · ${calls.length} voice` },
  ];

  const activeIndex = tabs.findIndex((t) => t.id === tab);
  const stepTab = (delta: number) => setTab(tabs[(activeIndex + delta + tabs.length) % tabs.length].id);

  return (
    <Card className="er-card--wide er-profil" label="Profile">
      <header className="er-card__head">
        <h1 className="er-title">Profile</h1>
        {learning && <span className="er-muted">Level {learning.level}</span>}
      </header>

      {failed && (
        <div className="er-error" role="alert">
          Could not load your profile. Make sure the backend server is running.{' '}
          <button type="button" className="er-link" onClick={load}>
            Try again
          </button>
        </div>
      )}

      {learning && <NextStepCard learning={learning} />}

      {/* 3-card horizontal deck switcher matching the storyboard sketch */}
      <div className="pf-deck-bar" role="tablist" aria-label="Profile sections">
        <button type="button" className="pf-deck-arrow" aria-label="Previous section" onClick={() => stepTab(-1)}>
          <ArrowGlyph dir="left" />
        </button>
        <div className="pf-deck-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              className="pf-deck-tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              <span className="pf-deck-tab__title">{t.title}</span>
              <span className="pf-deck-tab__meta">{t.meta}</span>
            </button>
          ))}
        </div>
        <button type="button" className="pf-deck-arrow" aria-label="Next section" onClick={() => stepTab(1)}>
          <ArrowGlyph dir="right" />
        </button>
      </div>

      {/* ------------------------------------------------ Tab 1: B1 Grammar */}
      {tab === 'grammar' && (
        <section className="pf-section" aria-labelledby="pf-index">
          <h2 id="pf-index" className="er-label">
            B1 Grammar
          </h2>
          <p className="er-muted pf-index__note">
            Shown: two independent correct uses on distinct examples. Confirmed: one more independent use on a later day.
          </p>
          {learning === null && !failed && <p className="er-muted">Loading B1 index…</p>}
          {learning && (
            <div className="pf-areas">
              {learning.areas.map((area) => (
                <AreaCard key={area.id} area={area} focus={learning.next_step?.subskill ?? null} />
              ))}
            </div>
          )}
        </section>
      )}

      {/* ------------------------------------------------ Tab 2: Saved Phrases */}
      {tab === 'phrases' && (
        <section className="pf-section" aria-labelledby="pf-phrases">
          <h2 id="pf-phrases" className="er-label">
            Saved phrases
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
              {phrases ? 'No saved phrases yet. During a voice call, ask your coach to save any German expression.' : 'Loading phrases…'}
            </p>
          )}
        </section>
      )}

      {/* ------------------------------------------------ Tab 3: Sessions & Coach Notes */}
      {tab === 'sessions' && (
        <>
          <section className="pf-section" aria-labelledby="pf-sessions">
            <h2 id="pf-sessions" className="er-label">
              Sessions
            </h2>
            <div className="pf-stats">
              <Stat n={profile?.sessions_completed ?? history.length} one="Studio session" many="Studio sessions" />
              <Stat n={calls.length} one="Voice call" many="Voice calls" />
              {phrases && <Stat n={phrases.length} one="Saved phrase" many="Saved phrases" />}
            </div>
            {!hasAnything && <p className="er-muted">No completed sessions yet. Finish a Studio round or voice call to log your timeline.</p>}
            {calls.length > 0 && (
              <ul className="pf-calls">
                {calls.map((c) => (
                  <li key={c.id} className="pf-call">
                    <span className="pf-session__title">{c.title}</span>
                    <span className="er-muted">
                      {formatDate(c.date, true)} · {c.evidence > 0 ? `${c.evidence} ${c.evidence === 1 ? 'example' : 'examples'}` : 'Skills unchanged'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {history.length > 0 && (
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
            )}
          </section>

          {(profile?.notes || coachSkills.length > 0) && (
            <section className="pf-section" aria-labelledby="pf-notes">
              <h2 id="pf-notes" className="er-label">
                Coach notes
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
                  <summary>All notes</summary>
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

          {hasAnything && (
            <footer className="pf-reset">
              {confirming ? (
                <div className="pf-reset__confirm" role="group" aria-label="Reset profile">
                  <p>
                    Studio and your B1 progress will start fresh. Backups stay on disk and your saved phrases are kept.
                  </p>
                  <div className="pf-reset__actions">
                    <button type="button" className="er-link" onClick={() => setConfirming(false)} disabled={resetting}>
                      Cancel
                    </button>
                    <Button onClick={onReset} disabled={resetting}>
                      Reset
                    </Button>
                  </div>
                </div>
              ) : (
                <button type="button" className="er-link er-muted" onClick={() => setConfirming(true)}>
                  Reset profile
                </button>
              )}
            </footer>
          )}
          {resetNote && (
            <p className="er-muted" role="status">
              {resetNote}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Next step

function NextStepCard({ learning }: { learning: LearningOverview }) {
  const step = learning.next_step;
  if (!step) return null;
  const later = step.due && step.due > todayIso();
  const go = (route: 'studio' | 'stimme') => navigate(route, { skill: step.subskill });
  return (
    <section className="pf-section pf-next" aria-labelledby="pf-next">
      <h2 id="pf-next" className="er-label">
        Next step
      </h2>
      <p className="er-lead pf-next__skill" lang="de">
        {step.skill_label ?? step.label}
        {step.short && <span className="pf-next__short"> · {step.short}</span>}
      </p>
      <p className="pf-next__reason">{step.reason}</p>
      {step.due && <p className={later ? 'er-muted' : 'pf-due'}>{later ? `From ${formatDate(step.due)}` : 'Due now'}</p>}
      <div className="pf-next__actions">
        <Button variant={step.activity === 'studio' ? 'primary' : 'secondary'} onClick={() => go('studio')}>
          Practise in Studio
        </Button>
        <Button variant={step.activity === 'stimme' ? 'primary' : 'secondary'} onClick={() => go('stimme')}>
          Apply in Voice
        </Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- B1 Index

function StatusChip({ status, recheck = false }: { status: string; recheck?: boolean }) {
  return (
    <span className={`pf-status pf-status--${status}`}>
      {SKILL_STATUS_EN[status] ?? status}
      {recheck ? ' · recheck' : ''}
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

function AreaCard({ area, focus }: { area: LearningOverview['areas'][number]; focus: string | null }) {
  const tested = area.skills.filter((s) => s.status !== 'untested').length;
  const hasFocus = area.skills.some((s) => s.subskills.some((sub) => sub.id === focus));
  return (
    <Fold
      className="pf-area"
      open={hasFocus}
      summary={
        <span className="pf-area__head">
          <span className="pf-area__label" lang="de">
            {area.label}
          </span>
          <span className="pf-area__count">
            {tested} of {area.skills.length} checked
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
            <span className="pf-skill__label" lang="de">
              {skill.label}
            </span>
            <StatusChip status={skill.status} />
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
            Not yet mapped to exercises.{skill.vhs.length > 0 ? ` VHS B1 unit ${skill.vhs.join(' & ')}.` : ''}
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
    `${name} ${c.independent} independent${c.guided ? `, ${c.guided} guided` : ''}${c.wrong ? `, ${c.wrong} wrong` : ''}`;
  return `${part('Written', w)} · ${part('Spoken', s)}`;
}

function SubskillRow({ sub, focus }: { sub: Subskill; focus: boolean }) {
  return (
    <li className={`pf-sub${focus ? ' pf-sub--focus' : ''}`}>
      <div className="pf-sub__head">
        <span className="pf-sub__label" lang="de">
          {sub.short}
        </span>
        <div className="pf-sub__right">
          <StatusChip status={sub.status} recheck={sub.recheck} />
          <div className="pf-sub__launch">
            <button type="button" className="pf-mini-btn" onClick={() => navigate('studio', { skill: sub.id })}>
              Studio
            </button>
            <button type="button" className="pf-mini-btn" onClick={() => navigate('stimme', { skill: sub.id })}>
              Speak
            </button>
          </div>
        </div>
      </div>
      {sub.evidence.length > 0 ? (
        <ul className="pf-evidence" aria-label={counts(sub)}>
          {sub.evidence.map((e) => (
            <EvidenceRow key={e.id} e={e} />
          ))}
        </ul>
      ) : (
        <p className="pf-sub__counts">No examples recorded yet.</p>
      )}
    </li>
  );
}

const OUTCOME: Record<Evidence['outcome'], string> = { correct: 'correct', wrong: 'wrong', partly: 'partly' };

function EvidenceRow({ e }: { e: Evidence }) {
  return (
    <li className={`pf-ev pf-ev--${e.channel}`}>
      <span className="pf-ev__channel">{e.channel === 'written' ? 'Written' : 'Spoken'}</span>
      <span className="pf-ev__example" lang="de">
        „{e.example}“
      </span>
      <span className="pf-ev__meta">
        {formatDate(e.date)} · {OUTCOME[e.outcome]} · {e.help ? 'guided' : 'independent'}
        {e.outcome !== 'correct' && e.expected ? ` · expected: ${e.expected}` : ''}
      </span>
    </li>
  );
}
