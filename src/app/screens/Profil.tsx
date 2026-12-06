import { navigate } from '../router';
import { BackLink, Card } from '../ui';

/** #/profil. A placeholder until Milestone 4 step 3 shows the learner profile and saved phrases. */
export function Profil() {
  return (
    <Card className="er-profil" label="Profil">
      <header className="er-card__head">
        <h1 className="er-title">Profil</h1>
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </header>
      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        <p className="er-lead">Hier erscheint bald dein Profil.</p>
        <p className="er-muted">Deine Fähigkeiten, deine Ergebnisse und die Sätze aus deinen Gesprächen.</p>
      </div>
    </Card>
  );
}
