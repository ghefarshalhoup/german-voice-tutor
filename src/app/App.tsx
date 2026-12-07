/**
 * einfach reden. A tiny hash router keeps the screens apart:
 *
 *   #/        Home: Studio, Stimme, Profil
 *   #/chat    Chat path (start → conversation); no longer on Home
 *   #/stimme  Voice path (start → call → Rückblick)
 *   #/studio  Studio: Übung on the left, coach on the right (Milestone 3)
 *   #/profil  the learner profile and saved phrases (Milestone 4)
 *   #/alt     the original single-screen tutor, unchanged; no longer on Home
 */

import { useEffect, useState } from 'react';
import { GermanTutorScreen } from '../components/GermanTutorScreen';
import { Home } from './screens/Home';
import { ChatFlow } from './screens/ChatFlow';
import { StimmeFlow } from './screens/StimmeFlow';
import { StudioScreen } from './studio/StudioScreen';
import { Profil } from './screens/Profil';
import { routeFromHash, type Route } from './router';
import { AppBar } from './ui';

export function App() {
  const [route, setRoute] = useState<Route>(() => routeFromHash(window.location.hash));

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (route === 'alt') return <GermanTutorScreen />;

  return (
    <div className="er-app" data-route={route}>
      <AppBar route={route} />
      <div className="er-main">
        {route === 'home' && <Home />}
        {route === 'chat' && <ChatFlow />}
        {route === 'stimme' && <StimmeFlow />}
        {route === 'studio' && <StudioScreen />}
        {route === 'profil' && <Profil />}
      </div>
    </div>
  );
}
