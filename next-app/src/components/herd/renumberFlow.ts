import { assertNever } from "@/lib/assertNever";

/** One state for the whole renumber flow, so a failed call cannot leave the dialog stuck. */
export type RenumberFlow<D> =
  | { phase: "closed" }
  | { phase: "conflict"; data: D; error?: string }
  | { phase: "renumbering"; data: D }
  // renumbered, and registered rabbits moved: the dialog stays as the list of what to do now (#490)
  | { phase: "done"; data: D };

/** The dialog props that depend on the phase. */
export function renumberView(flow: RenumberFlow<unknown>): {
  isRenumbering: boolean;
  error: string | null;
  done: boolean;
} {
  switch (flow.phase) {
    case "closed":
      return { isRenumbering: false, error: null, done: false };
    case "conflict":
      return { isRenumbering: false, error: flow.error ?? null, done: false };
    case "renumbering":
      return { isRenumbering: true, error: null, done: false };
    case "done":
      return { isRenumbering: false, error: null, done: true };
    default:
      return assertNever(flow);
  }
}
