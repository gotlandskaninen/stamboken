import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@/i18n";

const actions = vi.hoisted(() => ({
  registerBreeding: vi.fn(),
  registerBirth: vi.fn(),
  getIndividualNumber: vi.fn(),
  showSnackbar: vi.fn(),
  tab: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  async (original) => ({ ...(await original<object>()), ...actions }),
);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/user-context", () => ({
  useUser: () => ({ is_owner: ["G9001"] }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: actions.showSnackbar }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/KullarTab", () => ({
  default: (props: Record<string, any>) => {
    actions.tab(props);
    const form = {
      ...props.litterPrefill,
      mother: "G9001-2101",
      father: "G9002-2005",
      birthDate: "2026-02-10",
      breedingDate: "2026-01-10",
      totalBorn: 5,
      aliveAt6w: null,
      birthNotes: "",
      breedingHerd: "G9001",
    };
    return (
      <>
        <button onClick={() => props.onLitterSubmit({ ...form, matingId: 33 })}>
          Spara
        </button>
        {/* + Ny kull without a link: the open mating is picked from the list */}
        <button
          onClick={() => props.onLitterSubmit({ ...form, matingId: undefined })}
        >
          Spara utan länk
        </button>
      </>
    );
  },
}));
for (const tab of ["OversiktTab", "KaninerTab", "SlakttradTab"])
  vi.doMock(`@/app/(app)/stamboken/(dashboard)/min-besattning/${tab}`, () => ({
    default: () => null,
  }));
const { default: MinBesattningContent } = await import(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning-content"
);

const last = () => actions.tab.mock.lastCall![0];
const open = (query: string, breedings: object[] = []) => {
  window.history.replaceState(null, "", `/stamboken/min-besattning?${query}`);
  render(
    <MinBesattningContent
      herd={{ individuals: [], genebank: 1 }}
      breedings={breedings}
      herdNumber="G9001"
      initialTab="breeding"
    />,
  );
};
const link =
  "herd=G9001&tab=breeding&ny_kull=1&mor=11&far=12&fodd=2026-02-10&antal=5&parning=33&tillbaka=%2Fstamboken%2Findivid%2FG9001-2101";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Kullar och parningar opened from a renumber explanation (#484)", () => {
  it("opens + Ny kull prefilled with the parents' numbers from their ids, and removes the link's parameters", async () => {
    actions.getIndividualNumber.mockImplementation(async (id: number) => ({
      success: true,
      data: { id, number: id === 11 ? "G9001-2102" : "G9002-2005", name: null },
    }));
    open(link);
    await waitFor(() => expect(last().litterPrefill).toBeTruthy());
    expect(actions.getIndividualNumber).toHaveBeenCalledWith(11);
    expect(actions.getIndividualNumber).toHaveBeenCalledWith(12);
    expect(last()).toMatchObject({
      showLitterForm: true,
      showMatingForm: false,
      back: "/stamboken/individ/G9001-2101",
      litterPrefill: {
        mother: { number: "G9001-2102", name: null },
        father: { number: "G9002-2005", name: null },
        birthDate: "2026-02-10",
        totalBorn: 5,
        matingId: 33,
      },
    });
    expect(window.location.search).toBe("?herd=G9001&tab=breeding");
  });

  it("asks for the form without a parent that cannot be read, and says so", async () => {
    actions.getIndividualNumber.mockResolvedValue({
      success: false,
      error: "Not Found",
      status: 404,
    });
    open(link);
    await waitFor(() => expect(last().showLitterForm).toBe(true));
    expect(last().litterPrefill).toMatchObject({
      mother: null,
      father: null,
      birthDate: "2026-02-10",
      matingId: null, // not the mating of parents nobody saw
    });
    expect(actions.showSnackbar).toHaveBeenCalledWith(
      "Modern kunde inte hämtas. Fyll i kullen själv.",
      "warning",
    );
  });

  it("opens + Ny kull with the date alone when the mother is unknown", async () => {
    open("herd=G9001&tab=breeding&ny_kull=1&fodd=2026-02-10&antal=3");
    await waitFor(() => expect(last().showLitterForm).toBe(true));
    expect(last().litterPrefill).toMatchObject({
      mother: null,
      father: null,
      birthDate: "2026-02-10",
      totalBorn: 3,
    });
    expect(actions.getIndividualNumber).not.toHaveBeenCalled();
    expect(actions.showSnackbar).not.toHaveBeenCalled();
  });

  it("asks Numrera om for the year", async () => {
    open("herd=G9001&tab=breeding&numrera_om=2026&tillbaka=%2Fstamboken%2Fx");
    await waitFor(() => expect(last().renumberRequest?.year).toBe(2026));
    expect(last().back).toBe("/stamboken/x");
    expect(window.location.search).toBe("?herd=G9001&tab=breeding");
  });

  it("asks Numrera om with a litter without a number when the link names it", async () => {
    open("herd=G9001&tab=breeding&numrera_om=2026&med=12");
    await waitFor(() => expect(last().renumberRequest?.include).toBe(12));
    expect(window.location.search).toBe("?herd=G9001&tab=breeding");
  });

  it("saves the birth on the named mating instead of making a mating", async () => {
    actions.registerBirth.mockResolvedValue({
      success: true,
      data: { litter_number: 2 },
    });
    open("herd=G9001&tab=breeding");
    screen.getByRole("button", { name: "Spara" }).click();
    await waitFor(() => expect(actions.registerBirth).toHaveBeenCalled());
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.registerBirth.mock.calls[0][0]).toBe(33);
    // the parents the form showed: the server refuses a mating whose parents were corrected since
    expect(actions.registerBirth.mock.calls[0][1].parents).toEqual({
      mother: "G9001-2101",
      father: "G9002-2005",
    });
  });

  it("sends the parents the form shows with a birth on a mating picked from the list", async () => {
    actions.registerBirth.mockResolvedValue({
      success: true,
      data: { litter_number: 2 },
    });
    const mating = {
      id: 44,
      mother: "G9001-2101",
      father: "G9002-2005",
      breed_date: "2026-01-10",
      birth_date: null,
    };
    open("herd=G9001&tab=breeding", [mating]);
    screen.getByRole("button", { name: "Spara utan länk" }).click();
    await waitFor(() => expect(actions.registerBirth).toHaveBeenCalled());
    expect(actions.registerBreeding).not.toHaveBeenCalled();
    expect(actions.registerBirth.mock.calls[0][0]).toBe(44);
    // the list may be stale: the server refuses a mating whose parents were corrected since
    expect(actions.registerBirth.mock.calls[0][1].parents).toEqual({
      mother: "G9001-2101",
      father: "G9002-2005",
    });
  });
});
