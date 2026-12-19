// The answers of POST /v2/individual/<id>/correction (#484), as the dialog reads them.
import type { RenumberExplanation } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

export type CorrectionKind =
  | "place"
  | "follow"
  | "tattoo"
  | "litter"
  | "parents";

export interface CorrectionPerson {
  id: number;
  number: string;
  name: string | null;
}

export interface CorrectionPlace {
  position: number;
  number: string;
  kind: "own" | "sibling" | "row" | "blocked" | "former" | "free";
  choosable: boolean;
  sibling?: CorrectionPerson;
  /** Fel kull: the kullista row at a row place, sent back with the position */
  row?: number;
  /** number and name null: a rabbit the reader may not see held it */
  former?: {
    own: boolean;
    number: string | null;
    name: string | null;
    until: string;
  };
}

export interface CorrectionPlan {
  rabbit: CorrectionPerson & { new_number: string };
  sibling: (CorrectionPerson & { new_number: string }) | null;
  place: CorrectionPlace;
  parents: (number | null)[];
  rows: string[];
  todo: string[];
  needs_reason: boolean;
  expected: string;
}

export interface CorrectionLitter {
  id: number;
  herd: string;
  litter_number: number | null;
  birth_date: string;
  year: number;
  mother?: CorrectionPerson | null;
  father?: CorrectionPerson | null;
}

/** Fel kull: the litter the rabbit moves to (id null: the litter is created, or a mating gets the birth) */
export interface CorrectionTarget {
  id: number | null;
  litter_number: number | null;
  birth_date: string;
  litter_size: number | null;
  kits: number;
  mating_date: string | null;
}

/** Fel kull's and Hela kullen's plan (#484 step 5) */
export interface FamilyPlan {
  rabbit?: CorrectionPerson & { new_number: string };
  place?: CorrectionPlace;
  kits?: (CorrectionPerson & { new_number: string })[];
  litter_number?: number | null;
  warnings?: string[];
  /** Fel kull: the litter's counts after the save, and whether this correction writes them */
  counts?: {
    litter_size: number | null;
    litter_size6w: number | null;
    written: boolean;
  };
  todo: string[];
  needs_reason: boolean;
  expected: string;
}

export interface CorrectionAnswer {
  kind: CorrectionKind;
  rabbit?: CorrectionPerson;
  litter?: CorrectionLitter;
  places?: CorrectionPlace[];
  suggested?: number | null;
  plan?: CorrectionPlan;
  /** tattoo: the line that will be appended to the notes */
  note?: string;
  /** tattoo: what Spara sends, the hash of the line and the notes it is added to (null: the line is there) */
  expected?: string | null;
  /** litter: found, a mating that gets the birth, created, or several to choose from */
  how?: "existing" | "mating" | "new" | "choose" | "whole";
  family?: {
    mother: CorrectionPerson | null;
    father: CorrectionPerson | null;
    birth_date: string;
  };
  target?: CorrectionTarget;
  litters?: (CorrectionLitter & { kits: number })[];
  /** litter: the counts the dialog asks for before the places */
  missing?: ("litter_size" | "litter_size6w")[];
  /** litter: why some places cannot be chosen (a full litter, a row that would renumber the one it leaves) */
  notes?: string[];
}

export interface CorrectionProblem {
  status: number;
  title: string;
  detail: string;
  field?: string;
  /** 409 "changed": the fresh answer, with a new plan */
  answer?: CorrectionAnswer;
  /** 409 "no_litter_number": the litter, for the renumber's explanation */
  litter?: CorrectionLitter;
  /** 409 "near_litter": the date of the mother's litter with the same father */
  use_date?: string;
  /** 409 "renumber_needed": what Numrera om would change (§4 punkt 5) */
  explanation?: Extract<RenumberExplanation, { blocked: true }>;
  /** more than one reason (dates of the litter and its parents): listed, each for itself */
  errors?: string[];
}

export interface CorrectionBody {
  kind: CorrectionKind;
  position?: number;
  /** Fel kull: the row the chosen place showed (CorrectionPlace.row) */
  row?: number;
  ear?: string;
  /** litter and parents: by individual number, null for unknown; left out: as the litter has it */
  mother?: string | null;
  father?: string | null;
  birth_date?: string;
  litter_id?: number;
  litter_size?: number;
  litter_size6w?: number;
  reason?: string;
  confirm: boolean;
  expected?: string;
}

export type CorrectionResult =
  | { success: true; data: CorrectionAnswer }
  | { success: false; problem: CorrectionProblem };
