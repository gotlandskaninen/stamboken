// jest-dom matchers on vitest's expect (this project has no global setup —
// see src/__tests__/admin/landing.test.tsx).
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { memberExportUrl } = vi.hoisted(() => ({
  memberExportUrl: vi.fn(() => "#matr"),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/app/(app)/medlem/statistik/exportUrl", () => ({
  memberExportUrl,
  koharenExportUrl: vi.fn(() => "#koharen"),
  addressListUrl: vi.fn(() => "#adresser"),
}));

import { ExportButtons } from "@/app/(app)/medlem/matrikel/ExportButtons";

describe("ExportButtons", () => {
  it("renders the exports as non-submitting buttons and an unnamed checkbox", () => {
    render(<ExportButtons />);
    for (const name of [
      "Exportera MATR",
      "Exportera Koharen",
      "Exportera adresslista",
    ]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "type",
        "button",
      );
    }
    // No name: inside the matrikel filter form it must not join the query.
    expect(
      screen.getByRole("checkbox", { name: "Med Betala nu" }),
    ).not.toHaveAttribute("name");
  });

  it("exports from the tab's environment, not the cookie another tab set", () => {
    document.cookie = "sb_mode=prod";
    render(<ExportButtons />);
    fireEvent.click(
      screen.getAllByRole("button", { name: "Exportera MATR" })[0],
    );
    expect(memberExportUrl).toHaveBeenCalledWith("demo", undefined);
    document.cookie = "sb_mode=; max-age=0";
  });
});
