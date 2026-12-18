import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  within,
  fireEvent,
} from "@testing-library/react";
import sv from "../../../messages/sv.json";
import { LitterNumberConflictDialog } from "@/components/herd/LitterNumberConflictDialog";

// Texts come from sv.json, with interpolation and plural
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const find = (k: string) =>
        k
          .split(".")
          .reduce<any>((o, part) => o?.[part], sv as Record<string, unknown>);
      const text: string =
        (opts?.count !== undefined &&
          find(`${key}_${opts.count === 1 ? "one" : "other"}`)) ||
        find(key) ||
        key;
      return text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(opts?.[name]));
    },
  }),
}));

const base = {
  open: true,
  onClose: () => {},
  onConfirm: () => {},
  isRenumbering: false,
};

describe("LitterNumberConflictDialog", () => {
  afterEach(cleanup);

  it("shows a dash for a litter the renumber gives its first number (#397)", () => {
    render(
      <LitterNumberConflictDialog
        open
        onClose={() => {}}
        onConfirm={() => {}}
        isRenumbering={false}
        conflicts={[
          {
            breeding_id: 1,
            current_litter_number: null,
            suggested_litter_number: 1,
            birth_date: "2030-03-01",
          },
        ]}
      />,
    );
    const cells = within(screen.getAllByRole("row")[1]).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "–",
      "1",
      "2030-03-01",
      "Okända föräldrar",
    ]);
  });

  it("names the parents, with their numbers under (#490)", () => {
    render(
      <LitterNumberConflictDialog
        {...base}
        conflicts={[
          {
            breeding_id: 1,
            current_litter_number: 2,
            suggested_litter_number: 1,
            birth_date: "2030-03-01",
            mother: "G1-2112",
            mother_name: "Vilda",
            father: null,
          },
          {
            breeding_id: 2,
            current_litter_number: 1,
            suggested_litter_number: 2,
            birth_date: "2030-05-01",
            mother: "G1-2005",
            father: "G1-1903",
            father_name: "Tor",
          },
        ]}
      />,
    );
    const parents = (row: number) =>
      within(screen.getAllByRole("row")[row]).getAllByRole("cell")[3]
        .textContent;
    expect(parents(1)).toBe("Vilda × okändG1-2112");
    expect(parents(2)).toBe("G1-2005 × TorG1-2005 × G1-1903");
  });

  it("keeps the register mode's title and buttons", () => {
    render(
      <LitterNumberConflictDialog
        {...base}
        conflicts={[
          {
            breeding_id: 1,
            current_litter_number: 2,
            suggested_litter_number: 1,
            birth_date: "2030-03-01",
          },
        ]}
      />,
    );
    expect(screen.getByText("Numrera om kullarna 2030?")).toBeTruthy();
    expect(
      screen.getByText(
        "Innan ungen kan registreras behöver kullarna numreras i födelseordning. Kull 2 blir 1.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nej, avbryt" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ja, numrera om och registrera" }),
    ).toBeTruthy();
  });

  const gap = [
    {
      breeding_id: 5,
      current_litter_number: 3,
      suggested_litter_number: 2,
      birth_date: "2030-04-01",
      mother: "G1-2811",
      father: "G1-2733",
      open_kits: 2,
      rabbits: [
        {
          number: "G1-3031",
          new_number: "G1-3021",
          digital: true,
          paper: true,
          sold: true,
        },
        {
          number: "G1-3032",
          new_number: "G1-3022",
          digital: false,
          paper: false,
          sold: false,
        },
      ],
    },
    {
      breeding_id: 6,
      current_litter_number: 4,
      suggested_litter_number: 3,
      birth_date: "2030-05-01",
      open_kits: 1,
    },
    {
      breeding_id: 7,
      current_litter_number: 5,
      suggested_litter_number: 4,
      birth_date: "2030-06-01",
    },
  ];

  it("lists the litters in a Swedish list and shows the consequences", () => {
    render(
      <LitterNumberConflictDialog
        {...base}
        mode="delete"
        year={2030}
        herd="G1"
        deletedNumber={2}
        conflicts={gap}
      />,
    );
    expect(screen.getByText("Numrera om kullarna 2030?")).toBeTruthy();
    expect(
      screen.getByText(
        "Kull 2 är borttagen. Kullarna 3, 4 och 5 blir 2, 3 och 4.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getAllByRole("cell")
        .some((cell) => cell.textContent === "G1-2811 × G1-2733"),
    ).toBe(true);
    expect(
      screen.getByText(
        "Kull 3: 2 ungar i kullistan får nya nummer, G1-303… blir G1-302…",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Kull 4: 1 unge i kullistan får nytt nummer, G1-304… blir G1-303…",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Har du redan märkt ungarna väljer du Nej."),
    ).toBeTruthy();
    expect(
      screen.getByText("Registrerade kaniner får nya individnummer:"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "G1-3031 blir G1-3021 (digitalt intyg, pappersintyg, i en annan besättning)",
      ),
    ).toBeTruthy();
    expect(screen.getByText("G1-3032 blir G1-3022")).toBeTruthy();
    // what to do is said once, under the list
    expect(screen.getByText("När kullarna är omnumrerade:")).toBeTruthy();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Digitalt intyg: uppfödaren klickar Uppdatera intyget på kaninens sida.",
      "Pappersintyg: stryk det gamla numret och skriv det nya.",
      "I en annan besättning: den som har kaninen behöver få det nya numret.",
    ]);
    expect(
      screen.getByRole("button", { name: "Nej, behåll numren" }),
    ).toBeTruthy();
  });

  it("uses the singular for one litter and asks for the confirm", () => {
    const onConfirm = vi.fn();
    render(
      <LitterNumberConflictDialog
        {...base}
        onConfirm={onConfirm}
        mode="year"
        year={2030}
        herd="G1"
        conflicts={[gap[2]]}
      />,
    );
    expect(
      screen.getByText("Kullarna numreras i födelseordning. Kull 5 blir 4."),
    ).toBeTruthy();
    expect(screen.queryByText(/ungar i kullistan/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ja, numrera om" }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it("leaves the confirm out and offers a message when the user may not renumber", () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <LitterNumberConflictDialog
        {...base}
        mode="year"
        year={2030}
        herd="G1"
        mayRenumber={false}
        conflicts={gap}
      />,
    );
    expect(
      screen.getByText(
        "Omnumreringen berör registrerade kaniner, så genbanksansvarig gör den.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stäng" })).toBeTruthy();
    const message = screen.getByLabelText("Meddelande till genbanksansvarig");
    expect((message as HTMLTextAreaElement).value).toBe(
      "Hej! Kan du numrera om kullarna 2030 i besättning G1 i födelseordning? Kull 3 blir 2, kull 4 blir 3, kull 5 blir 4. Det berör registrerade kaniner: G1-3031, G1-3032.",
    );
  });

  it("shows the server's why instead when a rabbit of another genebank stops the renumber", () => {
    const why =
      "Omnumreringen ger nya nummer åt kaniner i en genbank där du inte är genbanksansvarig. Kontakta administratören.";
    render(
      <LitterNumberConflictDialog
        {...base}
        mode="year"
        year={2030}
        herd="G1"
        mayRenumber={false}
        renumberInfo={why}
        conflicts={gap}
      />,
    );
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.queryByText(/så genbanksansvarig gör den/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
  });

  it("tells the owner first, asks nothing and says when the copy failed", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <LitterNumberConflictDialog
        {...base}
        mode="delete"
        deletedNumber={2}
        year={2030}
        herd="G1"
        mayRenumber={false}
        conflicts={gap}
      />,
    );
    // no question the owner cannot answer
    expect(screen.getByText("Numrera om kullarna 2030")).toBeTruthy();
    // why there is no confirm, before the table
    const info = screen.getByText(
      "Omnumreringen berör registrerade kaniner, så genbanksansvarig gör den.",
    );
    expect(
      info.compareDocumentPosition(screen.getByRole("table")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Kopiera meddelandet" }),
    );
    expect(
      await screen.findByText(
        "Det gick inte att kopiera. Markera texten och kopiera den själv.",
      ),
    ).toBeTruthy();
  });

  it("mails the shared inbox with the message filled in", () => {
    render(
      <LitterNumberConflictDialog
        {...base}
        mode="year"
        year={2030}
        herd="G1"
        mayRenumber={false}
        conflicts={gap}
      />,
    );
    const mail = screen.getByRole("link", { name: "Mejla genbanksansvarig" });
    const url = new URL(mail.getAttribute("href") ?? "");
    expect(url.protocol + url.pathname).toBe(
      "mailto:stamboken@gotlandskaninen.se",
    );
    expect(url.searchParams.get("subject")).toBe(
      "Numrera om kullarna 2030 i besättning G1",
    );
    expect(url.searchParams.get("body")).toBe(
      "Hej! Kan du numrera om kullarna 2030 i besättning G1 i födelseordning? Kull 3 blir 2, kull 4 blir 3, kull 5 blir 4. Det berör registrerade kaniner: G1-3031, G1-3032.",
    );
    expect(
      screen.getByRole("button", { name: "Kopiera meddelandet" }),
    ).toBeTruthy();
  });

  it("stays as the list of what to do once renumbered", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const onClose = vi.fn();
    render(
      <LitterNumberConflictDialog
        {...base}
        onClose={onClose}
        mode="year"
        year={2030}
        herd="G1"
        done
        conflicts={gap}
      />,
    );
    expect(screen.getByText("Kullarna 2030 är omnumrerade")).toBeTruthy();
    expect(
      screen.getByText("Registrerade kaniner har fått nya individnummer:"),
    ).toBeTruthy();
    expect(screen.getByText("Gör nu så här:")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Kopiera listan" }));
    await screen.findByRole("button", { name: "Listan är kopierad" });
    expect(writeText).toHaveBeenCalledWith(
      [
        "Kullarna 2030 i besättning G1 är omnumrerade.",
        "G1-3031 blir G1-3021 (digitalt intyg, pappersintyg, i en annan besättning)",
        "G1-3032 blir G1-3022",
        "",
        "Gör nu så här:",
        "- Digitalt intyg: uppfödaren klickar Uppdatera intyget på kaninens sida.",
        "- Pappersintyg: stryk det gamla numret och skriv det nya.",
        "- I en annan besättning: den som har kaninen behöver få det nya numret.",
      ].join("\n"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Klar" }));
    expect(onClose).toHaveBeenCalled();
  });
});
