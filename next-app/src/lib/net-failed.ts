/**
 * `.catch(netFailed)` on a server action awaited in a transition: a call that never arrives would otherwise reach
 * the error boundary, which drops what was typed (#689). Fits both result shapes, `ok` and `success`.
 */
export const netFailed = () => ({
  ok: false as const,
  success: false as const,
  error: "Det gick inte att nå servern. Försök igen.",
  errorTitle: undefined as string | undefined,
});
