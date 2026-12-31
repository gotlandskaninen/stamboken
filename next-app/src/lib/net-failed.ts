import { unstable_isUnrecognizedActionError as isFromOldPage } from "next/navigation";

/**
 * `.catch(netFailed)` on a server action awaited in a transition: a call that never arrives would otherwise reach
 * the error boundary, which drops what was typed (#689). A page from before an update says so, as OldPageError does:
 * trying again never works there. Fits both result shapes, `ok` and `success`.
 */
export const netFailed = (error: unknown) => ({
  ok: false as const,
  success: false as const,
  error: isFromOldPage(error)
    ? "Stamboken har uppdaterats, och det senaste du gjorde sparades inte. Ladda om sidan och försök igen."
    : "Det gick inte att nå servern. Försök igen.",
  errorTitle: undefined as string | undefined,
});
