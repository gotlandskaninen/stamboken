import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ContactPanel } from "@/components/marknad/ContactPanel.client";
import { RemoveListing } from "@/components/marknad/RemoveListing.client";
import { ReportListing } from "@/components/marknad/ReportListing.client";
import * as actions from "@/app/(app)/(public)/annonser/actions";
import type { Viewer } from "@/lib/marknad";
import { viewer } from "./fixtures";

vi.mock("@/app/(app)/(public)/annonser/actions", () => ({
  sendReply: vi.fn(),
  confirmCode: vi.fn(),
  contactDetails: vi.fn(),
  reportListing: vi.fn(),
  removeListing: vi.fn(),
  currentAccount: vi.fn(),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(cleanup);
const send = vi.mocked(actions.sendReply);
const confirm = vi.mocked(actions.confirmCode);
beforeEach(() => vi.resetAllMocks());

const member = {
  lines: ["Medlem i föreningen, medlemsnummer 9912."],
  reply_to: "medlem@example.com",
};
const panel = (
  over: Partial<Viewer> = {},
  props: Partial<Parameters<typeof ContactPanel>[0]> = {},
) =>
  render(
    <ContactPanel
      listingId={7}
      breed="gotlandskanin"
      audience="alla"
      viewer={viewer(over)}
      account="ingen"
      sender={null}
      canChangeEmail={false}
      {...props}
    />,
  );
const signedIn = { signed_in: true, is_member: true };
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
/** An answer shows a moment before the buttons are free again. */
const pressWhenFree = async (name: string) => {
  const button = screen.getByRole("button", { name }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};
const message = () =>
  screen.getByLabelText("Meddelande") as HTMLTextAreaElement;
const submit = () =>
  screen.getByRole("button", { name: "Fortsätt" }) as HTMLButtonElement;
const codeStep = async () => {
  send.mockResolvedValue({
    ok: true,
    code_required: true,
    message_id: 3,
    reply_to: "a@example.com",
  });
  panel();
  type("Meddelande", "Hej! Finns den kvar?");
  type("Din e-post", "a@example.com");
  press("Fortsätt");
  await screen.findByRole("heading", { name: "Skriv koden" });
};

describe("the contact panel", () => {
  it("a member sees the member number and no e-mail field", () => {
    panel(signedIn, { sender: member, account: "konto-5" });
    expect(screen.getByText(member.lines[0])).toBeTruthy();
    expect(
      screen.getByText(
        "Svaret kommer till medlem@example.com, din e-post i medlemsregistret.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Din e-post")).toBeNull();
    expect(screen.getByRole("button", { name: "Skicka" })).toBeTruthy();
  });

  it("an outsider gets the code step, and the message survives a wrong code", async () => {
    await codeStep();
    const code = screen.getByLabelText("Kod");
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(code.getAttribute("autocomplete")).toBe("one-time-code");
    expect(code.getAttribute("inputmode")).toBe("numeric");
    confirm.mockResolvedValue({
      ok: false,
      status: 400,
      field: "code",
      error: "Koden stämmer inte. Läs i mejlet och försök igen.",
    });
    type("Kod", "1111 1111");
    press("Skicka meddelandet");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Koden stämmer inte.",
    );
    expect(code.getAttribute("aria-invalid")).toBe("true");
    expect(confirm).toHaveBeenCalledWith(7, 3, "1111 1111");
    await pressWhenFree("Ändra e-post eller meddelande");
    expect(message().value).toBe("Hej! Finns den kvar?");
    expect(
      (screen.getByLabelText("Din e-post") as HTMLInputElement).value,
    ).toBe("a@example.com");
  });

  it("sends the message again when the code no longer holds, and shows the receipt", async () => {
    await codeStep();
    confirm.mockResolvedValueOnce({
      ok: false,
      status: 400,
      field: "code",
      error: "Koden gäller inte längre.",
    });
    type("Kod", "1111 1111");
    press("Skicka meddelandet");
    await screen.findByRole("alert");
    await pressWhenFree("Skicka meddelandet igen");
    await screen.findByText("Koden i mejlet gäller fortfarande.");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("Kod")),
    );
    expect(send).toHaveBeenLastCalledWith(7, {
      konto: "ingen",
      body: "Hej! Finns den kvar?",
      email: "a@example.com",
      webbplats: "",
    });
    send.mockResolvedValue({
      ok: true,
      code_required: true,
      message_id: 4,
      reply_to: "a@example.com",
    });
    confirm.mockResolvedValueOnce({
      ok: false,
      status: 400,
      field: "code",
      error: "Koden gäller inte längre.",
    });
    await pressWhenFree("Skicka meddelandet");
    await screen.findByRole("button", { name: "Skicka meddelandet igen" });
    await pressWhenFree("Skicka meddelandet igen");
    await screen.findByText(
      "Vi har mejlat en ny kod. Den gamla gäller inte längre.",
    );
    confirm.mockResolvedValue({ ok: true });
    type("Kod", "2222 2222");
    await pressWhenFree("Skicka meddelandet");
    const receipt = await screen.findByRole("heading", {
      name: "Meddelandet är skickat",
    });
    await waitFor(() => expect(document.activeElement).toBe(receipt));
    expect(
      screen.getByText("Säljaren svarar till a@example.com."),
    ).toBeTruthy();
  });

  it("a member without a herd sees no form on an ad for herds, and no login link", () => {
    panel({ ...signedIn, may_contact: false }, { audience: "besattning" });
    expect(
      screen.getByRole("heading", { name: "Säljs till genbanksbesättningar" }),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("link", { name: "Logga in" })).toBeNull();
    expect(screen.queryByText(/inte aktivt/)).toBeNull();
  });

  it("an outsider on an ad for herds sees both the page about herds and Logga in", () => {
    panel(
      { may_contact: false, can_message: false },
      { audience: "besattning" },
    );
    expect(
      screen
        .getByRole("link", { name: "Så blir du en besättning" })
        .getAttribute("href"),
    ).toBe("/bli-genbanksbesattning");
    expect(
      screen.getByRole("link", { name: "Logga in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?return_to=/annonser/7");
    expect(screen.getByText(/föder upp gotlandskaniner/)).toBeTruthy();
  });

  it("an ad for members offers membership, and says when one is not active", () => {
    panel({ may_contact: false }, { audience: "medlem" });
    expect(
      screen.getByRole("link", { name: "Bli medlem" }).getAttribute("href"),
    ).toBe("/ansok");
    expect(screen.getByRole("link", { name: "Logga in" })).toBeTruthy();
    cleanup();
    panel({ signed_in: true, may_contact: false }, { audience: "medlem" });
    expect(screen.getByText("Ditt medlemskap är inte aktivt.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Logga in" })).toBeNull();
  });

  it("a member without an address gets the field and the code step", async () => {
    send.mockResolvedValue({
      ok: true,
      code_required: true,
      message_id: 4,
      reply_to: "ny@example.com",
    });
    const note =
      "Din e-post i medlemsregistret går inte att använda här. Skriv en adress.";
    panel(signedIn, {
      account: "konto-5",
      sender: { lines: member.lines, reply_to: null, note },
      canChangeEmail: true,
    });
    expect(screen.getByText(member.lines[0])).toBeTruthy();
    const field = screen.getByLabelText("Din e-post");
    const hint = document.getElementById(
      field.getAttribute("aria-describedby")!,
    );
    expect(hint?.textContent).toContain(note);
    expect(screen.queryByRole("link", { name: "Byt e-post" })).toBeNull();
    type("Meddelande", "Hej");
    type("Din e-post", "ny@example.com");
    press("Fortsätt");
    await screen.findByRole("heading", { name: "Skriv koden" });
  });

  it("a seller without an address shows the phone and no form", async () => {
    vi.mocked(actions.contactDetails).mockResolvedValue({
      ok: true,
      phone: "070-000 00 00",
      email: null,
    });
    panel({ can_message: false, has_phone: true });
    expect(screen.getByText("Säljaren vill bli uppringd.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    press("Visa telefonnummer");
    const phone = await screen.findByRole("link", { name: "070-000 00 00" });
    expect(phone.getAttribute("href")).toBe("tel:070-000 00 00");
  });

  it("names the button after what there is to show", () => {
    panel({ has_email: true });
    expect(screen.getByRole("button", { name: "Visa e-post" })).toBeTruthy();
    cleanup();
    panel({ has_email: true, has_phone: true });
    expect(
      screen.getByRole("button", { name: "Visa telefon och e-post" }),
    ).toBeTruthy();
  });

  it("Byt e-post is hidden in the wrong environment", () => {
    panel(signedIn, { sender: member, canChangeEmail: false });
    expect(screen.queryByRole("link", { name: "Byt e-post" })).toBeNull();
    expect(
      screen.getByText("Fel adress? Mejla stamboken@gotlandskaninen.se."),
    ).toBeTruthy();
    cleanup();
    panel(signedIn, { sender: member, canChangeEmail: true });
    expect(
      screen.getByRole("link", { name: "Byt e-post" }).getAttribute("href"),
    ).toBe("/stamboken/profil");
  });

  it("the reply says which account the form was shown to", async () => {
    send.mockResolvedValue({
      ok: true,
      code_required: false,
      message_id: 1,
      reply_to: "medlem@example.com",
    });
    panel(signedIn, { sender: member, account: "konto-5" });
    type("Meddelande", "Hej");
    press("Skicka");
    await screen.findByRole("heading", { name: "Meddelandet är skickat" });
    expect(send).toHaveBeenCalledWith(7, {
      konto: "konto-5",
      body: "Hej",
      email: "",
      webbplats: "",
    });
  });

  it("shows the new account's form after another has signed in, with the text kept", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Ett annat konto är inloggat nu.",
    });
    vi.mocked(actions.currentAccount).mockResolvedValue("konto-6");
    panel(signedIn, { sender: member, account: "konto-5" });
    type("Meddelande", "Hej");
    press("Skicka");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(message().value).toBe("Hej");
  });

  it("Skicka is disabled while sending", async () => {
    let answer!: (value: Awaited<ReturnType<typeof send>>) => void;
    send.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    panel();
    press("Fortsätt");
    const button = screen.getByRole("button", {
      name: "Fortsätt",
    }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    answer({ ok: false, status: 400, field: "body", error: "Skriv något." });
    await waitFor(() => expect(button.disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(message()));
  });

  it("the message stays after 409, 429 and 503, with the error by the button", async () => {
    vi.mocked(actions.currentAccount).mockResolvedValue("ingen");
    panel();
    type("Meddelande", "Hej");
    for (const [status, error] of [
      [409, "Säljaren tar bara emot samtal."],
      [429, "Det har gjorts för många försök. Försök igen senare."],
      [503, "Det går inte att skicka just nu. Försök igen om en stund."],
    ] as const) {
      send.mockResolvedValue({ ok: false, status, error });
      await pressWhenFree("Fortsätt");
      await screen.findByText(error);
      expect(screen.getByRole("alert").nextElementSibling?.textContent).toBe(
        "Fortsätt",
      );
      expect(message().value).toBe("Hej");
    }
    send.mockRejectedValue(new TypeError("Failed to fetch"));
    await pressWhenFree("Fortsätt");
    await screen.findByText(/Kontrollera att du har internet/);
    expect(message().value).toBe("Hej");
    // the question who is signed in gets no answer: the server's sentence stays
    vi.mocked(actions.currentAccount).mockRejectedValue(new TypeError("gone"));
    send.mockResolvedValue({ ok: false, status: 409, error: "Upptaget." });
    await pressWhenFree("Fortsätt");
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect(screen.getByRole("alert").textContent).toBe("Upptaget.");
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("removing and reporting", () => {
  it("removes_as decides whether a reason is asked for", async () => {
    vi.mocked(actions.removeListing).mockResolvedValue({ ok: true });
    render(<RemoveListing listingId={7} removesAs="egen" />);
    press("Ta bort annonsen");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(actions.removeListing).not.toHaveBeenCalled();
    press("Ta bort annonsen");
    await screen.findByText("Annonsen är borttagen.");
    expect(actions.removeListing).toHaveBeenCalledWith(7, "");
    cleanup();
    render(<RemoveListing listingId={7} removesAs="forening" />);
    press("Ta bort annonsen");
    expect(
      screen.getByText("Säljaren får motiveringen i ett mejl."),
    ).toBeTruthy();
    type("Varför tas annonsen bort?", "Fel ras.");
    press("Ta bort annonsen");
    await screen.findByText("Annonsen är borttagen.");
    expect(actions.removeListing).toHaveBeenLastCalledWith(7, "Fel ras.");
  });

  it("the report needs a text and shows the receipt", async () => {
    const report = vi.mocked(actions.reportListing);
    report.mockResolvedValueOnce({
      ok: false,
      status: 400,
      field: "body",
      error: "Skriv ett meddelande på högst 3 000 tecken.",
    });
    render(<ReportListing listingId={7} />);
    press("Anmäl annonsen");
    press("Avbryt");
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe("Anmäl annonsen"),
    );
    press("Anmäl annonsen");
    press("Skicka");
    await screen.findByRole("alert");
    expect(screen.queryByText(/Tack\./)).toBeNull();
    report.mockResolvedValue({ ok: true });
    type("Vad är fel?", "Fel pris.");
    await pressWhenFree("Skicka");
    const receipt = await screen.findByText(
      "Tack. Genbanksansvarig tittar på annonsen.",
    );
    await waitFor(() => expect(document.activeElement).toBe(receipt));
    expect(report).toHaveBeenLastCalledWith(7, {
      body: "Fel pris.",
      email: "",
      webbplats: "",
    });
  });
});
