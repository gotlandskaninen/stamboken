import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { LitterNumberConflictDialog } from "@/components/herd/LitterNumberConflictDialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe("LitterNumberConflictDialog", () => {
  afterEach(cleanup);

  it("shows a dash for a litter the renumber gives its first number (#397)", () => {
    render(
      <LitterNumberConflictDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        isRenumbering={false}
        conflicts={[
          {
            breeding_id: 1,
            current_litter_number: null,
            suggested_litter_number: 1,
            birth_date: "2030-03-01",
          },
        ]}
      />,
    );
    const cells = within(screen.getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "–",
      "?",
      "2030-03-01",
      "1",
    ]);
  });
});
