import { describe, expect, it } from "vitest";
import { saleIsProposal } from "./lib";

describe("saleIsProposal", () => {
  const sale = { till: "utanfor", ar: 2026, manad: 3, dag: 1 };
  const no = { ...sale, kopare: { not_recorded: true } };
  const sent = { val: "sald", sald: { ...sale, not_recorded: true } };

  it("keeps the pending proposal when the sent answer Nej comes back", () => {
    expect(saleIsProposal(true, true, no as never, sent as never)).toBe(true);
  });

  it("takes a changed answer as a new one", () => {
    const before = { val: "sald", sald: sale };
    expect(saleIsProposal(true, true, no as never, before as never)).toBe(
      false,
    );
  });
});
