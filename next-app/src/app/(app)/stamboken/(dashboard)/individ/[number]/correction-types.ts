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
  place: number;
  todo: string[];
  needs_reason: boolean;
  expected: string;
}

export interface CorrectionAnswer {
  kind: CorrectionKind;
  rabbit?: CorrectionPerson;
  litter?: {
    id: number;
    herd: string;
    litter_number: number;
    birth_date: string;
    year: number;
  };
  places?: CorrectionPlace[];
  suggested?: number | null;
  plan?: CorrectionPlan;
  /** tattoo: the line that will be appended to the notes */
  note?: string;
}

export interface CorrectionProblem {
  status: number;
  title: string;
  detail: string;
  field?: string;
  /** 409 "changed": the fresh answer, with a new plan */
  answer?: CorrectionAnswer;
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
