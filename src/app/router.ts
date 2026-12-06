/** Hash routes: #/ (home), #/studio, #/stimme, #/profil; #/chat and #/alt (the original screen)
 * still work but are no longer on Home. */

export type Route = 'home' | 'chat' | 'stimme' | 'studio' | 'profil' | 'alt';

export function routeFromHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  if (path === 'chat' || path === 'stimme' || path === 'studio' || path === 'profil' || path === 'alt') return path;
  return 'home';
}

export function navigate(route: Route): void {
  window.location.hash = route === 'home' ? '#/' : `#/${route}`;
}
