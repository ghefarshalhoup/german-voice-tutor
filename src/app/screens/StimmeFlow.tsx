import { navigate } from '../router';
import { BackLink, Card } from '../ui';

export function StimmeFlow() {
  return (
    <Card label="Stimme">
      <div className="er-card__head">
        <h1 className="er-title">Stimme</h1>
        <BackLink onClick={() => navigate('home')} />
      </div>
    </Card>
  );
}
