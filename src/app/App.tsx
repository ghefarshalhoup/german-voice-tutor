/**
 * einfach reden: the Milestone 2 app. A tiny hash router keeps the screens apart:
 *
 *   #/        Home
 *   #/chat    Chat path (start → conversation)
 *   #/stimme  Voice path (start → call → Rückblick)
 *   #/studio  Studio: Übung on the left, coach on the right (Milestone 3)
 *   #/alt     the original single-screen tutor, unchanged
 */

import { useEffect, useState } from 'react';
import { GermanTutorScreen } from '../components/GermanTutorScreen';
import { Home } from './screens/Home';
import { ChatFlow } from './screens/ChatFlow';
import { StimmeFlow } from './screens/StimmeFlow';
import { StudioScreen } from './studio/StudioScreen';
import { routeFromHash, type Route } from './router';

export function App() {
  const [route, setRoute] = useState<Route>(() => routeFromHash(window.location.hash));

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (route === 'alt') return <GermanTutorScreen />;

  return (
    <div className="er-app">
      {route === 'home' && <Home />}
      {route === 'chat' && <ChatFlow />}
      {route === 'stimme' && <StimmeFlow />}
      {route === 'studio' && <StudioScreen />}
    </div>
  );
}
