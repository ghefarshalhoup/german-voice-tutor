/** Hash routes: #/ (home), #/chat, #/stimme, #/studio, #/alt (the original screen). */

export type Route = 'home' | 'chat' | 'stimme' | 'studio' | 'alt';

export function routeFromHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  if (path === 'chat' || path === 'stimme' || path === 'studio' || path === 'alt') return path;
  return 'home';
}

export function navigate(route: Route): void {
  window.location.hash = route === 'home' ? '#/' : `#/${route}`;
}
