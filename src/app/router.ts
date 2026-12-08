/** Hash routes: #/ (home), #/studio, #/stimme, #/profil; #/chat and #/alt (the original screen)
 * still work but are no longer on Home. Studio and Stimme take ?skill=<subskill id> when they are
 * opened from Profil (the shared next step). */

export type Route = 'home' | 'chat' | 'stimme' | 'studio' | 'profil' | 'alt';

export function routeFromHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  if (path === 'chat' || path === 'stimme' || path === 'studio' || path === 'profil' || path === 'alt') return path;
  return 'home';
}

/** A query parameter of the hash route, e.g. skill in #/studio?skill=dativ_mit_bestimmt. */
export function hashParam(hash: string, name: string): string | null {
  const query = hash.split('?')[1];
  if (!query) return null;
  const value = new URLSearchParams(query).get(name);
  return value && /^[a-z0-9_]{1,80}$/.test(value) ? value : null;
}

export function navigate(route: Route, params?: Record<string, string>): void {
  const base = route === 'home' ? '#/' : `#/${route}`;
  const query = params ? new URLSearchParams(params).toString() : '';
  window.location.hash = query ? `${base}?${query}` : base;
}
