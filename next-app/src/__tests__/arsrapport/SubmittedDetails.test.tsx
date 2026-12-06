import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import { SubmittedDetails } from "@/app/(app)/stamboken/(dashboard)/arsrapport/SubmittedDetails";
import { rabbit, submittedReport, view } from "./fixtures";

afterEach(cleanup);

const report = (
  submitted: NonNullable<ReturnType<typeof submittedReport>["submitted"]>,
) => ({
  ...submittedReport(),
  submitted,
});

const table = (name: RegExp) =>
  screen.getByRole("region", { name }).querySelector("table")!;

describe("SubmittedDetails", () => {
  it("shows nothing before the view has the submitted report", () => {
    const { container } = render(<SubmittedDetails view={view()} />);
    expect(container.innerHTML).toBe("");
  });

  it("lists what the report said, rabbit by rabbit", () => {
    const v = view({
      rabbits: [
        rabbit(1, { name: "Astrid", castrated: false }),
        rabbit(2, { name: "Bruno", sex: "male" }),
        rabbit(3, { name: "Cilla" }),
        rabbit(4, { name: "Doris" }),
        rabbit(5, { name: "Elof" }),
        rabbit(6, { name: "Frida" }),
      ],
      kopta: [
        {
          individual_id: 5,
          number: "G9001-5",
          name: "Elof",
          datum: "2026-05-03",
          fran: "G4321",
        },
      ],
      litters: [
        {
          id: 9,
          litter_number: 1,
          birth_date: "2026-04-12",
          mother: "G9001-1",
          mother_name: "Astrid",
          father: "G9001-2",
          father_name: "Bruno",
          litter_size: 7,
          litter_size6w: 6,
          preliminary: false,
        },
      ],
      sales: [
        {
          individual_id: 6,
          number: "G9001-6",
          to_herd: "G5678",
          date: "2026-02-01",
          day_known: false,
        },
      ],
      forslag: [
        {
          individual_id: 4,
          to_herd: "G5678",
          sale_date: "2026-09-12",
          state: "foreslagen",
        },
      ],
      report: report({
        rabbits: {
          "1": { val: "kvar", vikt: 3.4, hull: "normal" },
          "2": {
            val: "kvar",
            ej_vagd: "Dräktig eller digivande",
            hull: "high",
          },
          "3": {
            val: "dod",
            dod: {
              ar: 2026,
              manad: 3,
              dag: null,
              slaktad: true,
              anteckning: "",
            },
          },
          "4": {
            val: "sald",
            sald: { till: "G5678", ar: 2026, manad: 9, dag: 12, forslag: 7 },
          },
          "5": { val: "kvar", vikt: "3,6" },
        },
        // sold in February by the sale dialog; the register lists it under sales
        salda_direkt: [
          { individual_id: 6, till: "G5678", ar: 2026, manad: 2, dag: null },
        ],
        health: "inga",
        defects: [{ individual_id: 1, beskrivning: "tandfel" }],
        message: "Cilla var gammal.",
      }),
    });
    render(<SubmittedDetails view={v} />);

    const kvar = within(table(/Finns kvar 31 december \(3\)/));
    expect(kvar.getByText("3,4 kg")).toBeTruthy();
    expect(kvar.getByText("Ej vägd")).toBeTruthy();
    expect(kvar.getByText("Dräktig eller digivande")).toBeTruthy();
    expect(kvar.getByText("Fet")).toBeTruthy();
    expect(kvar.getByText("Defekt: tandfel")).toBeTruthy();

    const doda = within(table(/Döda \(1\)/));
    expect(doda.getByText("mars 2026")).toBeTruthy();
    expect(doda.getByText("Slaktad")).toBeTruthy();

    const salda = within(table(/Sålda \(2\)/));
    expect(salda.getByText("12 september 2026")).toBeTruthy();
    expect(salda.getByText("Väntar på genbanksansvarig")).toBeTruthy();
    expect(salda.getByText("februari 2026")).toBeTruthy();
    expect(salda.getByText("Registrerad under året")).toBeTruthy();

    const kullar = within(table(/Kullar under 2026 \(1\)/));
    expect(kullar.getByText("12 april 2026")).toBeTruthy();
    expect(kullar.getByText("Astrid")).toBeTruthy();
    expect(kullar.getByText("Bruno")).toBeTruthy();
    expect(
      within(table(/Köpta under 2026 \(1\)/)).getByText("G4321"),
    ).toBeTruthy();
    expect(screen.getByText("Inga sjukdomsfall eller defekter.")).toBeTruthy();
    expect(screen.getByText("Cilla var gammal.")).toBeTruthy();
  });

  it("names a sale outside the genebank without a buyer", () => {
    render(
      <SubmittedDetails
        view={view({
          report: report({
            rabbits: {
              "1": {
                val: "sald",
                sald: { till: "utanfor", ar: 2026, manad: 5, dag: 2 },
              },
            },
          }),
        })}
      />,
    );
    expect(
      within(table(/Sålda \(1\)/)).getByText("utanför genbanken"),
    ).toBeTruthy();
    expect(screen.queryByText(/Hälsa/)).toBeNull();
  });
});

describe("SubmittedDetails, Codex on #435", () => {
  it("takes a sale's state from its latest proposal and a sold rabbit's number from the sales", () => {
    render(
      <SubmittedDetails
        view={view({
          rabbits: [rabbit(1)],
          sales: [
            {
              individual_id: 8,
              number: "G9001-8",
              to_herd: "G5678",
              date: "2026-03-01",
              day_known: true,
            },
          ],
          forslag: [
            {
              individual_id: 1,
              to_herd: "G5678",
              sale_date: "2026-05-01",
              state: "avvisad",
            },
            {
              individual_id: 1,
              to_herd: "G5679",
              sale_date: "2026-06-01",
              state: "foreslagen",
            },
          ],
          report: report({
            rabbits: {
              "1": {
                val: "sald",
                sald: { till: "G5679", ar: 2026, manad: 6, dag: 1, forslag: 2 },
              },
              "9": {
                val: "dod",
                dod: {
                  ar: 2027,
                  manad: 1,
                  dag: 5,
                  slaktad: false,
                  anteckning: "",
                },
                vikt: 3.2,
                hull: "normal",
              },
            },
            health: "ja",
            defects: [{ individual_id: 8, beskrivning: "tandfel" }],
          }),
        })}
      />,
    );
    expect(
      within(table(/Sålda \(1\)/)).getByText("Väntar på genbanksansvarig"),
    ).toBeTruthy();
    expect(screen.getByText(/Defekt, G9001-8/)).toBeTruthy();
    // weight and hull of a rabbit that lived on 31 December and died after
    expect(
      within(table(/Döda \(1\)/)).getByText("3,2 kg. Hull normal"),
    ).toBeTruthy();
  });

  it("says when a yes on health came without any disease or defect", () => {
    render(
      <SubmittedDetails
        view={view({ report: report({ rabbits: {}, health: "ja" }) })}
      />,
    );
    expect(
      screen.getByText("Sjukdomsfall eller defekter, men inga är ifyllda."),
    ).toBeTruthy();
  });
});

describe("SubmittedDetails, Opus on #435", () => {
  const v = () =>
    view({
      rabbits: [
        // id order is the opposite of number order
        rabbit(1, { number: "G9001-10" }),
        rabbit(2, { number: "G9001-9" }),
        rabbit(3),
      ],
      // bought back from outside the genebank
      kopta: [
        {
          individual_id: 3,
          number: "G9001-3",
          name: null,
          datum: "2026-04-01",
          fran: "GX1",
        },
      ],
      report: report({
        rabbits: {
          "2": { val: "kvar", vikt: 3 },
          "1": { val: "kvar", vikt: 3 },
          "3": {
            val: "sald",
            sald: { till: "G5678", ar: 2027, manad: 1, dag: 8 },
          },
        },
        // undone with Ångra after the report was sent: the register has no sale left
        salda_direkt: [
          { individual_id: 4, till: "G5678", ar: 2026, manad: 3, dag: 2 },
        ],
        message: "Hej",
      }),
    });

  it("lists the rabbits by number, as the form and the extract do", () => {
    render(<SubmittedDetails view={v()} />);
    const rows = within(table(/Finns kvar/)).getAllByRole("row");
    expect(rows[1].textContent).toContain("G9001-9");
    expect(rows[2].textContent).toContain("G9001-10");
  });

  it("names a sale after 31 December, an undone direct sale and a purchase from outside", () => {
    render(<SubmittedDetails view={v()} />);
    const salda = within(table(/Sålda \(2\)/));
    expect(salda.getByText("Efter 31 december")).toBeTruthy();
    expect(salda.getByText("Ångrad efter inskick")).toBeTruthy();
    expect(
      within(table(/Köpta under 2026/)).getByText("utanför genbanken"),
    ).toBeTruthy();
  });

  it("puts the member's message before what the register has now", () => {
    render(<SubmittedDetails view={v()} />);
    const message = screen.getByText("Hej");
    const register = screen.getByText(/I Stamboken för 2026/);
    expect(
      message.compareDocumentPosition(register) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("SubmittedDetails, Codex round 2 on #435", () => {
  const sale = (
    individual_id: number,
    number: string,
    to_herd: string,
    date: string,
  ) => ({
    individual_id,
    number,
    to_herd,
    date,
    day_known: true,
  });

  it("matches a direct sale by herd and month, and sorts it among the reported ones", () => {
    render(
      <SubmittedDetails
        view={view({
          rabbits: [rabbit(1, { number: "G9001-10" })],
          sales: [
            // undone after sending and sold again to another herd
            sale(6, "G9001-6", "G7777", "2026-05-10"),
            sale(7, "G9001-2", "GX1", "2026-03-02"),
          ],
          forslag: [
            {
              individual_id: 1,
              to_herd: "G5678",
              sale_date: "2027-01-08",
              state: "foreslagen",
            },
          ],
          report: report({
            rabbits: {
              "1": {
                val: "sald",
                sald: { till: "G5678", ar: 2027, manad: 1, dag: 8, forslag: 3 },
              },
            },
            salda_direkt: [
              { individual_id: 6, till: "G5678", ar: 2026, manad: 2, dag: 1 },
              { individual_id: 7, till: "utanfor", ar: 2026, manad: 3, dag: 2 },
            ],
          }),
        })}
      />,
    );
    const rows = within(table(/Sålda \(3\)/)).getAllByRole("row");
    expect(
      rows.map((r) => (r as HTMLTableRowElement).cells[0].textContent),
    ).toEqual(["Nummer", "G9001-2", "G9001-6", "G9001-10"]);
    expect(rows[1].textContent).toContain("Registrerad under året");
    expect(rows[2].textContent).toContain("Ångrad efter inskick");
    // a sale in January through the link still says it waits
    expect(rows[3].textContent).toContain("Väntar på genbanksansvarig");
  });
});
