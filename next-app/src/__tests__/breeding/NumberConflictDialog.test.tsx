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

const show = (c: NumberCheck, inbox = false) =>
  render(
    <NumberConflictDialog
      check={c}
      inbox={inbox}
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

describe("NumberConflictDialog's Pappret rättas (#787)", () => {
  afterEach(cleanup);
  const wrong = {
    ...check("litter", null),
    stamboken_number: "G1-2511",
    choices: ["use_stamboken_number", "paper_is_right"],
  } as NumberCheck;
  const STRIKE =
    "Kaninen registreras som G1-2511. Stryk numret på pappret och skriv det rätta.";

  it("waits for a corrected certificate in the inbox only", () => {
    show(wrong, true);
    expect(
      screen.getByText(
        "Kaninen registreras som G1-2511. Intyget och fotot läggs inte in förrän ett rättat intyg har kommit.",
      ),
    ).toBeTruthy();
    cleanup();
    show(wrong);
    expect(screen.getByText(STRIKE)).toBeTruthy();
  });

  it("does not say that the certificate waits when the number is right", () => {
    show({ ...wrong, paper_number: "G1-2511" }, true);
    expect(screen.queryByText(/förrän ett rättat intyg/)).toBeNull();
  });
});

describe("NumberConflictDialog position held by a kullista row (#454)", () => {
  afterEach(cleanup);

  it("names the kit whose row holds the paper's position", () => {
    show(check("position", { row: 3, label: "Bo" }));
    expect(screen.getByText(/Plats 5 hör till Bo i kullistan/)).toBeTruthy();
    expect(screen.queryByText(/genbank du inte har åtkomst till/)).toBeNull();
  });

  it("names an unnamed kit by its Nr, and says when no kit has the position", () => {
    show(check("position", { row: 4, label: null }));
    expect(
      screen.getByText(/Plats 5 hör till unge 4 i kullistan/),
    ).toBeTruthy();
    cleanup();
    show(check("position", { free: true }));
    expect(screen.getByText(/Plats 5 har ingen unge i kullistan/)).toBeTruthy();
  });
});

describe("NumberConflictDialog a number held for a wrong certificate (#870)", () => {
  afterEach(cleanup);

  it("says whose it is and where a misreading is corrected", () => {
    const held = check("certificate_taken", {
      number: "G9001-2511",
      herd: "G9001",
    });
    show({
      ...held,
      conflicts: [{ ...held.conflicts[0], to_correct: true }],
    });
    expect(
      screen.getByText(
        "Intygsnummer 5 hör till G9001-2511 (G9001), vars intyg ska rättas. Är numret fel läst rättar genbanksansvarig det i inkorgen.",
      ),
    ).toBeTruthy();
  });
});

describe("NumberConflictDialog through the report's personal link", () => {
  afterEach(cleanup);
  const blocked = {
    ...check("birth_year", null),
    actions: [
      {
        text: "Rätta födelsedatumet.",
        self_service: "/stamboken/min-besattning",
      },
    ],
  } as unknown as NumberCheck;

  it.each([false, true])(
    "offers Gå dit only with a login (linked: %s)",
    (linked) => {
      render(
        <NumberConflictDialog
          check={blocked}
          linked={linked}
          onUseStambokenNumber={() => {}}
          onClose={() => {}}
          isSaving={false}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Pappret stämmer" }));
      expect(screen.queryByRole("link", { name: "Gå dit" }) === null).toBe(
        linked,
      );
      expect(screen.queryByText("Kontakta genbanksansvarig.") === null).toBe(
        !linked,
      );
    },
  );
});

describe("NumberConflictDialog's texts through the personal link", () => {
  afterEach(cleanup);
  const TEXT = "Numrera om under Kullar och parningar.";

  it.each([false, true])(
    "send to the dashboard only with a login (%s)",
    (linked) => {
      render(
        <NumberConflictDialog
          check={
            {
              ...check("birth_year", null),
              actions: [{ text: TEXT, manager_message: "Hej" }],
            } as unknown as NumberCheck
          }
          linked={linked}
          onUseStambokenNumber={() => {}}
          onClose={() => {}}
          isSaving={false}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Pappret stämmer" }));
      expect(screen.queryByText(TEXT) === null).toBe(linked);
      expect(screen.getByDisplayValue("Hej")).toBeTruthy();
    },
  );
});
