/**
 * Home (#/): Sunrise cloud cover -> floating frosted-glass Pathway Portal -> 3-card Profile deck.
 *
 * Wired directly to existing backend endpoints (GET /api/learning, GET /api/studio/profile,
 * GET /voice/phrases) and localStorage state with honest empty/offline fallbacks.
 */

import { useEffect, useState } from 'react';
import {
  fetchLearning,
  fetchPhrases,
  fetchProfile,
  type LearningOverview,
  type SavedPhrase,
  type StudioProfile,
} from '../api';
import { navigate } from '../router';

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

function stimmeSettingsLabel(): string {
  try {
    const s = JSON.parse(window.localStorage.getItem('er-stimme-settings-v1') ?? 'null') as {
      mood?: string;
      length?: number;
    } | null;
    const moodMap: Record<string, string> = {
      locker: 'Casual',
      geduldig: 'Patient',
      streng: 'Strict',
    };
    const mood = moodMap[s?.mood ?? 'geduldig'] ?? 'Patient';
    return `${mood} · ${s?.length ?? 10} min`;
  } catch {
    return 'Patient · 10 min';
  }
}

function CoachGlyph() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 18.5v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1" />
      <circle cx="12" cy="7.5" r="3.5" />
    </svg>
  );
}

function VoiceOrbMark() {
  return (
    <span className="cl-voice-orb" aria-hidden="true">
      <span className="cl-voice-orb__bar" style={{ height: 10 }} />
      <span className="cl-voice-orb__bar" style={{ height: 18 }} />
      <span className="cl-voice-orb__bar" style={{ height: 10 }} />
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

export function Home() {
  const [learning, setLearning] = useState<LearningOverview | null>(null);
  const [profile, setProfile] = useState<StudioProfile | null>(null);
  const [phrases, setPhrases] = useState<SavedPhrase[] | null>(null);
  const [activeCard, setActiveCard] = useState(0);
  const [activeNav, setActiveNav] = useState<'start' | 'practice' | 'profile'>('start');

  const openStudio = hasOpenStudioSession();

  useEffect(() => {
    fetchLearning().then(setLearning).catch(() => setLearning(null));
    fetchProfile().then(setProfile).catch(() => setProfile(null));
    fetchPhrases().then(setPhrases).catch(() => setPhrases(null));
  }, []);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const vh = window.innerHeight;
      const profileEl = document.getElementById('section-profile');
      const profileTop = profileEl ? profileEl.getBoundingClientRect().top : Infinity;
      if (profileTop < vh * 0.5) setActiveNav('profile');
      else if (y > vh * 0.55) setActiveNav('practice');
      else setActiveNav('start');
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const scrollTo = (id: string) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (id === 'section-start') {
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
      return;
    }
    document.getElementById(id)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };

  const nextStep = learning?.next_step ?? null;

  const launchQuickChallenge = () => {
    if (openStudio) {
      navigate('studio', { quick: '1' });
      return;
    }
    if (nextStep) {
      navigate('studio', { skill: nextStep.subskill, quick: '1' });
      return;
    }
    navigate('studio', { quick: '1' });
  };

  const launchSpeak = () => {
    if (nextStep?.activity === 'stimme') {
      navigate('stimme', { skill: nextStep.subskill });
      return;
    }
    navigate('stimme');
  };

  // Real derived profile stats (never invented)
  const totalSkills = learning ? learning.areas.reduce((sum, a) => sum + a.skills.length, 0) : 0;
  const testedSkills = learning
    ? learning.areas.reduce((sum, a) => sum + a.skills.filter((s) => s.status !== 'untested').length, 0)
    : 0;
  const studioCount = profile?.sessions_completed ?? profile?.history?.length ?? 0;
  const callCount = (learning?.sessions ?? []).filter((s) => s.kind === 'stimme').length;
  const phraseCount = phrases?.length ?? 0;

  const deckCards = [
    {
      id: 'grammar',
      title: 'B1 Grammar',
      badge: learning ? `${testedSkills} of ${totalSkills} checked` : 'B1 index',
      body: nextStep
        ? `Current focus: ${nextStep.skill_label ?? nextStep.label}${nextStep.short ? ` (${nextStep.short})` : ''}.`
        : 'Written and spoken evidence tracked across six B1 grammar areas.',
      pills: learning
        ? []
        : [
            { text: 'Kasus & Endungen', german: true },
            { text: 'Sätze verbinden', german: true },
            { text: 'Konjunktiv II', german: true },
          ],
      items: learning
        ? learning.areas.slice(0, 3).map((a) => ({
            left: a.label,
            right: `${a.skills.filter((s) => s.status !== 'untested').length}/${a.skills.length}`,
            german: false,
          }))
        : [],
      cta: 'Open B1 map',
      onAction: () => navigate('profil'),
    },
    {
      id: 'phrases',
      title: 'Saved Phrases',
      badge: phrases ? `${phraseCount} saved` : 'Phrase bank',
      body:
        phrases && phrases.length > 0
          ? 'Expressions your coach saved during voice conversations.'
          : 'Ask your voice coach to save any German expression mid-call.',
      pills:
        phrases && phrases.length > 0
          ? []
          : [
              { text: 'Voice-triggered save', german: false },
              { text: 'Always synced', german: false },
            ],
      items: (phrases ?? [])
        .slice(-3)
        .reverse()
        .map((p) => ({
          left: p.phrase,
          right: p.meaning || '',
          german: true,
        })),
      cta: 'View phrase bank',
      onAction: () => navigate('profil'),
    },
    {
      id: 'sessions',
      title: 'Sessions',
      badge: studioCount + callCount > 0 ? `${studioCount} studio · ${callCount} voice` : 'Timeline',
      body:
        studioCount + callCount > 0
          ? 'Every graded Studio round and spoken report saved in one log.'
          : 'Completed Studio worksheets and voice reports collect here.',
      pills:
        studioCount + callCount > 0
          ? []
          : [
              { text: 'Studio scorecards', german: false },
              { text: 'Voice transcripts', german: false },
            ],
      items: (learning?.sessions ?? []).slice(0, 3).map((s) => ({
        left: s.title,
        right: s.kind === 'stimme' ? 'Voice' : 'Studio',
        german: false,
      })),
      cta: 'Open full profile',
      onAction: () => navigate('profil'),
    },
  ];

  const posFor = (index: number): 'center' | 'left' | 'right' => {
    if (index === activeCard) return 'center';
    return (index - activeCard + 3) % 3 === 1 ? 'right' : 'left';
  };

  const stepDeck = (delta: number) => setActiveCard((prev) => (prev + delta + deckCards.length) % deckCards.length);

  return (
    <>
      <header className="cl-nav" aria-label="Primary navigation">
        <a
          href="#/"
          className="cl-nav__brand"
          onClick={(e) => {
            e.preventDefault();
            scrollTo('section-start');
          }}
        >
          Einfach Reden
        </a>
        <nav className="cl-nav__links" aria-label="Sections">
          <button
            type="button"
            className="cl-nav__link"
            aria-current={activeNav === 'start' ? 'true' : undefined}
            onClick={() => scrollTo('section-start')}
          >
            Start
          </button>
          <button
            type="button"
            className="cl-nav__link"
            aria-current={activeNav === 'practice' ? 'true' : undefined}
            onClick={() => scrollTo('section-pathways')}
          >
            Practice
          </button>
          <button
            type="button"
            className="cl-nav__link"
            aria-current={activeNav === 'profile' ? 'true' : undefined}
            onClick={() => scrollTo('section-profile')}
          >
            Profile
          </button>
        </nav>
      </header>

      <main id="section-start" aria-label="Einfach Reden">
        {/* Plane 2: Hero Title above the single painted sunrise sun, sandwiched between mid & foreground clouds */}
        <section className="cl-hero" aria-label="Cover">
          <div className="cl-hero__sticky">
            <div className="cl-hero__title-wrap">
              <h1 className="cl-hero__title">Einfach Reden</h1>
            </div>
          </div>
        </section>

        {/* Floating frosted-glass world above parted clouds */}
        <div className="cl-content">
          <section id="section-pathways" className="cl-pathways" aria-label="Choose how to practise">
            <div className="cl-portal">
              {/* Featured top zone: Learn a rule */}
              <button type="button" className="cl-portal__lead" onClick={() => navigate('studio')}>
                <span className="cl-portal__lead-main">
                  <span className="cl-coach-mark">
                    <CoachGlyph />
                  </span>
                  <span className="cl-portal__title">Learn a rule</span>
                  <span className="cl-portal__desc">
                    Start a calm chat with your coach, agree on a topic, and practise side by side on a live worksheet.
                  </span>
                </span>
                <span className="cl-cta">
                  {openStudio ? 'Resume chat' : 'Open chat'} <span aria-hidden="true">→</span>
                </span>
              </button>

              {/* Companion split row: Speak (with real Voice Orb) | Quick challenge (with live pickup tag) */}
              <div className="cl-portal__split">
                <button type="button" className="cl-zone" onClick={launchSpeak}>
                  <div className="cl-zone__head">
                    <VoiceOrbMark />
                    <h2 className="cl-zone__title">Speak</h2>
                  </div>
                  <p className="cl-zone__desc">
                    Talk freely in German in real time, then review your highlights and suggestions in a calm report.
                  </p>
                  <span className="cl-zone__meta">
                    {nextStep?.activity === 'stimme' ? (
                      <>
                        {stimmeSettingsLabel()} · <strong lang="de">{nextStep.skill_label ?? nextStep.label}</strong>
                      </>
                    ) : (
                      stimmeSettingsLabel()
                    )}
                  </span>
                  <span className="cl-zone__go">
                    Start voice call <span aria-hidden="true">→</span>
                  </span>
                </button>

                <button type="button" className="cl-zone" onClick={launchQuickChallenge}>
                  <div className="cl-zone__head cl-zone__head--spread">
                    <h2 className="cl-zone__title">Quick challenge</h2>
                    <span className="cl-pickup-tag">
                      <span className="cl-pickup-tag__dot" aria-hidden="true" />
                      {openStudio ? 'In progress' : nextStep ? 'Next B1 step' : 'Quick pickup'}
                    </span>
                  </div>
                  <p className="cl-zone__desc">
                    {openStudio
                      ? 'Pick up the Studio session you left open in this browser.'
                      : nextStep
                        ? 'Jump straight into your recommended B1 next step without setting up a plan.'
                        : 'Pick up right where you left off with a short targeted B1 round.'}
                  </p>
                  <span className="cl-zone__meta">
                    {openStudio ? (
                      'Open Studio session waiting'
                    ) : nextStep ? (
                      <>
                        Next: <strong lang="de">{nextStep.skill_label ?? nextStep.label}</strong>
                      </>
                    ) : (
                      'B1 warm-up'
                    )}
                  </span>
                  <span className="cl-zone__go">
                    {openStudio ? 'Continue round' : 'Pick up exercise'} <span aria-hidden="true">→</span>
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* Bottom stage: Profile 3-card horizontal fanned deck */}
          <section id="section-profile" className="cl-profile" aria-label="Profile overview">
            <div className="cl-profile__head">
              <h2 className="cl-profile__heading">Profile</h2>
              <p className="cl-profile__sub">Your B1 evidence, saved phrases, and recent sessions in one place.</p>
            </div>

            <div className="cl-deck" role="region" aria-roledescription="carousel" aria-label="Profile cards">
              <button
                type="button"
                className="cl-deck__arrow"
                aria-label="Previous profile card"
                onClick={() => stepDeck(-1)}
              >
                <ArrowGlyph dir="left" />
              </button>

              <div className="cl-deck__viewport">
                {deckCards.map((card, i) => {
                  const pos = posFor(i);
                  return (
                    <article
                      key={card.id}
                      className="cl-deck__card"
                      data-pos={pos}
                      aria-hidden={pos !== 'center'}
                      onClick={() => {
                        if (pos !== 'center') setActiveCard(i);
                      }}
                    >
                      <div className="cl-deck__top">
                        <h3 className="cl-deck__title">{card.title}</h3>
                        <span className="cl-deck__badge">{card.badge}</span>
                      </div>
                      <p className="cl-deck__body">{card.body}</p>
                      {card.items.length > 0 ? (
                        <ul className="cl-deck__list">
                          {card.items.map((item, k) => (
                            <li key={k}>
                              <span className={item.german ? 'cl-deck__de' : undefined} lang={item.german ? 'de' : undefined}>
                                {item.left}
                              </span>
                              {item.right && <span className="cl-deck__badge">{item.right}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        card.pills.length > 0 && (
                          <div className="cl-deck__pills">
                            {card.pills.map((pill) => (
                              <span key={pill.text} className="cl-deck__pill" lang={pill.german ? 'de' : undefined}>
                                {pill.text}
                              </span>
                            ))}
                          </div>
                        )
                      )}
                      <div className="cl-deck__foot">
                        <button
                          type="button"
                          className="cl-deck__action"
                          tabIndex={pos === 'center' ? 0 : -1}
                          onClick={(e) => {
                            e.stopPropagation();
                            card.onAction();
                          }}
                        >
                          {card.cta} <span aria-hidden="true">→</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              <button
                type="button"
                className="cl-deck__arrow"
                aria-label="Next profile card"
                onClick={() => stepDeck(1)}
              >
                <ArrowGlyph dir="right" />
              </button>
            </div>

            <div className="cl-deck__dots" aria-label="Choose profile card">
              {deckCards.map((card, i) => (
                <button
                  key={card.id}
                  type="button"
                  className="cl-deck__dot"
                  aria-label={card.title}
                  aria-current={i === activeCard ? 'true' : undefined}
                  onClick={() => setActiveCard(i)}
                />
              ))}
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
