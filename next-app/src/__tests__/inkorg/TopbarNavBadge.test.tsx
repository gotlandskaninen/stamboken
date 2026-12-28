import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TopbarNav } from "@/components/shell/TopbarNav";

vi.mock("next/navigation", () => ({ usePathname: () => "/stamboken/profil" }));

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

describe("TopbarNav intake links", () => {
  it("shows Inkorg with how many cases need them to a queue worker", () => {
    render(<TopbarNav worksInQueue needsYou={5} />);
    const inkorg = screen.getByRole("link", { name: /Inkorg/ });
    expect(inkorg).toHaveAttribute("href", "/stamboken/inkorg");
    expect(inkorg).toHaveTextContent("5");
    expect(screen.queryByRole("link", { name: /Mina inskick/ })).toBeNull();
  });

  it("shows no Inkorg and no count to a non-worker", () => {
    render(<TopbarNav needsYou={3} />);
    expect(screen.queryByRole("link", { name: /Inkorg/ })).toBeNull();
    expect(screen.queryByText("3")).toBeNull();
  });

  it("shows no badge at zero", () => {
    render(<TopbarNav worksInQueue needsYou={0} />);
    expect(screen.getByRole("link", { name: /Inkorg/ })).toHaveTextContent(
      /^Inkorg$/,
    );
  });
});
