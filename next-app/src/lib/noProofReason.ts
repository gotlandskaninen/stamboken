/** Why a sale has no försäljningsbevis (#501), from 2027: a fixed choice, no text. Keys as the server's NO_PROOF_REASONS. */
export const NO_PROOF_REASONS = [
  "aldre_intyg",
  "ville_inte",
  "aldrig_skrivet",
  "annan",
  "framgar_inte",
] as const;
export type NoProofReason = (typeof NO_PROOF_REASONS)[number];
/** The year from which the seller says why the bevis is missing (#501). */
export const NO_PROOF_REASON_FROM_YEAR = 2027;
