import "@/i18n";
import "@testing-library/jest-dom/vitest";
import i18n from "i18next";
import { describe, expect, it } from "vitest";
import {
  handoverLabel,
  namesSender,
  queueStatus,
  type InboxItem,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const t = i18n.getFixedT("sv");
const anna = { id: 3, name: "Anna Testsson" };
const base = { state: "ny", assigned_to: null } as Pick<
  InboxItem,
  "state" | "assigned_to"
>;
const label = (changes: Partial<InboxItem>, userId = 3) =>
  queueStatus({ ...base, ...changes }, userId, t);

describe("one name per state (#599)", () => {
  it("names who works an item that is taken, and says du for the reader", () => {
    expect(label({ state: "tagen", assigned_to: anna })).toBe("Pågår (du)");
    expect(label({ state: "tagen", assigned_to: anna }, 9)).toBe(
      "Pågår (Anna Testsson)",
    );
  });

  it("names whom the latest question went to, never an address", () => {
    const waiting = { state: "vantar_uppfodare" } as const;
    expect(
      label({ ...waiting, waiting_on: { to: "innehavaren", herd: "G9002" } }),
    ).toBe("Väntar på svar från G9002");
    expect(
      label({
        ...waiting,
        waiting_on: { to: "avsandaren", herd: null },
        sender: { id: 5, name: "Per Provberg" },
      }),
    ).toBe("Väntar på svar från Per Provberg");
    expect(
      label({ ...waiting, waiting_on: { to: "genbanksansvarig", herd: null } }),
    ).toBe("Väntar på svar från genbanksansvarig");
    expect(label({ ...waiting, waiting_on: null })).toBe("Väntar på svar");
  });

  it("names the seller a sale request waits for, and a link's member as the sender (Codex 2026-12-20)", () => {
    const waiting = { state: "vantar_uppfodare" } as const;
    expect(
      label({ ...waiting, waiting_on: { to: "saljaren", herd: "G9003" } }),
    ).toBe("Väntar på svar från G9003");
    const linked = {
      ...waiting,
      waiting_on: { to: "avsandaren", herd: null },
      sender: null,
      member_name: "Eva Exempel",
    } as const;
    expect(label(linked)).toBe("Väntar på svar från Eva Exempel");
    expect(namesSender({ ...base, ...linked })).toBe(true);
    expect(
      namesSender({
        ...base,
        ...waiting,
        waiting_on: { to: "innehavaren", herd: "G9002" },
      }),
    ).toBe(false);
  });

  it("says Hos the genebank's managers when there are one or two, else genbanksansvarig", () => {
    const hos = {
      state: "hos_genbanksansvarig" as const,
      genebank_name: "gotlandskanin",
    };
    const managers = (genebank_managers: string[]) =>
      label({ ...hos, genebank_managers });
    expect(managers(["Per Provberg"])).toBe("Hos Per Provberg · gotlandskanin");
    expect(managers(["Per Provberg", "Eva Exempel"])).toBe(
      "Hos Per Provberg och Eva Exempel · gotlandskanin",
    );
    expect(managers([])).toBe("Hos genbanksansvarig · gotlandskanin");
    expect(managers(["A Ett", "B Två", "C Tre"])).toBe(
      "Hos genbanksansvarig · gotlandskanin",
    );
    expect(label({ state: "hos_genbanksansvarig" })).toBe(
      "Hos genbanksansvarig",
    );
  });

  it("names the hand-over button the same way", () => {
    const hos = { ...base, genebank_name: "gotlandskanin" };
    expect(
      handoverLabel({ ...hos, genebank_managers: ["Per Provberg"] }, t),
    ).toBe("Lämna till Per Provberg, genbanksansvarig gotlandskanin");
    expect(
      handoverLabel(
        { ...hos, genebank_managers: ["Per Provberg", "Eva Exempel"] },
        t,
      ),
    ).toBe(
      "Lämna till Per Provberg och Eva Exempel, genbanksansvariga gotlandskanin",
    );
    expect(handoverLabel({ ...hos, genebank_managers: [] }, t)).toBe(
      "Lämna till genbanksansvarig gotlandskanin",
    );
    expect(handoverLabel(base, t)).toBe("Lämna till genbanksansvarig");
  });

  it("calls the rest Ny, Väntar på komplettering, Klart, Dubblett and Skräp", () => {
    expect(
      ["ny", "ofullstandig", "klar", "dubblett", "skrap"].map((state) =>
        label({ state: state as InboxItem["state"] }),
      ),
    ).toEqual(["Ny", "Väntar på komplettering", "Klart", "Dubblett", "Skräp"]);
  });
});
