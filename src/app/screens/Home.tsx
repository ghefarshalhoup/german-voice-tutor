import { navigate } from '../router';
import { Card } from '../ui';

/**
 * Milestone 4 Home: two ways to practise and one place to see what was saved.
 *
 *   einfach reden                         Profil →
 *        [ Studio ]          [ Stimme ]
 *     Mit dem Coach üben   Deutsch sprechen
 *
 * Chat (#/chat) and the original screen (#/alt) still work by address; they are no longer on
 * Home because the Studio holds the conversation now.
 */
export function Home() {
  return (
    <Card className="er-home" label="einfach reden">
      <header className="er-home__head">
        <h1 className="er-wordmark">einfach reden</h1>
        <button type="button" className="er-link" onClick={() => navigate('profil')}>
          Profil <span aria-hidden="true">→</span>
        </button>
      </header>
      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        <p className="er-lead">was soll es sein?</p>
        <div className="er-home__choices">
          <button type="button" className="er-choice" onClick={() => navigate('studio')}>
            <span className="er-choice__title">Studio</span>
            <span className="er-choice__sub">Mit dem Coach üben</span>
          </button>
          <button type="button" className="er-choice er-choice--primary" onClick={() => navigate('stimme')}>
            <span className="er-choice__title">Stimme</span>
            <span className="er-choice__sub">Deutsch sprechen</span>
          </button>
        </div>
      </div>
    </Card>
  );
}
