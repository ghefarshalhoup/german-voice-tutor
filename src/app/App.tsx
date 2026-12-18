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
import { CloudStage } from './cloud/CloudStage';
import { Home } from './screens/Home';
import { ChatFlow } from './screens/ChatFlow';
import { StimmeFlow } from './screens/StimmeFlow';
import { StudioScreen } from './studio/StudioScreen';
import { Profil } from './screens/Profil';
import { hashParam, routeFromHash, type Route } from './router';
import { AppBar } from './ui';

export function App() {
  const [hash, setHash] = useState(() => window.location.hash);
  const route: Route = routeFromHash(hash);
  // Opened from Profile / Quick challenge: the B1 subskill to practise. A new skill/mode remounts the screen.
  const skill = hashParam(hash, 'skill');
  const quick = hashParam(hash, 'quick') === '1';

  useEffect(() => {
    const onHash = () => {
      setHash(window.location.hash);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (route === 'alt') return <GermanTutorScreen />;

  return (
    <div className="er-app" data-route={route}>
      <CloudStage mode={route === 'home' ? 'scroll' : 'room'}>
        {route !== 'home' && <AppBar route={route} />}
        <div className="er-main">
          {route === 'home' && <Home />}
          {route === 'chat' && <ChatFlow />}
          {route === 'stimme' && <StimmeFlow key={skill ?? 'free'} skill={skill} />}
          {route === 'studio' && <StudioScreen key={`${skill ?? 'home'}-${quick ? 'quick' : 'chat'}`} skill={skill} quick={quick} />}
          {route === 'profil' && <Profil />}
        </div>
      </CloudStage>
    </div>
  );
}
