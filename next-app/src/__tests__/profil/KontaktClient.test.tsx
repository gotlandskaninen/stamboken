import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { stambokenTheme } from "@/theme/stamboken";

const { showSnackbar, addNotification } = vi.hoisted(() => ({
  showSnackbar: vi.fn(),
  addNotification: vi.fn(),
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/actions", () => ({
  updateContact: vi.fn(),
  verifyEmailCode: vi.fn(),
  cancelEmailCode: vi.fn(),
}));

import {
  cancelEmailCode,
  updateContact,
  verifyEmailCode,
} from "@/app/(app)/stamboken/(dashboard)/profil/actions";
import { KontaktClient } from "@/app/(app)/stamboken/(dashboard)/profil/KontaktClient";

const initial = {
  phone: "070-1234567",
  email: "anna@example.com",
  address: "Storgatan 1",
  postal_code: "623 55",
  city: "Visby",
};
const form = (addressReadOnly: boolean, contact = initial) => (
  <ThemeProvider theme={stambokenTheme}>
    <KontaktClient
      personId={5}
      addressReadOnly={addressReadOnly}
      initial={contact}
    />
  </ThemeProvider>
);
const renderIt = (addressReadOnly = false, contact = initial) =>
  render(form(addressReadOnly, contact));
const field = (label: string) =>
  screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
// The server's answer: the row as saved, a new address not on it yet.
const saved = (contact: Partial<typeof initial> = {}, codeSent = false) => ({
  ok: true as const,
  contact: { ...initial, ...contact },
  codeSent,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("KontaktClient", () => {
  it("renders the five fields from initial values", () => {
    renderIt();
    expect(
      (screen.getByLabelText("Gatuadress") as HTMLInputElement).value,
    ).toBe("Storgatan 1");
    expect(
      (screen.getByLabelText("Postnummer") as HTMLInputElement).value,
    ).toBe("623 55");
    expect((screen.getByLabelText("Postort") as HTMLInputElement).value).toBe(
      "Visby",
    );
    expect(screen.queryByText(/Postadressen gäller hela hushållet/)).toBeNull();
    expect(
      screen.getByText(
        /Vad som trycks i Koharen styr du under Publicering i Koharen/,
      ),
    ).toBeDefined();
  });

  it("formats a compact postnummer on blur and refuses to save an invalid one", () => {
    renderIt();
    const input = screen.getByLabelText("Postnummer") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "62145" } });
    fireEvent.blur(input);
    expect(input.value).toBe("621 45");
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.blur(input);
    expect(
      (screen.getByRole("button", { name: "Spara" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText("Postnummer ska vara fem siffror")).toBeDefined();
  });

  it("sends only the changed field, with the person shown, and confirms with a snackbar", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({ phone: "070-1" }));
    renderIt();
    type("Telefon", "070-1");
    save();
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Kontaktuppgifter sparade",
        "success",
      ),
    );
    expect(updateContact).toHaveBeenCalledWith(
      { person_id: 5, phone: "070-1" },
      "prod",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sends the address whole, with the one it was changed from", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({ city: "Lärbro" }));
    renderIt();
    type("Postort", "Lärbro");
    save();
    await waitFor(() => expect(updateContact).toHaveBeenCalled());
    const shown_address = {
      address: "Storgatan 1",
      postal_code: "623 55",
      city: "Visby",
    };
    expect(updateContact).toHaveBeenCalledWith(
      { person_id: 5, ...shown_address, city: "Lärbro", shown_address },
      "prod",
    );
  });

  it("an old tab saves its own field and shows what others have changed since", async () => {
    vi.mocked(updateContact).mockResolvedValue(
      saved({ phone: "070-7654321", address: "Nygatan 2" }),
    );
    renderIt();
    type("Telefon", "070-7654321 ");
    save();
    await waitFor(() => expect(field("Gatuadress").value).toBe("Nygatan 2"));
    expect(field("Telefon").value).toBe("070-7654321");
    expect(updateContact).toHaveBeenCalledWith(
      { person_id: 5, phone: "070-7654321 " },
      "prod",
    );
    // The answer is the new base: nothing is left to send, and nothing is said to be saved.
    await screen.findByRole("button", { name: "Spara" });
    save();
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenLastCalledWith(
        "Inga ändringar att spara.",
        "info",
      ),
    );
    expect(updateContact).toHaveBeenCalledTimes(1);
  });

  it("keeps a phone typed while the save runs, and sends it with the next", async () => {
    let answer: (value: ReturnType<typeof saved>) => void = () => {};
    vi.mocked(updateContact).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderIt();
    type("Postort", "Lärbro");
    save();
    await waitFor(() => expect(updateContact).toHaveBeenCalled());
    type("Telefon", "070-1");
    answer(saved({ city: "Lärbro" }));
    await screen.findByRole("button", { name: "Spara" });
    expect(field("Telefon").value).toBe("070-1");
    vi.mocked(updateContact).mockResolvedValue(saved({ phone: "070-1" }));
    save();
    await waitFor(() =>
      expect(updateContact).toHaveBeenLastCalledWith(
        { person_id: 5, phone: "070-1" },
        "prod",
      ),
    );
  });

  it("locks the address while a save runs: the answer may carry another one, and the two must not mix", async () => {
    let answer: (value: ReturnType<typeof saved>) => void = () => {};
    vi.mocked(updateContact).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderIt();
    type("Telefon", "070-1");
    save();
    await waitFor(() => expect(updateContact).toHaveBeenCalled());
    const labels = ["Gatuadress", "Postnummer", "Postort"];
    expect(labels.map((l) => field(l).disabled)).toEqual([true, true, true]);
    const moved = {
      address: "Nygatan 2",
      postal_code: "111 22",
      city: "Stockholm",
    };
    answer(saved({ phone: "070-1", ...moved }));
    await screen.findByRole("button", { name: "Spara" });
    expect(labels.map((l) => field(l).value)).toEqual(Object.values(moved));
    expect(labels.map((l) => field(l).disabled)).toEqual([false, false, false]);
  });

  it("keeps the typed values after a refusal, so the next save sends them again", async () => {
    vi.mocked(updateContact).mockResolvedValue({ ok: false, error: "Nej." });
    renderIt();
    type("Telefon", "070-1");
    save();
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith("Nej.", "error"),
    );
    expect(field("Telefon").value).toBe("070-1");
    await screen.findByRole("button", { name: "Spara" });
    save();
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(2));
    expect(updateContact).toHaveBeenLastCalledWith(
      { person_id: 5, phone: "070-1" },
      "prod",
    );
  });

  it("sends the old number again after a save whose answer was lost: the new one may be stored", async () => {
    vi.mocked(updateContact).mockResolvedValueOnce({
      ok: false,
      error: "Kunde inte spara.",
    });
    renderIt();
    type("Telefon", "070-1");
    save();
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Spara" });
    type("Telefon", initial.phone);
    vi.mocked(updateContact).mockResolvedValue(saved());
    save();
    await waitFor(() =>
      expect(updateContact).toHaveBeenLastCalledWith(
        { person_id: 5, phone: initial.phone },
        "prod",
      ),
    );
    // Answered: the next save has nothing to send.
    await screen.findByRole("button", { name: "Spara" });
    save();
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenLastCalledWith(
        "Inga ändringar att spara.",
        "info",
      ),
    );
    expect(updateContact).toHaveBeenCalledTimes(2);
  });

  it("keeps the typed number when the connection is lost, says so, and sends the field again", async () => {
    vi.mocked(updateContact).mockRejectedValueOnce(
      new Error("Failed to fetch"),
    );
    renderIt();
    type("Telefon", "070-1");
    save();
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Kunde inte nå servern. Försök igen.",
        "error",
      ),
    );
    await screen.findByRole("button", { name: "Spara" });
    expect(screen.getByLabelText<HTMLInputElement>("Telefon").value).toBe(
      "070-1",
    );
    type("Telefon", initial.phone);
    vi.mocked(updateContact).mockResolvedValue(saved());
    save();
    await waitFor(() =>
      expect(updateContact).toHaveBeenLastCalledWith(
        { person_id: 5, phone: initial.phone },
        "prod",
      ),
    );
  });

  it("does not send the old number after a refusal that saved nothing: someone may have corrected it since", async () => {
    vi.mocked(updateContact).mockResolvedValueOnce({
      ok: false,
      error: "Ogiltig e-postadress.",
      nothingSaved: true,
    });
    renderIt();
    type("Telefon", "070-1");
    type("E-post", "ny@example");
    save();
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Spara" });
    type("Telefon", initial.phone);
    type("E-post", "ny@example.org");
    vi.mocked(updateContact).mockResolvedValue(saved({}, true));
    save();
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(2));
    expect(updateContact).toHaveBeenLastCalledWith(
      { person_id: 5, email: "ny@example.org" },
      "prod",
    );
  });

  it("never sends an emptied e-mail: says so, saves the other fields and shows the address again", async () => {
    const kept =
      "E-postadressen går att byta men inte att ta bort. Den gamla står kvar.";
    // The API refuses a blank email, and with it the whole save.
    vi.mocked(updateContact).mockResolvedValue(saved({ phone: "070-1" }));
    renderIt();
    type("E-post", " ");
    type("Telefon", "070-1");
    save();
    await waitFor(() => expect(field("E-post").value).toBe(initial.email));
    expect(updateContact).toHaveBeenCalledWith(
      { person_id: 5, phone: "070-1" },
      "prod",
    );
    expect(showSnackbar).toHaveBeenLastCalledWith(`Sparat. ${kept}`, "warning");
    await screen.findByRole("button", { name: "Spara" });
    type("E-post", "");
    save();
    await waitFor(() => expect(field("E-post").value).toBe(initial.email));
    expect(showSnackbar).toHaveBeenLastCalledWith(kept, "warning");
    expect(updateContact).toHaveBeenCalledTimes(1);
  });

  it("asks for the code a new address got, and says to sign in again once it is changed", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({}, true));
    vi.mocked(verifyEmailCode).mockResolvedValue({ ok: true });
    renderIt();
    expect(screen.queryByLabelText("Kod")).toBeNull();
    fireEvent.change(screen.getByLabelText("E-post"), {
      target: { value: "ny@example.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    const input = (await screen.findByLabelText("Kod")) as HTMLInputElement;
    // type=number would drop leading zeros; the phone gets digits and may offer the code
    expect(input.type).toBe("text");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    fireEvent.change(input, { target: { value: "0482 7195" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Byt adress" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Byt adress" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Nu är adressen bytt",
      ),
    );
    expect(verifyEmailCode).toHaveBeenCalledWith("0482 7195", "prod");
    expect(
      screen.getByRole("link", { name: "Logga in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?return_to=/stamboken/profil");
  });

  it("keeps the code step and shows the error on a wrong code", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({}, true));
    vi.mocked(verifyEmailCode).mockResolvedValue({
      ok: false,
      error: "Koden stämmer inte eller har gått ut.",
    });
    renderIt();
    type("E-post", "ny@example.org");
    save();
    fireEvent.change(await screen.findByLabelText("Kod"), {
      target: { value: "12345678" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Byt adress" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Byt adress" }));
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "Koden stämmer inte eller har gått ut.",
        "error",
      ),
    );
    expect(screen.getByLabelText("Kod")).toBeDefined();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows where the code went, locks the e-mail and lets the request be cancelled", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({}, true));
    renderIt();
    const email = screen.getByLabelText("E-post") as HTMLInputElement;
    fireEvent.change(email, { target: { value: "ny@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByLabelText("Kod");
    expect(screen.getByText(/ny@example\.org/)).toBeDefined();
    vi.mocked(cancelEmailCode).mockResolvedValue({ ok: true });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avbryt" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(email.disabled).toBe(true); // by the code step, not the request
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(cancelEmailCode).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("Kod")).toBeNull());
    await waitFor(() => expect(email.disabled).toBe(false));
    expect(email.value).toBe(initial.email);
  });

  it("locks the e-mail as the request goes and shows the address it went to", async () => {
    let answer: (value: ReturnType<typeof saved>) => void = () => {};
    vi.mocked(updateContact).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderIt();
    const email = screen.getByLabelText("E-post") as HTMLInputElement;
    fireEvent.change(email, { target: { value: "ny@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateContact).toHaveBeenCalled());
    expect(email.disabled).toBe(true);
    fireEvent.change(email, { target: { value: "annan@example.org" } });
    answer(saved({}, true));
    await screen.findByLabelText("Kod");
    expect(screen.getByText(/ny@example\.org/)).toBeDefined();
    expect(screen.queryByText(/annan@example\.org/)).toBeNull();
  });

  it("saves the other fields while a code waits without asking for another code", async () => {
    vi.mocked(updateContact).mockResolvedValue(saved({}, true));
    renderIt();
    fireEvent.change(screen.getByLabelText("E-post"), {
      target: { value: "ny@example.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByLabelText("Kod");
    vi.mocked(updateContact).mockResolvedValue(saved({ phone: "070-7654321" }));
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-7654321" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Spara" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(2));
    const second = vi.mocked(updateContact).mock.calls[1][0];
    expect(second).toEqual({ person_id: 5, phone: "070-7654321" });
    expect(screen.getByLabelText("Kod")).toBeDefined();
    // Still the address the code went to, not the old one in the answer.
    expect(field("E-post").value).toBe("ny@example.org");
  });

  it("says when the test environment refuses a new address", async () => {
    vi.mocked(updateContact).mockResolvedValue({
      ...saved(),
      emailRefused: "E-postadressen kan inte bytas i testmiljön.",
    });
    renderIt();
    fireEvent.change(screen.getByLabelText("E-post"), {
      target: { value: "ny@example.org" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenCalledWith(
        "E-postadressen kan inte bytas i testmiljön.",
        "warning",
      ),
    );
    expect(screen.queryByLabelText("Kod")).toBeNull();
    expect(field("E-post").value).toBe(initial.email);
  });

  it("lets another than the main member change the phone and e-mail, not the address", async () => {
    vi.mocked(updateContact).mockResolvedValue(
      saved({ phone: "070-7654321" }, true),
    );
    renderIt(true);
    expect(
      screen.getByText(
        "Postadressen gäller hela hushållet och ändras av huvudmedlemmen.",
      ),
    ).toBeDefined();
    // Koharen is the main member's choice too.
    expect(screen.queryByText(/styr du under Publicering/)).toBeNull();
    for (const label of ["Gatuadress", "Postnummer", "Postort"]) {
      expect(field(label).disabled).toBe(true);
    }
    type("Telefon", "070-7654321");
    type("E-post", "ny@example.org");
    save();
    await screen.findByLabelText("Kod");
    expect(updateContact).toHaveBeenCalledWith(
      { person_id: 5, phone: "070-7654321", email: "ny@example.org" },
      "prod",
    );
  });

  it("sends no address once another person is the main member, so the phone can be saved", async () => {
    vi.mocked(updateContact).mockResolvedValueOnce({
      ok: false,
      error: "Nej.",
    });
    const { rerender } = renderIt();
    type("Gatuadress", "Nygatan 2");
    save();
    await waitFor(() => expect(showSnackbar).toHaveBeenCalled());
    rerender(form(true));
    await screen.findByRole("button", { name: "Spara" });
    type("Telefon", "070-1");
    vi.mocked(updateContact).mockResolvedValue(saved({ phone: "070-1" }));
    save();
    await waitFor(() =>
      expect(updateContact).toHaveBeenLastCalledWith(
        { person_id: 5, phone: "070-1" },
        "prod",
      ),
    );
  });

  it("does not stop her save for a postnummer only the main member can correct", () => {
    renderIt(true, { ...initial, postal_code: "12" });
    expect(screen.getByRole("button", { name: "Spara" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.queryByText("Postnummer ska vara fem siffror")).toBeNull();
  });
});
