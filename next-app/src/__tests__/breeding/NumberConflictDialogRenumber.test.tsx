import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@/i18n";
import { NumberConflictDialog } from "@/components/herd/NumberConflictDialog";
import type { NumberCheck } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const actions = vi.hoisted(() => ({
  getRenumberExplanation: vi.fn(),
  askRegistrationHelp: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  () => actions,
);

const check = (kind: string) =>
  ({
    stamboken_number: null,
    paper_number: "G1-2551",
    status: "conflict",
    conflicts: [
      { kind, paper: "5", stamboken: null, holder: { litter_number: 6 } },
    ],
    choices: ["paper_is_right"],
    actions: [],
  }) as unknown as NumberCheck;
const litter = { herd: "G1", birthDate: "2026-02-10", breedingId: 7 };
const old =
  "Inget ledigt kullnummer passar: kullen är född före kull 6, och numren före den är upptagna.";
const show = (kind: string, withLitter = true) =>
  render(
    <NumberConflictDialog
      check={check(kind)}
      litter={withLitter ? litter : undefined}
      onUseStambokenNumber={() => {}}
      onClose={() => {}}
      isSaving={false}
    />,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("NumberConflictDialog renumber explanation (#484)", () => {
  it.each(["litter_order", "litter_number_taken"])(
    "shows the explanation instead of the one-line text for %s",
    async (kind) => {
      actions.getRenumberExplanation.mockResolvedValue({
        success: true,
        data: {
          blocked: true,
          title: "Kullen behöver ett nummer som är taget",
          why: "Därför.",
          litters: [],
          summary: "Inget ändras för registrerade kaniner.",
          taken: [],
          manager: true,
          may_renumber: true,
          link: { herd: "G1", year: 2026, renumber: true },
        },
      });
      show(kind);
      expect(screen.getByText(old)).toBeTruthy(); // while it loads
      await screen.findByText("Kullen behöver ett nummer som är taget");
      expect(actions.getRenumberExplanation).toHaveBeenCalledWith(litter);
      expect(screen.queryByText(old)).toBeNull();
    },
  );

  it("keeps the one-line text without a litter, and for other kinds", () => {
    show("litter_order", false);
    expect(screen.getByText(old)).toBeTruthy();
    cleanup();
    show("number_taken");
    expect(actions.getRenumberExplanation).not.toHaveBeenCalled();
  });
});
