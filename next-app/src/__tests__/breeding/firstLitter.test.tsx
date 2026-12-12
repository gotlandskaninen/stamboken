import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { LitterRegistrationForm } from "@/components/herd/LitterRegistrationForm";
import { BreedingList } from "@/components/herd/BreedingList";
import { SnackbarProvider } from "@/components/SnackbarProvider";

// "Är det årets första kull?" (#513) in + Ny kull and Registrera födsel; Lägg till kanin: RegisterRabbitDialog.test
const { askFirstLitter } = vi.hoisted(() => ({ askFirstLitter: vi.fn() }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  async (original) => ({
    ...(await original<object>()),
    askFirstLitter,
    checkLitterOrder: vi.fn(async () => ({
      success: true,
      data: { consistent: true, conflicts: [], digest: "d0" },
    })),
  }),
);
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/redux/api/apiSlice", async () => ({
  ...(await vi.importActual<object>("@/redux/api/apiSlice")),
  useFetchIndividualsQuery: () => ({ data: { items: [] }, isFetching: false }),
}));

const asks = (ask: boolean, high: number | null = null) =>
  askFirstLitter.mockResolvedValue({ success: true, data: { ask, high } });
const QUESTION = { name: /^Är det årets första kull\?/ };
const radio = (name: string) => screen.findByRole("radio", { name });
const disabled = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name }).disabled;
const number = () =>
  screen.getByRole("textbox", { name: /^Vilken kull i ordningen är det\?/ });

/** + Ny kull, its parents, date and count from the saved draft. */
function newLitter(onSubmit = vi.fn().mockResolvedValue(true)) {
  localStorage.setItem(
    "herdbook-litter-form-prod-G1",
    JSON.stringify({
      motherNumber: "G1-1911",
      motherName: "Saga",
      fatherNumber: "G1-1711",
      fatherName: "Storm",
      birthDate: "2025-08-10T10:00:00.000Z",
      totalBorn: "5",
    }),
  );
  render(
    <LitterRegistrationForm
      herdId="G1"
      genebankId={1}
      onSubmit={onSubmit}
      onCancel={() => {}}
    />,
  );
  return onSubmit;
}

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn(); // not in jsdom
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("+ Ny kull", () => {
  it("waits for the answer, and sends the number of a later litter", async () => {
    asks(true);
    const onSubmit = newLitter();
    expect(disabled("Registrera kull")).toBe(true); // not known yet whether to ask
    await screen.findByRole("radiogroup", QUESTION);
    expect(askFirstLitter).toHaveBeenCalledWith("G1", "2025-08-10", {
      mother: "G1-1911",
      father: "G1-1711",
    });
    expect(
      screen.getByText(/alla kullar som är födda i besättningen 2025/),
    ).toBeDefined();
    expect(disabled("Registrera kull")).toBe(true);

    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    expect(disabled("Registrera kull")).toBe(true);
    for (const wrong of ["1", "0", "tre", "99999"]) {
      fireEvent.change(number(), { target: { value: wrong } });
      expect(disabled("Registrera kull")).toBe(true);
    }
    fireEvent.change(number(), { target: { value: "2" } });
    expect(
      screen.getByText("Kull 2 lämnar plats för en tidigare kull."),
    ).toBeDefined();
    fireEvent.change(number(), { target: { value: "3" } });
    expect(
      screen.getByText("Kull 3 lämnar plats för 2 tidigare kullar."),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].litterNumber).toBe(3);
  });

  it("sends 1 for the year's first litter", async () => {
    asks(true);
    const onSubmit = newLitter();
    fireEvent.click(await radio("Ja, det är kull 1"));
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].litterNumber).toBe(1);
  });

  it("says kull 2 without a field when only 2 is left", async () => {
    asks(true, 2);
    const onSubmit = newLitter();
    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    expect(screen.getByText("Då blir den kull 2.")).toBeDefined();
    expect(
      screen.queryByRole("textbox", {
        name: /^Vilken kull i ordningen är det\?/,
      }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].litterNumber).toBe(2);
  });

  it("keeps the number within what fits before a later litter", async () => {
    asks(true, 4);
    newLitter();
    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    fireEvent.change(number(), { target: { value: "5" } });
    expect(screen.getByText("Skriv ett nummer från 2 till 4.")).toBeDefined();
    expect(disabled("Registrera kull")).toBe(true);
    fireEvent.change(number(), { target: { value: "4" } });
    expect(disabled("Registrera kull")).toBe(false);
  });

  it("asks nothing when the server says so", async () => {
    asks(false);
    const onSubmit = newLitter();
    await waitFor(() => expect(disabled("Registrera kull")).toBe(false));
    expect(screen.queryByRole("radiogroup", QUESTION)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].litterNumber).toBeUndefined();
  });

  it("says when the year's litters could not be read, and tries again", async () => {
    askFirstLitter.mockResolvedValueOnce({ success: false, error: "x" });
    asks(true);
    newLitter();
    await screen.findByText("Årets kullar kunde inte hämtas.");
    expect(disabled("Registrera kull")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    await screen.findByRole("radiogroup", QUESTION);
  });

  it("asks the server again after a refused save", async () => {
    asks(true);
    newLitter(vi.fn().mockResolvedValue(false));
    fireEvent.click(await radio("Ja, det är kull 1"));
    asks(false); // someone else registered the year's first litter
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(askFirstLitter).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup", QUESTION)).toBeNull(),
    );
  });

  it("keeps the answer after a refused save, not when fewer numbers are left", async () => {
    asks(true);
    const onSubmit = newLitter(vi.fn().mockResolvedValue(false));
    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    fireEvent.change(number(), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(askFirstLitter).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(disabled("Registrera kull")).toBe(false));
    expect(number()).toHaveProperty("value", "3");

    asks(true, 2); // a later litter got kull 3 meanwhile: "Nej" would now say kull 2
    fireEvent.click(screen.getByRole("button", { name: "Registrera kull" }));
    await waitFor(() => expect(askFirstLitter).toHaveBeenCalledTimes(3));
    await screen.findByRole("radiogroup", QUESTION);
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(disabled("Registrera kull")).toBe(true);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("asks anew for another birth date, and not while the year is typed", async () => {
    asks(true);
    newLitter();
    fireEvent.click(await radio("Ja, det är kull 1"));
    const born = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(born, { target: { value: "0202-08-10" } });
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup", QUESTION)).toBeNull(),
    );
    expect(askFirstLitter).toHaveBeenCalledTimes(1);
    fireEvent.change(born, { target: { value: "2025-03-10" } });
    await screen.findByRole("radiogroup", QUESTION);
    expect(askFirstLitter).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(disabled("Registrera kull")).toBe(true);
  });
});

describe("Registrera födsel", () => {
  it("asks about the mating, and sends the number with the birth", async () => {
    asks(true);
    const onRegisterBirth = vi.fn().mockResolvedValue(true);
    render(
      <SnackbarProvider>
        <BreedingList
          breedings={[
            { id: 7, mother: "G1-1911", father: "G1-1711", birth_date: null },
          ]}
          isLoading={false}
          herdId="G1"
          canEdit
          onRegisterBirth={onRegisterBirth}
        />
      </SnackbarProvider>,
    );
    expect(askFirstLitter).not.toHaveBeenCalled(); // no form open
    if (!screen.queryByRole("button", { name: "Registrera födsel" }))
      fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "Registrera födsel" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "4" },
    });
    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    expect(askFirstLitter.mock.calls[0][2]).toEqual({ breeding_id: 7 });
    expect(disabled("Spara")).toBe(true);
    fireEvent.change(number(), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(onRegisterBirth).toHaveBeenCalledTimes(1));
    expect(onRegisterBirth.mock.calls[0][0]).toMatchObject({
      breedingId: 7,
      litter_number: 3,
    });
  });

  it("does not answer for the next litter", async () => {
    asks(true);
    const onRegisterBirth = vi.fn().mockResolvedValue(true);
    const mating = (id: number) => ({
      id,
      mother: "G1-1911",
      father: "G1-1711",
      birth_date: null,
    });
    const list = (ids: number[], openId: number) => (
      <SnackbarProvider>
        <BreedingList
          breedings={ids.map(mating)}
          isLoading={false}
          herdId="G1"
          canEdit
          openId={openId}
          onRegisterBirth={onRegisterBirth}
        />
      </SnackbarProvider>
    );
    const { rerender } = render(list([7, 8], 7));
    const open = () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Registrera födsel" }),
      );
      fireEvent.change(
        screen.getByRole("spinbutton", { name: /Antal födda/ }),
        { target: { value: "4" } },
      );
    };
    open();
    fireEvent.click(await radio("Nej, det finns tidigare kullar"));
    fireEvent.change(number(), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(onRegisterBirth).toHaveBeenCalledTimes(1));

    asks(true, 2); // kull 3 is registered: an earlier litter is 1 or 2
    rerender(list([8], 8));
    open();
    await screen.findByRole("radiogroup", QUESTION);
    expect(askFirstLitter).toHaveBeenLastCalledWith("G1", expect.any(String), {
      breeding_id: 8,
    });
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(disabled("Spara")).toBe(true);
  });
});
