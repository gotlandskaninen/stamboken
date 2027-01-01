/** The kits too many in the kullista, as the API tells them (roster_deaths.settle, #931). */
export type MarkDeadOffer = {
  litter: number;
  count: number;
  alive: number;
  /** The kits to choose from; null when they cannot be told apart. */
  rows: { id: number; name: string; text: string }[] | null;
  /** What the save does, or what to choose. */
  text: string;
};

/** What a save sends of it, so that the API marks them. */
export type MarkDeadBody = {
  litter: number;
  count: number;
  alive: number;
  rows?: number[];
};

/** The offer in a refused save, or null. */
export const markDeadOf = (problem?: {
  extensions?: Record<string, unknown>;
}) => (problem?.extensions?.mark_dead as MarkDeadOffer | undefined) ?? null;
