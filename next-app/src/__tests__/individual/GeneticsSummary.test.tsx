import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { GeneticsSummary } from "@/components/individual/GeneticsSummary";
import type { IndividualGeneticsData } from "@/lib/genetics";

const NON_MEMBER =
  "Ingår inte i avelsstammen just nu – jämfört som om den gjorde det";
const base: IndividualGeneticsData = {
  inbreeding: 0.031,
  mean_kinship: 0.0142,
  band: "B",
  band_reason: null,
  in_reference: true,
  alive: true,
  pedigree_completeness: 0.97,
  reference_size: 820,
  definition_version: 2,
  valuable: true,
  preliminary: true,
  stale: false,
};

afterEach(cleanup);

describe("GeneticsSummary", () => {
  it("shows the band label and F", () => {
    render(<GeneticsSummary data={base} />);
    expect(screen.getByText("B · Värdefull för aveln")).toBeTruthy();
    expect(screen.getByText(/F 3,1\s%/)).toBeTruthy();
  });

  it("opens the info panel on tap with MK, completeness and the preliminary rule", () => {
    render(<GeneticsSummary data={base} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.getByText(/\(MK\) 1,4\s%/)).toBeTruthy();
    expect(screen.getByText(/97 % känd stamtavla/)).toBeTruthy();
    expect(screen.getByText(/820 djur/)).toBeTruthy();
    expect(screen.getByText(/preliminär regel/)).toBeTruthy();
  });

  it("keeps the percent sign on the same line and wires the toggle to its panel", () => {
    render(<GeneticsSummary data={base} />);
    expect(screen.getByText(/F 3,1\s%/).textContent).toContain("3,1\u00a0%");
    const btn = screen.getByRole("button", { name: /Om genetiken/ });
    expect(btn.className).toContain("sb-btn ");
    fireEvent.click(btn);
    const id = btn.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    expect(document.getElementById(id!)?.textContent).toMatch(/\(MK\) 1,4/);
  });

  it("explains a non-member, with or without a band", () => {
    render(<GeneticsSummary data={{ ...base, in_reference: false }} />);
    expect(screen.getByText(NON_MEMBER)).toBeTruthy();
    cleanup();
    render(
      <GeneticsSummary
        data={{
          ...base,
          in_reference: false,
          band: null,
          band_reason: "incomplete_pedigree",
        }}
      />,
    );
    expect(screen.getByText(NON_MEMBER)).toBeTruthy();
    expect(
      screen.getByText("Stamtavlan är för ofullständig för ett band"),
    ).toBeTruthy();
  });

  it("does not call an animal sold outside the genebank a non-member", () => {
    render(
      <GeneticsSummary
        data={{
          ...base,
          in_reference: false,
          band: null,
          band_reason: "outside_genebank",
        }}
      />,
    );
    expect(screen.getByText("Såld utanför genbanken")).toBeTruthy();
    expect(screen.queryByText(NON_MEMBER)).toBeNull();
    cleanup();
    render(
      <GeneticsSummary
        data={{
          ...base,
          in_reference: false,
          band: null,
          band_reason: "small_reference",
        }}
      />,
    );
    expect(screen.getByText(NON_MEMBER)).toBeTruthy();
  });

  it.each([
    ["outside_genebank", "Såld utanför genbanken"],
    ["incomplete_pedigree", "Stamtavlan är för ofullständig för ett band"],
    ["small_reference", "För få djur i avelsstammen för band"],
  ] as const)("replaces the band for %s", (reason, text) => {
    render(
      <GeneticsSummary data={{ ...base, band: null, band_reason: reason }} />,
    );
    expect(screen.getByText(text)).toBeTruthy();
  });

  it.each([
    ["A", /värd att avla på/],
    ["B", /värd att avla på/],
    ["C", /mitt i avelsstammen/],
    ["D", /redan liknande gener/],
    ["E", /redan liknande gener/],
  ] as const)("explains band %s and what to do", (band, meaning) => {
    render(<GeneticsSummary data={{ ...base, band }} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    const panel = document.querySelector("[id]")!.textContent!;
    expect(panel).toMatch(meaning);
    expect(panel).toContain("Provparning");
  });

  it("labels band C as the middle of the members, not of the breed", () => {
    render(<GeneticsSummary data={{ ...base, band: "C" }} />);
    expect(screen.getByText("C · Mitt i avelsstammen")).toBeTruthy();
  });

  // The cuts also count members that get no band, so the visible groups differ in size.
  it("does not promise five equal groups", () => {
    render(<GeneticsSummary data={base} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.getByText(/Bandet A–E/)).toBeTruthy();
    expect(screen.queryByText(/lika stora/)).toBeNull();
  });

  // The rule is the server's (advises_breeding): band and reference here still say yes.
  it("gives the breeding advice only when the server does", () => {
    render(<GeneticsSummary data={{ ...base, valuable: false }} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.getByText(/Det här kan du göra: Prova paret/)).toBeTruthy();
    expect(screen.queryByText(/värd att avla på/)).toBeNull();
  });

  it.each([
    ["with a band", {}, "Medelsläktskapet och bandet jämför med dem"],
    [
      "without a band",
      { band: null, band_reason: "incomplete_pedigree" as const },
      "Medelsläktskapet jämför med dem",
    ],
    [
      "without members",
      {
        band: null,
        band_reason: "small_reference" as const,
        mean_kinship: null,
        reference_size: 0,
      },
      null,
    ],
  ])("says only what is shown is compared, %s", (_, over, text) => {
    render(<GeneticsSummary data={{ ...base, ...over }} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    const size = screen.getByText(/Avelsstammen just nu/).textContent!;
    if (text) expect(size).toContain(text);
    else {
      expect(size).not.toContain("jämför");
      expect(document.querySelector("[id]")!.textContent).not.toMatch(
        /medelsläktskap/i,
      );
    }
  });

  it("gives no breeding advice from a band that is being recalculated", () => {
    render(<GeneticsSummary data={{ ...base, stale: true }} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.getByText(/Bandet A–E/)).toBeTruthy();
    expect(screen.queryByText(/För kaninen:/)).toBeNull();
    expect(screen.queryByText(/Det här kan du göra:/)).toBeNull();
    expect(screen.queryByText(/ovanligare gener/)).toBeNull();
  });

  it("gives no breeding advice for a castrated or too old rabbit", () => {
    render(<GeneticsSummary data={base} breedable={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.getByText(/Bandet A–E/)).toBeTruthy();
    expect(screen.queryByText(/föra vidare|värd att avla på/)).toBeNull();
    expect(screen.queryByText(/För ungarna/)).toBeNull();
  });

  it.each([
    ["being recalculated", true, true],
    ["of a castrated or too old rabbit", false, false],
  ])("shows a band %s without judging it", (_, stale, breedable) => {
    render(<GeneticsSummary data={{ ...base, stale }} breedable={breedable} />);
    expect(screen.getByText("Band B").className).toBe("sb-badge");
    expect(screen.queryByText(/Värdefull/)).toBeNull();
  });

  // A small reference hides an incomplete pedigree: its reason comes first.
  it.each(["incomplete_pedigree", "small_reference"] as const)(
    "does not call a low MK rare genes without a band (%s)",
    (band_reason) => {
      render(<GeneticsSummary data={{ ...base, band: null, band_reason }} />);
      fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
      expect(screen.getByText(/Hur inavlad kaninen är/)).toBeTruthy();
      expect(screen.getByText(/Hur nära släkt kaninen/)).toBeTruthy();
      expect(screen.queryByText(/ovanligare gener/)).toBeNull();
      expect(screen.getByText(/vara högre än talen visar/)).toBeTruthy();
      expect(screen.queryByText(/Bandet A–E/)).toBeNull();
    },
  );

  it("shows only F for a dead animal", () => {
    render(
      <GeneticsSummary
        data={{
          ...base,
          alive: false,
          band: null,
          mean_kinship: null,
          band_reason: "dead",
          in_reference: false,
        }}
      />,
    );
    expect(screen.queryByText(/Värdefull/)).toBeNull();
    expect(screen.queryByText(NON_MEMBER)).toBeNull();
    expect(screen.getByText(/F 3,1\s%/)).toBeTruthy();
  });

  it("marks a stale result", () => {
    render(<GeneticsSummary data={{ ...base, stale: true }} />);
    expect(screen.getByText("Uppdateras…")).toBeTruthy();
  });
});
