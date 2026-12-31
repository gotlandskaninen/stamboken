import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { LitterNumberUnlockDialog } from "@/components/herd/LitterNumberUnlockDialog";
import {
  changeLitterNumber,
  getLitterNumber,
  getRenumberExplanation,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getLitterNumber: vi.fn(),
  changeLitterNumber: vi.fn(),
  getRenumberExplanation: vi.fn(),
  askRegistrationHelp: vi.fn(),
}));

const info = (over = {}) => ({
  success: true as const,
  data: {
    litter_number: 1,
    low: 1,
    high: null,
    registered: 0,
    renumbered: 0,
    may_change: true,
    ...over,
  },
});

const show = (onChanged = vi.fn()) =>
  render(
    <LitterNumberUnlockDialog
      breedingId={7}
      prefix="G1-24"
      position={2}
      onChanged={onChanged}
      onClose={() => {}}
    />,
  );

// "Lås upp kullnumret" (#490)
describe("LitterNumberUnlockDialog", () => {
  beforeEach(() => vi.mocked(changeLitterNumber).mockReset());
  afterEach(cleanup);

  it("previews the new number and saves it", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(info());
    vi.mocked(changeLitterNumber).mockResolvedValue({
      success: true,
      data: { litter_number: 3 },
    });
    const onChanged = vi.fn();
    show(onChanged);
    const field = await screen.findByLabelText("Kullnummer");
    expect(
      screen.getByText(
        "1 eller högre, så att årets kullar står i födelseordning.",
      ),
    ).toBeTruthy();
    const change = screen.getByRole("button", { name: "Ändra kullnumret" });
    expect(change).toBeDisabled(); // the number it has
    fireEvent.change(field, { target: { value: "3" } });
    expect(screen.getByText("Kaninen får numret G1-2432.")).toBeTruthy();
    fireEvent.click(change);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(changeLitterNumber).toHaveBeenCalledWith(7, 3, "prod", 0);
  });

  it("keeps the number typed and lets go after a save that never reached the server (#689)", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(info());
    // Once: beforeEach hands the mock back to vitest, which calls it again as a teardown
    vi.mocked(changeLitterNumber).mockRejectedValueOnce(new Error("offline"));
    show();
    const field = await screen.findByLabelText("Kullnummer");
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Ändra kullnumret" }));
    expect(await screen.findByText(/nå servern/)).toBeTruthy();
    expect(field).toHaveProperty("value", "3");
    expect(
      screen.getByRole("button", { name: "Ändra kullnumret" }),
    ).not.toBeDisabled();
  });

  it("refuses a number out of birth order and warns about registered rabbits", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({ litter_number: 2, low: 2, high: 4, registered: 2, renumbered: 2 }),
    );
    show();
    const field = await screen.findByLabelText("Kullnummer");
    fireEvent.change(field, { target: { value: "5" } });
    expect(
      screen.getByRole("button", { name: "Ändra kullnumret" }),
    ).toBeDisabled();
    fireEvent.change(field, { target: { value: "4" } });
    expect(
      screen.getByText(
        "2 registrerade kaniner i kullen får nya individnummer. Uppdatera deras intyg.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ändra kullnumret" }),
    ).toBeEnabled();
  });

  it("names the one number that keeps the order", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(info({ low: 1, high: 1 }));
    show();
    expect(
      await screen.findByText(
        "Bara 1, så att årets kullar står i födelseordning.",
      ),
    ).toBeTruthy();
  });

  it("tells an owner that the genebank manager changes it once rabbits are registered", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({ registered: 1, may_change: false }),
    );
    show();
    expect(
      await screen.findByText(
        "Kullen har registrerade kaniner. Då kan bara genbanksansvarig ändra kullnumret.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Kullnummer")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ändra kullnumret" }),
    ).toBeNull();
  });

  it("says the admin changes it when a rabbit of another genebank follows the litter", async () => {
    const why =
      "Omnumreringen ger nya nummer åt kaniner i en genbank där du inte är genbanksansvarig. Kontakta administratören.";
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({ registered: 3, may_change: false, renumber_info: why }),
    );
    show();
    expect(await screen.findByText(why)).toBeTruthy();
    expect(screen.queryByText(/bara genbanksansvarig/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ändra kullnumret" }),
    ).toBeNull();
  });

  it("shows an unnumbered litter with rabbits born between two numbered ones the way through Numrera om", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({
        litter_number: null,
        low: 2,
        high: 1,
        registered: 1,
        herd: "G1",
        birth_date: "2025-04-12",
      }),
    );
    vi.mocked(getRenumberExplanation).mockResolvedValue({
      success: true,
      data: {
        blocked: true,
        title: "Kullen ska ha nummer 2, och kullarna efter den får nya nummer",
        why: "Kullen föddes 2025-04-12.",
        litters: [
          {
            breeding_id: 7,
            current_litter_number: null,
            suggested_litter_number: 2,
            birth_date: "2025-04-12",
            mother: "G1-1911",
            father: "G2-1711",
            rabbits: [
              {
                number: "G1-2581",
                new_number: "G1-2521",
                digital: false,
                paper: true,
                sold: false,
              },
            ],
            open_kits: 0,
            affected_individuals: 1,
          },
        ],
        summary: "Numren ändras på 1 registrerad kanin i 1 kull.",
        taken: [],
        mother: "G1-1911",
        father: "G2-1711",
        manager: true,
        may_renumber: true,
        link: { herd: "G1", year: 2025, renumber: true, include: 7 },
      },
    });
    show();
    expect(
      await screen.findByText(
        "Inget kullnummer passar: kullen är född mellan kull 1 och kull 2, och deras nummer följer varandra. Kullen får ett nummer när årets kullar numreras om med den här kullen med.",
      ),
    ).toBeTruthy();
    expect(await screen.findByText("G1-2581 blir G1-2521")).toBeTruthy();
    expect(getRenumberExplanation).toHaveBeenCalledWith(
      expect.objectContaining({
        herd: "G1",
        birthDate: "2025-04-12",
        breedingId: 7,
      }),
    );
    const open = screen.getByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const href = new URL(open.getAttribute("href") ?? "", "http://x");
    expect(href.searchParams.get("numrera_om")).toBe("2025");
    expect(href.searchParams.get("med")).toBe("7");
    expect(screen.queryByLabelText("Kullnummer")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ändra kullnumret" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Stäng" })).toBeTruthy();
  });

  it("says the litter is born before kull 1 when it is the year's first", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({ litter_number: null, low: 1, high: 0, registered: 1 }),
    );
    show();
    expect(
      await screen.findByText(
        "Inget kullnummer passar: kullen är född före kull 1. Kullen får ett nummer när årets kullar numreras om med den här kullen med.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Ändra kullnumret" }),
    ).toBeNull();
  });

  it("sends a year out of order to Numrera om, with no dead-end button", async () => {
    vi.mocked(getLitterNumber).mockResolvedValue(
      info({ litter_number: 4, low: 3, high: 1, registered: 1 }),
    );
    show();
    expect(
      await screen.findByText(
        "Årets kullar står inte i födelseordning. Numrera om dem under Kullar och parningar först.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Kullnummer")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ändra kullnumret" }),
    ).toBeNull();
  });
});
