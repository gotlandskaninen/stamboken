/**
 * The token from the link's fragment (#…). A browser never sends a fragment to
 * a server, so no access log, server log or referrer can hold it, as a query
 * string would be by nginx before this page could hide it. The address bar and
 * the history lose it at once; it lives on only in this page's memory.
 */
export function takeToken(location: Location, history: History) {
  const token = location.hash.slice(1);
  if (token) history.replaceState(null, "", location.pathname);
  return token || null;
}
