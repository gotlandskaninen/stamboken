import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Suspense, use, useState } from "react";
import {
  ContactPanel,
  ContactUnreachable,
} from "@/components/marknad/ContactPanel.client";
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
beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});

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
  const button = screen.getByRole("button", { name: "Skicka meddelandet" });
  await waitFor(() =>
    expect((button as HTMLButtonElement).disabled).toBe(false),
  );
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
    await pressWhenFree("Skicka koden igen");
    await screen.findByText(
      "Vi har mejlat en ny kod. Den gamla gäller inte längre.",
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("Kod")),
    );
    expect(send).toHaveBeenLastCalledWith(7, {
      konto: "ingen",
      body: "Hej! Finns den kvar?",
      email: "a@example.com",
      webbplats: "",
      igen: true,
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
    await screen.findByRole("button", { name: "Skicka koden igen" });
    await pressWhenFree("Skicka koden igen");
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
    expect(screen.queryByText(/aktivt medlemskap/)).toBeNull();
  });

  it.each([
    [1, "kaninen"],
    [2, "kaninerna"],
  ])(
    "a reader who has found %s for a herd is offered help to find more",
    (rabbits, found) => {
      panel({ may_contact: false }, { audience: "besattning", rabbits });
      expect(
        screen.getByText(
          `Vill du starta en besättning med ${found}? Genbanksansvarig kan hjälpa dig att hitta fler.`,
        ),
      ).toBeTruthy();
    },
  );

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
    expect(
      screen.getByText("Ditt konto hör inte till ett aktivt medlemskap."),
    ).toBeTruthy();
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

  it("asks for the new account's page after another has signed in", async () => {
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

describe("the final round", () => {
  it("shows the message and the address again when the code has run out over a reload", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await codeStep();
      await waitFor(() => expect(sessionStorage.length).toBe(1));
      cleanup();
      vi.setSystemTime(Date.now() + 11 * 60 * 1000);
      panel();
      expect(message().value).toBe("Hej! Finns den kvar?");
      expect(
        (screen.getByLabelText("Din e-post") as HTMLInputElement).value,
      ).toBe("a@example.com");
      expect(
        screen.getByText("Koden gäller inte längre. Skicka meddelandet igen."),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads nothing kept for a reader who may not send", () => {
    const draft = { body: "Gästens", email: "gast@example.com", step: "form" };
    sessionStorage.setItem(
      "marknad:svar:ingen:7",
      JSON.stringify({ ...draft, sent: {}, until: Date.now() + 60_000 }),
    );
    panel({ can_message: false, has_phone: true });
    cleanup();
    panel({ can_message: true });
    expect(message().value).toBe("Gästens");
    cleanup();
    panel({ can_message: false, may_contact: false });
    expect(screen.queryByDisplayValue("gast@example.com")).toBeNull();
    cleanup();
    // in the code step the address stands in the text
    sessionStorage.setItem(
      "marknad:svar:null:7",
      JSON.stringify({
        ...draft,
        step: "code",
        sent: { messageId: 1, replyTo: "gast@example.com" },
        until: Date.now() + 60_000,
        codeUntil: Date.now() + 60_000,
      }),
    );
    sessionStorage.setItem(
      "marknad:svar:ingen:7",
      sessionStorage.getItem("marknad:svar:null:7")!,
    );
    panel({ can_message: false, has_phone: true });
    expect(screen.queryByText(/gast@example\.com/)).toBeNull();
  });

  it("locks the message and the address while the code is asked for", async () => {
    let answer!: (value: never) => void;
    send.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    panel();
    type("Meddelande", "Hej");
    type("Din e-post", "a@example.com");
    press("Fortsätt");
    await waitFor(() => expect(submit().disabled).toBe(true));
    expect(message().readOnly).toBe(true);
    expect(
      (screen.getByLabelText("Din e-post") as HTMLInputElement).readOnly,
    ).toBe(true);
    await act(async () =>
      answer({ ok: false, status: 429, error: "Försök senare." } as never),
    );
    expect(message().readOnly).toBe(false);
  });

  it("tells a signed-in reader who is not a member where to write", () => {
    const sentence = "Är du medlem? Mejla stamboken@gotlandskaninen.se.";
    const closed = { may_contact: false, can_message: false };
    panel({ ...closed, signed_in: true }, { audience: "medlem" });
    expect(screen.getByText(sentence)).toBeTruthy();
    cleanup();
    panel({ ...closed, signed_in: true }, { audience: "besattning" });
    // what is wrong first, then what to do
    expect(screen.getByText(sentence).previousElementSibling).toHaveTextContent(
      "Ditt konto hör inte till ett aktivt medlemskap.",
    );
    cleanup();
    panel(closed, { audience: "medlem" });
    expect(screen.queryByText(sentence)).toBeNull();
  });

  it("without a membership there is no box about the sender, only why a code is mailed", () => {
    panel(signedIn, {
      sender: {
        lines: [],
        reply_to: null,
        note: "Ditt konto hör inte till ett aktivt medlemskap.",
      },
    });
    expect(screen.queryByText("Det här ser säljaren om dig")).toBeNull();
    expect(screen.getByLabelText("Din e-post")).toHaveAccessibleDescription(
      "Ditt konto hör inte till ett aktivt medlemskap. Vi mejlar en kod till dig, så att säljaren vet att adressen stämmer.",
    );
  });

  it("who has sent all their messages reads it in the form's place, and still gets the phone", () => {
    const refused = "Du har redan skickat tre meddelanden om den här annonsen.";
    panel({ ...signedIn, has_phone: true }, { sender: { ...member, refused } });
    expect(screen.getByText(refused)).toBeTruthy();
    expect(screen.queryByLabelText("Meddelande")).toBeNull();
    expect(screen.queryByRole("button", { name: "Skicka" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Visa telefonnummer" }),
    ).toBeTruthy();
  });

  it("a kept code step gives way when the last message was sent in another tab", () => {
    const refused = "Du har redan skickat tre meddelanden om den här annonsen.";
    const sender = { lines: [], reply_to: null };
    const kept = JSON.stringify({
      body: "Hej",
      email: "a@example.com",
      step: "code",
      sent: { messageId: 1, replyTo: "a@example.com" },
      until: Date.now() + 60_000,
      codeUntil: Date.now() + 60_000,
    });
    const viewer = { ...signedIn, has_phone: true };
    sessionStorage.setItem("marknad:svar:konto-5:7", kept);
    panel(viewer, { sender, account: "konto-5" });
    expect(screen.getByLabelText("Kod")).toBeTruthy();
    cleanup();
    sessionStorage.setItem("marknad:svar:konto-5:7", kept);
    panel(viewer, { sender: { ...sender, refused }, account: "konto-5" });
    expect(screen.getByText(refused)).toBeTruthy();
    expect(screen.queryByLabelText("Kod")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Visa telefonnummer" }),
    ).toBeTruthy();
  });

  it("writes of several rabbits as several", () => {
    panel(
      { may_contact: false, can_message: false },
      { audience: "besattning", rabbits: 2 },
    );
    expect(
      screen.getByText(/Säljaren vill att kaninerna kommer till/),
    ).toBeTruthy();
    cleanup();
    panel({}, { rabbits: 2 });
    expect(
      screen.getByText(
        "Träffa kaninerna innan du betalar. Be att få se intygen.",
      ),
    ).toBeTruthy();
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

const outsidersPanel = () => panel();
const signedOut = "Du är utloggad. Logga in och försök igen.";

describe("the code step", () => {
  it("can send the code again at once, and says where the mail may be", async () => {
    await codeStep();
    expect(
      screen.getByRole("button", { name: "Skicka koden igen" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Det kan ta någon minut\. Titta i skräpposten om den inte kommer\./,
      ),
    ).toBeTruthy();
  });

  it("is still there after the tab is loaded again, and nothing is kept once sent", async () => {
    await codeStep();
    cleanup();
    outsidersPanel();
    await screen.findByRole("heading", { name: "Skriv koden" });
    expect(screen.getByText("a@example.com")).toBeTruthy();
    expect(localStorage.length).toBe(0);
    confirm.mockResolvedValue({ ok: true });
    type("Kod", "2222 2222");
    await pressWhenFree("Skicka meddelandet");
    await screen.findByRole("heading", { name: "Meddelandet är skickat" });
    expect(confirm).toHaveBeenCalledWith(7, 3, "2222 2222");
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it("gives another account in the tab nothing of it", async () => {
    await codeStep();
    cleanup();
    panel(signedIn, { sender: member, account: "konto-6" });
    expect(message().value).toBe("");
    expect(screen.queryByRole("heading", { name: "Skriv koden" })).toBeNull();
  });

  it("forgets it after an hour", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await codeStep();
      await waitFor(() => expect(sessionStorage.length).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(10 * 60 * 1000));
      expect(sessionStorage.length).toBe(1);
      await act(() => vi.advanceTimersByTimeAsync(50 * 60 * 1000));
      expect(sessionStorage.length).toBe(0);
      cleanup();
      // also when the tab slept and no timer ran
      sessionStorage.setItem(
        "marknad:svar:ingen:7",
        JSON.stringify({ body: "Gammalt", until: Date.now() - 1 }),
      );
      outsidersPanel();
      expect(message().value).toBe("");
      expect(sessionStorage.length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is left when another account has signed in", async () => {
    await codeStep();
    confirm.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Ett annat konto är inloggat nu.",
    });
    vi.mocked(actions.currentAccount).mockResolvedValue("konto-6");
    type("Kod", "1111 1111");
    await pressWhenFree("Skicka meddelandet");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Skriv koden" })).toBeNull();
    expect(message().value).toBe("Hej! Finns den kvar?");
  });
});

describe("a refusal", () => {
  it("is shown by the button when its field is not on the screen", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 400,
      field: "email",
      error: "Skriv en giltig e-postadress.",
    });
    panel(signedIn, { sender: member, account: "konto-5" });
    press("Skicka");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Skriv en giltig e-postadress.",
    );
    cleanup();
    vi.mocked(actions.removeListing).mockResolvedValue({
      ok: false,
      status: 400,
      field: "note",
      error: "Skriv varför annonsen tas bort.",
    });
    render(<RemoveListing listingId={7} removesAs="egen" />);
    press("Ta bort annonsen");
    press("Ta bort annonsen");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Skriv varför annonsen tas bort.",
    );
  });

  it("says that the reader is signed out, and keeps the text over the sign-in", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Ett annat konto är inloggat nu.",
    });
    vi.mocked(actions.currentAccount).mockResolvedValue("ingen");
    panel(signedIn, { sender: member, account: "konto-5" });
    type("Meddelande", "Hej");
    press("Skicka");
    await screen.findByText(signedOut);
    expect(
      screen.getByRole("link", { name: "Logga in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?return_to=/annonser/7");
    expect(screen.queryByLabelText("Din e-post")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    cleanup();
    panel(signedIn, { sender: member, account: "konto-5" });
    expect(message().value).toBe("Hej");
    cleanup();
    outsidersPanel();
    expect(message().value).toBe("");
  });
});

describe("while the removal or report runs", () => {
  const cancel = () =>
    screen.getByRole("button", { name: "Avbryt" }) as HTMLButtonElement;

  it("Avbryt is disabled", async () => {
    vi.mocked(actions.removeListing).mockReturnValue(new Promise(() => {}));
    render(<RemoveListing listingId={7} removesAs="egen" />);
    press("Ta bort annonsen");
    press("Ta bort annonsen");
    await waitFor(() => expect(cancel().disabled).toBe(true));
    cleanup();
    vi.mocked(actions.reportListing).mockReturnValue(new Promise(() => {}));
    render(<ReportListing listingId={7} />);
    press("Anmäl annonsen");
    press("Skicka");
    await waitFor(() => expect(cancel().disabled).toBe(true));
  });
});

describe("the kept message", () => {
  const stored = (until: number) =>
    JSON.stringify({
      body: "Hej!",
      email: "",
      step: "form",
      sent: { messageId: 0, replyTo: "" },
      until,
    });
  const props = { sender: member, account: "konto-5" };

  it("is not written for another account that the page is rendered again for", async () => {
    sessionStorage.setItem(
      "marknad:svar:konto-5:7",
      stored(Date.now() + 60_000),
    );
    const { rerender } = panel(signedIn, props);
    rerender(
      <ContactPanel
        listingId={7}
        breed="gotlandskanin"
        audience="alla"
        viewer={viewer(signedIn)}
        account="konto-6"
        sender={member}
        canChangeEmail={false}
      />,
    );
    type("Meddelande", "Något nytt");
    expect(sessionStorage.getItem("marknad:svar:konto-6:7")).toBeNull();
  });

  it("is dropped when a member's message went without a code", async () => {
    sessionStorage.setItem(
      "marknad:svar:konto-5:7",
      stored(Date.now() + 60_000),
    );
    send.mockResolvedValue({
      ok: true,
      code_required: false,
      message_id: 3,
      reply_to: member.reply_to,
    });
    panel(signedIn, props);
    press("Skicka");
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it("older than it holds is swept for every ad and account", () => {
    sessionStorage.setItem("marknad:svar:ingen:9", stored(Date.now() - 1));
    sessionStorage.setItem(
      "marknad:svar:konto-6:8",
      stored(Date.now() + 60_000),
    );
    sessionStorage.setItem("marknad:5:prod:7", "{}");
    panel();
    expect(Object.keys(sessionStorage).sort()).toEqual([
      "marknad:5:prod:7",
      "marknad:svar:konto-6:8",
    ]);
  });
});

describe("the form that could not be shown", () => {
  it("Försök igen is disabled while it works", async () => {
    function Page() {
      const [waits, setWaits] = useState<Promise<never> | null>(null);
      refresh.mockImplementation(() => setWaits(new Promise(() => {})));
      return (
        <>
          <ContactUnreachable />
          <Suspense>{waits && <Wait on={waits} />}</Suspense>
        </>
      );
    }
    const Wait = ({ on }: { on: Promise<never> }) => use(on);
    render(<Page />);
    press("Försök igen");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Försök igen" }),
      ).toHaveProperty("disabled", true),
    );
  });
});

it.each([
  [
    "a 401 answer",
    () =>
      vi.mocked(actions.removeListing).mockResolvedValue({
        ok: false,
        status: 401,
        error: "Logga in.",
      }),
  ],
  [
    "a thrown call",
    () => {
      vi.mocked(actions.removeListing).mockRejectedValue(new TypeError("gone"));
      // what lost() asks
      vi.stubGlobal(
        "fetch",
        async () => ({ type: "opaqueredirect" }) as Response,
      );
    },
  ],
])("says that who removes is signed out after %s", async (_, answer) => {
  answer();
  render(<RemoveListing listingId={7} removesAs="egen" />);
  const remove = () => screen.getByRole("button", { name: "Ta bort annonsen" });
  fireEvent.click(remove());
  fireEvent.click(remove());
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    expect.stringContaining("Du är utloggad. Logga in och försök igen."),
  );
  expect(screen.getByRole("link", { name: "Logga in" })).toBeTruthy();
  vi.unstubAllGlobals();
});
