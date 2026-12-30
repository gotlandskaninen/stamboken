import React from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  BuyerFields,
  EMPTY_BUYER,
  buyerComplete,
  buyerModes,
  buyerPayload,
  type BuyerDraft,
} from "@/components/individual/BuyerFields";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

const filled = (changes: Partial<BuyerDraft>): BuyerDraft => ({
  ...EMPTY_BUYER,
  name: " Anna Köpare ",
  town: "Visby",
  street: "Väg 1",
  postal_code: "62355",
  email: "anna@example.org",
  ...changes,
});

describe("buyerModes", () => {
  it("follows the sale's year (#273)", () => {
    expect(buyerModes(2025)).toEqual(["epost", "utan"]);
    expect(buyerModes(2026)).toEqual(["bevis", "epost", "utan"]);
    expect(buyerModes(2027)).toEqual(["bevis", "epost", "utan"]);
    expect(buyerModes(2028)).toEqual(["bevis", "epost", "utan"]); // the way stays open (#501)
  });

  it("starts the bevis a year later in the yearly report", () => {
    expect(buyerModes(2026, true)).toEqual(["epost", "utan"]);
    expect(buyerModes(2027, true)).toEqual(["bevis", "epost", "utan"]);
    expect(buyerModes(2028, true)).toEqual(["bevis", "epost", "utan"]);
  });
});

describe("buyerPayload", () => {
  it("sends nothing kept for utan", () => {
    expect(buyerPayload(filled({ mode: "utan" }), 2026)).toEqual({
      not_recorded: true,
    });
  });

  it("sends the e-mail for the notice only for epost", () => {
    expect(
      buyerPayload(filled({ mode: "epost", phone: "0700000000" }), 2026),
    ).toEqual({
      name: "Anna Köpare",
      town: "Visby",
      postal_address: "Väg 1, 623 55 Visby",
      email: "anna@example.org",
      notice_only: true,
    });
  });

  it("keeps the old shape for bevis, with e-mail only after a yes", () => {
    const bevis = filled({ mode: "bevis", phone: "0700000000" });
    expect(buyerPayload(bevis, 2027)).toEqual({
      name: "Anna Köpare",
      town: "Visby",
      contact_consent: false,
      membership_optin: false,
      postal_address: "Väg 1, 623 55 Visby",
    });
    expect(
      buyerPayload({ ...bevis, contact_consent: true }, 2027),
    ).toMatchObject({ email: "anna@example.org", phone: "0700000000" });
  });

  it("is bevis without a chosen mode", () => {
    expect(buyerPayload(filled({}), 2028)).toHaveProperty("contact_consent");
  });

  it("sends the reason for a sale without bevis from 2027, never before (#501)", () => {
    const utan = { ...EMPTY_BUYER, mode: "utan" as const };
    expect(
      buyerPayload({ ...utan, no_proof_reason: "aldre_intyg" }, 2028),
    ).toEqual({ not_recorded: true, no_proof_reason: "aldre_intyg" });
    expect(
      buyerPayload(
        { ...filled({ mode: "epost" }), no_proof_reason: "annan" },
        2027,
      ),
    ).toMatchObject({ notice_only: true, no_proof_reason: "annan" });
    expect(buyerPayload({ ...utan, no_proof_reason: "annan" }, 2026)).toEqual({
      not_recorded: true,
    });
  });
});

describe("buyerComplete", () => {
  it("needs address and e-mail for epost", () => {
    const epost = filled({ mode: "epost" });
    expect(buyerComplete(epost, false, 2026)).toBe(true);
    expect(
      buyerComplete({ ...epost, street: " ", postal_code: "" }, false, 2026),
    ).toBe(false);
    expect(buyerComplete({ ...epost, email: "" }, false, 2026)).toBe(false);
  });

  it("needs the reason for a sale without bevis from 2027 (#501)", () => {
    const utan = { ...EMPTY_BUYER, mode: "utan" as const };
    expect(buyerComplete(utan, true, 2027)).toBe(false);
    expect(
      buyerComplete({ ...utan, no_proof_reason: "ville_inte" }, true, 2028),
    ).toBe(true);
    const epost = filled({ mode: "epost" });
    expect(buyerComplete(epost, false, 2028)).toBe(false);
    expect(
      buyerComplete({ ...epost, no_proof_reason: "annan" }, false, 2028),
    ).toBe(true);
  });

  it("is complete for utan, and incomplete before a choice in 2026", () => {
    expect(buyerComplete({ ...EMPTY_BUYER, mode: "utan" }, true, 2026)).toBe(
      true,
    );
    expect(buyerComplete(filled({}), false, 2026)).toBe(false);
  });

  it("asks for the address of a bevis only when required", () => {
    const bevis = filled({ mode: "bevis", street: "", postal_code: "" });
    expect(buyerComplete(bevis, false, 2027)).toBe(true);
    expect(buyerComplete(bevis, true, 2027)).toBe(false);
  });
});

describe("BuyerFields", () => {
  const show = (year: number, variant?: "member", inReport?: boolean) =>
    render(
      <BuyerFields
        value={{ ...EMPTY_BUYER, mode: "bevis" }}
        onChange={() => {}}
        year={year}
        variant={variant}
        inReport={inReport}
      />,
    );
  const CONSENT =
    "Köparen har kryssat ja: föreningen får spara e-post och telefon så länge köparen har kaninen";

  it("asks 'Fick köparen försäljningsbeviset?' in 2026 outside the report", () => {
    show(2026);
    expect(screen.getByText("Fick köparen försäljningsbeviset?")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
  });

  it("asks 'Har köparen e-post?' in 2026 in the report, with no consent boxes", () => {
    show(2026, undefined, true);
    expect(screen.getByText("Har köparen e-post?")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("checkbox", { name: CONSENT })).toBeNull();
  });

  it("asks 'Fick köparen försäljningsbeviset?' in 2027, with the bevis fields after Ja", () => {
    show(2027);
    expect(screen.getByText("Fick köparen försäljningsbeviset?")).toBeTruthy();
    expect(
      screen.getAllByRole("radio").map((r) => r.closest("label")?.textContent),
    ).toEqual([
      "Ja",
      "Nej, men köparen har e-post",
      "Nej, och köparen har ingen e-post: såld utanför genbanken",
    ]);
    expect(screen.getByRole("checkbox", { name: CONSENT })).toBeTruthy();
  });

  it("keeps the choice and the consent boxes in 2028 (#501)", () => {
    show(2028);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: CONSENT })).toBeTruthy();
    expect(screen.getByText(/Ge köparen försäljningsbeviset/)).toBeTruthy();
  });

  it("asks why the bevis is missing from 2027, and offers 'Framgår inte' only when allowed (#501)", () => {
    const reasons = (year: number, allow = false) => {
      cleanup();
      render(
        <BuyerFields
          value={{ ...EMPTY_BUYER, mode: "utan" }}
          onChange={() => {}}
          year={year}
          allowUnknownReason={allow}
        />,
      );
      return screen
        .queryByTestId("sell-no-proof-reason")
        ?.querySelectorAll("option");
    };
    expect(reasons(2026)).toBeUndefined();
    expect([...reasons(2027)!].map((o) => o.textContent)).toEqual([
      "Välj orsak",
      "Sålde på ett äldre intyg",
      "Köparen ville inte lämna uppgifter",
      "Beviset skrevs aldrig",
      "Annan orsak",
    ]);
    expect([...reasons(2028, true)!].pop()?.textContent).toBe(
      "Framgår inte av underlaget",
    );
  });

  it("never offers 'ville inte' to a buyer who gave details, and counts it unanswered (#517)", () => {
    const epost = filled({ mode: "epost", no_proof_reason: "ville_inte" });
    render(<BuyerFields value={epost} onChange={() => {}} year={2028} />);
    const select = screen.getByTestId("sell-no-proof-reason");
    expect(
      [...select.querySelectorAll("option")].map((o) => o.textContent),
    ).not.toContain("Köparen ville inte lämna uppgifter");
    expect((select.querySelector("select") as HTMLSelectElement).value).toBe(
      "",
    );
    expect(buyerComplete(epost, false, 2028)).toBe(false);
    expect(buyerPayload(epost, 2028)).not.toHaveProperty("no_proof_reason");
    cleanup();
    render(
      <BuyerFields
        value={{ ...EMPTY_BUYER, mode: "utan" }}
        onChange={() => {}}
        year={2028}
      />,
    );
    expect(
      [
        ...screen
          .getByTestId("sell-no-proof-reason")
          .querySelectorAll("option"),
      ].map((o) => o.textContent),
    ).toContain("Köparen ville inte lämna uppgifter");
  });

  it("never shows the proof note in the member variant", () => {
    show(2028, "member");
    expect(screen.getByRole("checkbox", { name: CONSENT })).toBeTruthy();
    expect(screen.queryByText(/Ge köparen försäljningsbeviset/)).toBeNull();
  });
});

describe("a buyer who is a member without a herd (#507)", () => {
  const member = { member_id: 7, name: "Anna T.", herd: null };

  it("sends the member id whatever the year, and nothing else", () => {
    for (const year of [2025, 2026, 2028])
      expect(buyerPayload(filled({ mode: "medlem", member }), year)).toEqual({
        member: 7,
      });
  });

  it("is complete only with a member who has no herd in the genebank", () => {
    expect(buyerComplete(filled({ mode: "medlem" }), true, 2026)).toBe(false);
    expect(buyerComplete(filled({ mode: "medlem", member }), true, 2026)).toBe(
      true,
    );
    expect(
      buyerComplete(
        filled({ mode: "medlem", member: { ...member, herd: "G9002" } }),
        true,
        2026,
      ),
    ).toBe(false);
  });

  it("is offered only with a lookup, and the reader searches while others give number and surname", () => {
    const view = (memberLookup?: { genebankId: number; reader: boolean }) => (
      <BuyerFields
        value={{ ...EMPTY_BUYER, mode: "medlem" }}
        onChange={() => {}}
        year={2026}
        memberLookup={memberLookup}
      />
    );
    const { rerender } = render(view());
    expect(
      screen.queryByRole("radio", { name: "Medlem utan besättning" }),
    ).toBeNull();
    rerender(view({ genebankId: 1, reader: true }));
    expect(screen.getByLabelText(/Namn eller medlemsnummer/)).toBeTruthy();
    expect(screen.queryByLabelText("Medlemsnummer")).toBeNull();
    rerender(view({ genebankId: 1, reader: false }));
    expect(screen.getByLabelText("Medlemsnummer")).toBeTruthy();
    expect(screen.getByLabelText("Efternamn")).toBeTruthy();
    expect(screen.queryByLabelText(/Namn eller medlemsnummer/)).toBeNull();
  });
});
