import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@/i18n";
import { NumberConflictDialog } from "@/components/herd/NumberConflictDialog";
import type { NumberCheck } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

const check = (kind: string, holder: unknown): NumberCheck =>
  ({
    stamboken_number: null,
    paper_number: "G1-2551",
    status: "conflict",
    conflicts: [{ kind, paper: "5", stamboken: null, holder }],
    choices: ["paper_is_right"],
    actions: [],
  }) as unknown as NumberCheck;

const show = (c: NumberCheck) =>
  render(
    <NumberConflictDialog
      check={c}
      onUseStambokenNumber={() => {}}
      onClose={() => {}}
      isSaving={false}
    />,
  );

describe("NumberConflictDialog litter number conflicts", () => {
  afterEach(cleanup);

  it("says no free litter number fits before the next numbered litter (#490)", () => {
    show(check("litter_number_taken", { litter_number: 6 }));
    expect(
      screen.getByText(
        "Inget ledigt kullnummer passar: kullen är född före kull 6, och numren före den är upptagna.",
      ),
    ).toBeTruthy();
  });

  it("explains a paper litter number below 1", () => {
    show(check("litter_number_invalid", null));
    expect(
      screen.getByText(/Kullnumret på intyget måste vara 1 eller högre/),
    ).toBeTruthy();
  });
});

// A new litter may take the paper's higher litter number (#490)
describe("NumberConflictDialog paper litter number", () => {
  afterEach(cleanup);
  const offered = (paper: number, next: number): NumberCheck =>
    ({
      stamboken_number: `G1-24${next}1`,
      paper_number: `G1-24${paper}1`,
      status: "conflict",
      conflicts: [
        {
          kind: "litter_missing",
          paper: String(paper),
          stamboken: String(next),
          holder: null,
        },
      ],
      choices: [
        "use_paper_litter_number",
        "use_stamboken_number",
        "paper_is_right",
      ],
      paper_litter_number: paper,
      actions: [],
    }) as unknown as NumberCheck;

  it("asks whether the litter takes the paper's number, and says yes", () => {
    const onUsePaperLitter = vi.fn();
    render(
      <NumberConflictDialog
        check={offered(3, 1)}
        onUseStambokenNumber={() => {}}
        onUsePaperLitter={onUsePaperLitter}
        onClose={() => {}}
        isSaving={false}
      />,
    );
    expect(
      screen.getByText(
        "Pappret säger kull 3, men Stamboken har inga kullar 1–2 i år. Ge kullen nummer 3?",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Kaninen registreras som G1-2431, som på pappret."),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Ja, ge kullen nummer 3" }),
    );
    expect(onUsePaperLitter).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pappret rättas" })).toBeTruthy();
  });

  it("names the one missing litter, and asks nothing without the choice", () => {
    render(
      <NumberConflictDialog
        check={offered(3, 2)}
        onUseStambokenNumber={() => {}}
        onUsePaperLitter={() => {}}
        onClose={() => {}}
        isSaving={false}
      />,
    );
    expect(
      screen.getByText(
        "Pappret säger kull 3, men Stamboken har ingen kull 2 i år. Ge kullen nummer 3?",
      ),
    ).toBeTruthy();
    cleanup();
    show({
      ...offered(3, 1),
      choices: ["use_stamboken_number", "paper_is_right"],
    });
    expect(
      screen.queryByRole("button", { name: "Ja, ge kullen nummer 3" }),
    ).toBeNull();
  });
});
