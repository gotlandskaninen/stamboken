import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import MedlemsforumPage from "@/app/(app)/(public)/medlemsforum/page";

vi.mock("@/components/public/PageHeader", () => ({ PageHeader: () => null }));

describe("Medlemsforum (#337)", () => {
  it("promises no account and says how to advertise without one", () => {
    const { container } = render(<MedlemsforumPage />);
    expect(container.textContent).not.toContain("föreningen skapar");
    expect(container.textContent).toContain("utan konto");
    expect(
      screen.getByRole("link", { name: "genbanksansvarig" }),
    ).toHaveProperty("pathname", "/kontakt");
  });
});
