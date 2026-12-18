import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { BreedingList } from "@/components/herd/BreedingList";

const actions = vi.hoisted(() => ({
  checkLitterOrder: vi.fn(),
  renumberLitters: vi.fn(),
  getIndividualNumber: vi.fn(),
  showSnackbar: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: actions.showSnackbar }),
}));
vi.mock("@/components/herd/RegisterRabbitDialog", () => ({
  RegisterRabbitDialog: () => null,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  async (original) => ({ ...(await original<object>()), ...actions }),
);

const litter = {
  id: 5,
  mother: "G1-2101",
  mother_name: "Lisa",
  father: "G1-2005",
  father_name: "Bosse",
  birth_date: "2030-05-01",
  breed_date: "2030-04-01",
  litter_size: 4,
  litter_size6w: 4,
  litter_number: 2,
};
const list = (props: Partial<React.ComponentProps<typeof BreedingList>>) =>
  render(
    <BreedingList
      breedings={[litter]}
      isLoading={false}
      canEdit
      canRenumber
      herdId="G1"
      {...props}
    />,
  );
const check = (rabbits: object[]) => ({
  success: true,
  data: {
    consistent: false,
    year: 2030,
    digest: "d1",
    conflicts: [
      {
        breeding_id: 5,
        current_litter_number: 2,
        suggested_litter_number: 3,
        birth_date: "2030-05-01",
        rabbits,
      },
    ],
  },
});
const moved = [
  {
    number: "G1-3021",
    new_number: "G1-3031",
    digital: true,
    paper: false,
    sold: false,
  },
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Kullar och parningar from a registration that waits for a renumber (#484)", () => {
  it("opens Numrera om for the requested year once", async () => {
    actions.checkLitterOrder.mockResolvedValue(check([]));
    const { rerender } = list({ renumberRequest: { year: 2030, nonce: 1 } });
    expect(await screen.findByText("Numrera om kullarna 2030")).toBeTruthy();
    expect(actions.checkLitterOrder).toHaveBeenCalledWith("G1", 2030);
    rerender(
      <BreedingList
        breedings={[litter]}
        isLoading={false}
        canEdit
        canRenumber
        herdId="G1"
        renumberRequest={{ year: 2030, nonce: 1 }}
      />,
    );
    expect(actions.checkLitterOrder).toHaveBeenCalledTimes(1);
  });

  it("takes a litter without a number along when the link names it (#484 step 5)", async () => {
    actions.checkLitterOrder.mockResolvedValue(check(moved));
    actions.renumberLitters.mockResolvedValue({
      success: true,
      data: { changes: [] },
    });
    list({ renumberRequest: { year: 2030, nonce: 1, include: 12 } });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    await waitFor(() => expect(actions.renumberLitters).toHaveBeenCalled());
    expect(actions.checkLitterOrder).toHaveBeenCalledWith(
      "G1",
      2030,
      false,
      undefined,
      12,
    );
    expect(actions.renumberLitters.mock.calls[0][5]).toBe(12);
  });

  it("offers the way back to the rabbit by its number after the renumber, in the dialog and on the page", async () => {
    actions.checkLitterOrder.mockResolvedValue(check(moved));
    actions.renumberLitters.mockResolvedValue({
      success: true,
      data: { changes: [] },
    });
    // the renumber changed it: G1-3021 is G1-3031 now
    actions.getIndividualNumber.mockResolvedValue({
      success: true,
      data: { id: 9, number: "G1-3031", name: null },
    });
    list({ renumberRequest: { year: 2030, nonce: 1 }, back: "individ:9" });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    const back = await screen.findByRole("link", {
      name: "Tillbaka till G1-3031",
    });
    expect(back.getAttribute("href")).toBe("/stamboken/individ/G1-3031");
    expect(actions.getIndividualNumber).toHaveBeenCalledWith(9);
    fireEvent.click(screen.getByRole("button", { name: "Klar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (
        await screen.findByRole("link", { name: "Tillbaka till G1-3031" })
      ).getAttribute("href"),
    ).toBe("/stamboken/individ/G1-3031");
  });

  it("offers Tillbaka till registreringen after the snackbar case, for a path in Stamboken only", async () => {
    actions.checkLitterOrder.mockResolvedValue(check([]));
    actions.renumberLitters.mockResolvedValue({
      success: true,
      data: { changes: [] },
    });
    list({
      renumberRequest: { year: 2030, nonce: 1 },
      back: "/stamboken/min-besattning?herd=G1&tab=breeding",
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    const back = await screen.findByRole("link", {
      name: "Tillbaka till registreringen",
    });
    expect(back.getAttribute("href")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=breeding",
    );
    expect(actions.showSnackbar).toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/",
    "//evil.example/",
    "/stamboken//evil.example",
    "/stamboken/../..//evil.example",
    "javascript:alert(1)",
  ])("never follows %s", async (value) => {
    actions.checkLitterOrder.mockResolvedValue(check([]));
    actions.renumberLitters.mockResolvedValue({
      success: true,
      data: { changes: [] },
    });
    list({ renumberRequest: { year: 2030, nonce: 1 }, back: value });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    await waitFor(() => expect(actions.renumberLitters).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("link", { name: /Tillbaka till/ })).toBeNull();
  });
});
