// Runs as an inline script, the first inline script in the root layout's <head>, so the hash is cleared before the
// app's own code (hydration, LinkGate) runs. It is not guaranteed to run before the framework's async chunks, which
// React hoists above it (a slow stylesheet can let one of them run first); no sink that records the address is known
// there. It acts only on /rapport and the receipt mail's /rapport/andringar (step 5), keeping the path, and also
// listens for hash changes, so a link opened before the app has started is taken out of the address bar and kept in
// memory too (Next's own hydration may rewrite the address).
// It listens for popstate as well: a hash change fires popstate at once but hashchange only later, and a React commit
// in between lets Next write its own address back without the hash, so a token read at hashchange time can be gone.
// An anchor of the page itself (#rapport-kvar, #rabbit-12) is left alone. A link's token has a dot and starts with a
// digit, so all of a whole one and any piece of a broken one is still taken; "prov" is the test mail's.
const ANCHOR = /^#(?!prov$)[A-Za-z][\w-]*$/;
export const CLEAR_HASH_SCRIPT = `(function(){function t(){var h=location.hash,p=location.pathname;if(h&&!${ANCHOR}.test(h)&&(p==="/rapport"||p==="/rapport/andringar")){if(h.length>1)window.__rapportToken=h.slice(1);history.replaceState(null,"",p);}}t();window.addEventListener("popstate",t);window.addEventListener("hashchange",t);})();`;

// The token waiting in memory, or one still in the address bar (the script did not run, or a link was opened inside the
// open page). The address bar is cleared of it either way.
export function takeToken(): string {
  const w = window as unknown as { __rapportToken?: string };
  let token = w.__rapportToken ?? "";
  delete w.__rapportToken;
  if (location.hash && !ANCHOR.test(location.hash)) {
    token = location.hash.slice(1) || token;
    history.replaceState(null, "", location.pathname);
  }
  return token;
}
