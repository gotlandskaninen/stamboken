// The answers of POST /v2/individual/<id>/correction (#484), as the dialog reads them.
export type CorrectionKind = "place" | "follow" | "tattoo";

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
  former?: { own: boolean; number: string; name: string | null; until: string };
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
}

export interface CorrectionBody {
  kind: CorrectionKind;
  position?: number;
  ear?: string;
  reason?: string;
  confirm: boolean;
  expected?: string;
}

export type CorrectionResult =
  | { success: true; data: CorrectionAnswer }
  | { success: false; problem: CorrectionProblem };
