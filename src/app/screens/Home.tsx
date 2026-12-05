import { navigate } from '../router';
import { Button, Card } from '../ui';

/** Figma 20:730: wordmark, the question, a pale Chat button and the terracotta Stimme button. */
export function Home() {
  return (
    <Card className="er-home" label="einfach reden">
      <h1 className="er-wordmark">einfach reden</h1>
      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        <p className="er-lead">was soll es sein?</p>
        <div className="er-home__choices">
          <Button variant="secondary" onClick={() => navigate('chat')}>
            Chat
          </Button>
          <Button onClick={() => navigate('stimme')}>Stimme</Button>
        </div>
      </div>
      <a className="er-link er-muted" href="#/alt" style={{ alignSelf: 'center' }}>
        Alte Ansicht
      </a>
    </Card>
  );
}
