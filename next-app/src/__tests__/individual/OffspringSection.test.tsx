import React from "react";
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import {
  OffspringSection,
  type Offspring,
  type OffspringData,
} from "@/components/individual/OffspringSection";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

const kit = (number: string, extra: Partial<Offspring> = {}): Offspring => ({
  number,
  name: `Namn ${number}`,
  sex: "female",
  birth_date: "2022-04-01",
  litter_id: 1,
  other_parent: { number: "G1-1002", name: "Pelle" },
  status: "active",
  herd: "G1",
  ...extra,
});

const data = (offspring: Offspring[], litters = 0): OffspringData => ({
  individual_id: 7,
  litter_count: litters,
  born_count: 9,
  born_litter_count: litters,
  offspring_count: offspring.length,
  active_count: 1,
  inactive_count: 0,
  dead_count: 1,
  outside_count: 1,
  offspring,
});

describe("OffspringSection", () => {
  it("shows zeros and no button or list without offspring", () => {
    render(<OffspringSection data={data([])} />);
    expect(
      screen.getByText("Kullar: 0 · Avkommor i Stamboken: 0"),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText(/Födda/)).toBeNull();
  });

  it("shows the numbers first and the list, by litter, on request", () => {
    render(
      <OffspringSection
        data={data(
          [
            kit("G1-2201"),
            kit("G1-2203", { status: "död", name: null, sex: null }),
            kit("G1-2301", {
              status: "outside_genebank",
              herd: "GX1",
              litter_id: 2,
              birth_date: null,
              other_parent: null,
            }),
          ],
          2,
        )}
      />,
    );
    expect(
      screen.getByText("Kullar: 2 · Avkommor i Stamboken: 3"),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Visa avkommorna/ }));

    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
    expect(
      screen.getByText("Kull född 2022-04-01 · med Pelle G1-1002"),
    ).toBeTruthy();
    expect(screen.getByText("Kull utan födelsedatum")).toBeTruthy();
    expect(screen.queryByText(/Kullar utan avkommor/)).toBeNull();
    expect(
      screen.getByRole("link", { name: /Namn G1-2201.*Aktiv/ }),
    ).toHaveProperty("href", expect.stringContaining("/individ/G1-2201"));
    expect(screen.getByRole("link", { name: /Namnlös.*Död/ })).toBeTruthy();
    // the missing count as dead (ORDLISTA), so the sum names both
    expect(screen.getByText(/Döda eller försvunna:\s1 ·/)).toBeTruthy();
    expect(
      screen.getByRole("link", {
        name: /besättning GX1.*Utanför genbanken/,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Dölj avkommorna/ }),
    ).toBeTruthy();
  });

  it("accounts for the counted litters that have no heading in the list", () => {
    render(
      <OffspringSection
        data={data([kit("G1-2201"), kit("G1-2301", { litter_id: 2 })], 3)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Visa avkommorna/ }));
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
    expect(screen.getByText("Kullar utan avkommor i listan: 1")).toBeTruthy();
  });

  it("says which litters the born count is for, and never a false zero", () => {
    const born = (born_count: number | null, born_litter_count: number) => {
      render(
        <OffspringSection
          data={{ ...data([kit("G1-2201")], 4), born_count, born_litter_count }}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: /Visa avkommorna/ }));
      const text = screen.getByText(/Aktiva:/).textContent!;
      cleanup();
      return text.replaceAll("\u00a0", " ").split(" · Inaktiva")[0];
    };
    expect(born(9, 4)).toBe("Födda i kullarna: 9 · Aktiva: 1");
    expect(born(9, 3)).toBe("Födda i 3 av 4 kullar: 9 · Aktiva: 1");
    expect(born(null, 0)).toBe("Aktiva: 1");
  });

  it("shows the born count without a button when no kit is in Stamboken yet", () => {
    render(
      <OffspringSection
        data={{ ...data([], 1), born_count: 2, born_litter_count: 1 }}
      />,
    );
    expect(
      screen.getByText("Kullar: 1 · Avkommor i Stamboken: 0"),
    ).toBeTruthy();
    expect(screen.getByText("Födda i kullen: 2")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();

    render(
      <OffspringSection
        data={{ ...data([], 1), born_count: null, born_litter_count: 0 }}
      />,
    );
    expect(screen.queryByText(/Födda/)).toBeNull();
  });

  it("says so when the offspring cannot be read", () => {
    render(<OffspringSection data={null} />);
    expect(screen.getByText("Avkommorna kan inte visas just nu")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
