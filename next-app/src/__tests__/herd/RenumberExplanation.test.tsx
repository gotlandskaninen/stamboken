import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";

const actions = vi.hoisted(() => ({
  getRenumberExplanation: vi.fn(),
  askRegistrationHelp: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  () => actions,
);

const litters = [
  {
    breeding_id: 7,
    current_litter_number: 2,
    suggested_litter_number: 3,
    birth_date: "2026-03-01",
    mother: "G1-2101",
    mother_name: "Lisa",
    father: "G1-2005",
    father_name: "Bosse",
    rabbits: [
      {
        number: "G1-2621",
        new_number: "G1-2631",
        digital: true,
        paper: false,
        sold: false,
      },
    ],
    open_kits: 1,
    affected_individuals: 1,
  },
  {
    breeding_id: 8,
    current_litter_number: null,
    suggested_litter_number: 2,
    birth_date: "2026-02-12",
    mother: "G1-2103",
    mother_name: null,
    father: null,
    father_name: null,
    rabbits: [],
    open_kits: 0,
    affected_individuals: 0,
  },
];
const blocked = (over: object = {}) => ({
  success: true,
  data: {
    blocked: true,
    title: "Kullen behöver ett nummer som är taget",
    why: "Kullen är född mellan kull 1 och kull 2.",
    litters,
    summary: "1 registrerad kanin får nytt nummer.",
    taken: [],
    mother: "G1-2102", // the litter's parents as the server read them; the father unknown there
    father: null,
    manager: true,
    may_renumber: true,
    link: {
      herd: "G1",
      year: 2026,
      mother: 11,
      father: 12,
      birth_date: "2026-02-10",
      litter_size: 5,
      mating: 33,
    },
    ...over,
  },
});
const litter = {
  herd: "G1",
  birthDate: "2026-02-10",
  mother: "G1-2102",
  father: "G1-2005",
  litterSize: 5,
};
const show = (
  props: Partial<React.ComponentProps<typeof RenumberExplanation>> = {},
) =>
  render(
    <RenumberExplanation
      litter={litter}
      tillbaka="/stamboken/individ/G1-2631?x=1"
      fallback={<p>Det gamla felet</p>}
      {...props}
    />,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RenumberExplanation", () => {
  it("shows the old text while loading and when nothing blocks", async () => {
    actions.getRenumberExplanation.mockResolvedValue({
      success: true,
      data: { blocked: false },
    });
    show();
    expect(screen.getByText("Det gamla felet")).toBeTruthy();
    await waitFor(() =>
      expect(actions.getRenumberExplanation).toHaveBeenCalledWith(litter),
    );
    expect(screen.getByText("Det gamla felet")).toBeTruthy();
  });

  it("says the admin renumbers, without the link, when a rabbit of another genebank gets a new number", async () => {
    const why =
      "Omnumreringen ger nya nummer åt kaniner i en genbank där du inte är genbanksansvarig. Kontakta administratören.";
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ may_renumber: false, renumber_info: why }),
    );
    show();
    expect(await screen.findByText(why)).toBeTruthy();
    expect(screen.queryByText("Gör så här")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Få hjälp" })).toBeNull();
  });

  it("lists what changes, rabbit by rabbit, and the taken numbers", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ taken: ["G1-2631"] }),
    );
    show();
    await screen.findByText("Kullen behöver ett nummer som är taget");
    expect(screen.getByText("Varför")).toBeTruthy();
    expect(
      screen.getByText("Kull 2, född 2026-03-01, blir kull 3:"),
    ).toBeTruthy();
    // a litter without registered rabbits on one line, no empty list under it
    const empty = screen.getByText(
      "Kullen utan nummer, född 2026-02-12, blir kull 2. Den har inga registrerade kaniner.",
    );
    expect(empty.nextElementSibling).toBeNull();
    expect(screen.getByText("G1-2621 blir G1-2631")).toBeTruthy();
    expect(
      screen.getByText("1 registrerad kanin får nytt nummer."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "G1-2631 finns redan på en annan kanin, så Numrera om stoppar tills det är rättat.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Det gamla felet")).toBeNull();
  });

  it("leaves an unknown mother out of the link", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({
        link: {
          herd: "G1",
          year: 2026,
          mother: null,
          father: null,
          birth_date: "2026-02-10",
          litter_size: null,
          mating: null,
        },
      }),
    );
    show();
    const open = await screen.findByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const url = new URL(open.getAttribute("href")!, "http://x");
    expect(url.searchParams.has("mor")).toBe(false);
    expect(url.searchParams.get("fodd")).toBe("2026-02-10");
  });

  it("sends the manager to Kullar och parningar with the new litter filled in, and the way back encoded", async () => {
    actions.getRenumberExplanation.mockResolvedValue(blocked());
    show();
    const open = await screen.findByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const url = new URL(open.getAttribute("href")!, "http://x");
    expect(url.pathname).toBe("/stamboken/min-besattning");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      herd: "G1",
      tab: "breeding",
      ny_kull: "1",
      mor: "11",
      far: "12",
      fodd: "2026-02-10",
      antal: "5",
      parning: "33",
      tillbaka: "/stamboken/individ/G1-2631?x=1",
    });
    expect(open.getAttribute("href")).toContain(
      "tillbaka=%2Fstamboken%2Findivid%2FG1-2631%3Fx%3D1",
    );
    expect(
      screen.getByText(
        "Öppna Kullar och parningar. Kullen är ifylld under + Ny kull.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Få hjälp" })).toBeNull();
  });

  it("links to Numrera om for the year when a litter exists, and never follows a foreign way back", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ link: { herd: "G1", year: 2026, renumber: true } }),
    );
    show({ tillbaka: "https://evil.example/x" });
    const open = await screen.findByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const url = new URL(open.getAttribute("href")!, "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      herd: "G1",
      tab: "breeding",
      numrera_om: "2026",
    });
    expect(
      screen.getByText(/välj Numrera om för 2026, som visar hela listan/),
    ).toBeTruthy();
  });

  it("lets an owner whose rabbits keep their numbers act too (may_renumber)", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ manager: false, may_renumber: true }),
    );
    show();
    expect(
      await screen.findByRole("link", { name: /Öppna Kullar och parningar/ }),
    ).toBeTruthy();
  });

  it("tells a genebank helper in the inbox to hand the item over", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ manager: false, may_renumber: false }),
    );
    show({ inbox: true });
    await screen.findByText(
      /Det gör genbanksansvarig, eftersom hjälpare inte numrerar om/,
    );
    expect(
      screen.getByText(
        /Lämna posten till genbanksansvarig med Lämna till genbanksansvarig/,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Få hjälp" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Öppna Kullar/ })).toBeNull();
  });

  it("offers Få hjälp to an owner whose registered rabbits get new numbers, and posts the litter", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ manager: false, may_renumber: false }),
    );
    actions.askRegistrationHelp.mockResolvedValue({
      ok: true,
      data: { id: 55 },
    });
    show();
    await screen.findByText(
      "Det gör genbanksansvarig, eftersom registrerade kaniner får nya nummer.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Få hjälp" }));
    const dialog = screen.getByRole("dialog", { name: "Få hjälp" });
    expect(dialog.textContent).toContain(
      "Kullen född 2026-02-10, mor G1-2102, far G1-2005",
    );
    fireEvent.change(within(dialog).getByLabelText("Din fråga"), {
      target: { value: " Kan ni numrera om? " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    expect((await within(dialog).findByRole("status")).textContent).toBe(
      "Tack! Vi har fått din fråga (ärende 55). Genbanksansvarig svarar dig via mejl.",
    );
    expect(actions.askRegistrationHelp).toHaveBeenCalledWith(
      {
        herd: "G1",
        birth_date: "2026-02-10",
        mother: "G1-2102",
        father: "G1-2005",
        text: "Kan ni numrera om?",
      },
      "prod",
    );
  });

  it("sends Få hjälp without a line: the case names the litter", async () => {
    actions.getRenumberExplanation.mockResolvedValue(
      blocked({ manager: false, may_renumber: false }),
    );
    actions.askRegistrationHelp.mockResolvedValue({
      ok: true,
      data: { id: 56 },
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Få hjälp" }));
    const dialog = screen.getByRole("dialog", { name: "Få hjälp" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    await within(dialog).findByRole("status");
    expect(actions.askRegistrationHelp).toHaveBeenCalledWith(
      expect.objectContaining({ text: "" }),
      "prod",
    );
  });
});
