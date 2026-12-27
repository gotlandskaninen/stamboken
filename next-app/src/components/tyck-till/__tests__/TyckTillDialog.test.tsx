import "@testing-library/jest-dom/vitest";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ModeProvider } from "@/lib/mode-context";
import { UserProvider, type UserContext } from "@/lib/user-context";

const send = vi.fn();
vi.mock("../actions", () => ({
  sendTyckTill: (...a: unknown[]) => send(...a),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/stamboken/min-besattning",
}));

const shrinkMock = vi.hoisted(() => vi.fn());
const captureMock = vi.hoisted(() => vi.fn());
const viewMock = vi.hoisted(() => vi.fn());
vi.mock("../pointing", async (orig) => ({
  ...(await orig<typeof import("../pointing")>()),
  shrink: (...a: unknown[]) => shrinkMock(...a),
  captureAround: (...a: unknown[]) => captureMock(...a),
  captureView: (...a: unknown[]) => viewMock(...a),
}));

import { Dialog } from "@mui/material";
import {
  TyckTillDialog,
  TyckTillLink,
  TyckTillTab,
} from "../TyckTillDialog.client";

const member = {
  id: 1,
  email: "anna@exempel.se",
  fullname: "Anna Exempel",
} as UserContext;

// jsdom has no showModal.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  // Nor any layout: what is in the page counts as on screen.
  Element.prototype.getClientRects = function () {
    return (this.isConnected ? [{}] : []) as unknown as DOMRectList;
  };
  window.matchMedia = ((q: string) => ({ matches: false, media: q })) as never;
  if (!globalThis.crypto.randomUUID)
    globalThis.crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";
});
beforeEach(() => {
  send.mockReset();
  shrinkMock.mockReset();
  viewMock.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

function ui(user: UserContext | null) {
  const dialog = <TyckTillDialog open onClose={() => {}} />;
  return user ? <UserProvider user={user}>{dialog}</UserProvider> : dialog;
}

describe("TyckTillDialog", () => {
  it("renders without a UserProvider and asks logged-out visitors for an address", () => {
    render(ui(null));
    expect(screen.getByLabelText("Din e-postadress")).toBeInTheDocument();
    expect(
      screen.queryByText("Vem får läsa det du skriver?"),
    ).not.toBeInTheDocument();
  });

  it("gives a member the choice of who reads it and no address field", () => {
    render(ui(member));
    expect(
      screen.getByText("Vem får läsa det du skriver?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Föreningen får ditt namn och din e-postadress, så att vi kan svara dig. De läggs aldrig ut på GitHub.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Vi mejlar dig på/)).toHaveTextContent(
      "Vi mejlar dig på anna@exempel.se",
    );
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Din e-postadress/)).not.toBeInTheDocument();
  });

  it.each(["anna.konto@exempel.se", ""])(
    "names the address in the matrikel, not the account's (%s), and changes it in a tab of its own",
    (email) => {
      render(
        <ModeProvider mode="prod">
          {ui({
            ...member,
            email,
            register_email: "anna@exempel.se",
            can_change_email: true,
          })}
        </ModeProvider>,
      );
      expect(screen.getByText(/Vi mejlar dig på/)).toHaveTextContent(
        "Vi mejlar dig på anna@exempel.se Byt adress",
      );
      const change = screen.getByRole("link", { name: "Byt adress" });
      expect(change).toHaveAttribute(
        "href",
        "/stamboken/profil#kontaktuppgifter",
      );
      expect(change).toHaveAttribute("target", "_blank"); // what is typed stays
      expect(screen.queryByLabelText(/Din e-postadress/)).toBeNull();
    },
  );

  it("names the new address, and keeps the text, once it is changed in the other tab", async () => {
    let answer = new Response(null, { status: 401 }); // the change signs the member out
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer),
    );
    const me = { ...member, register_email: "gammal@exempel.se" };
    render(
      <ModeProvider mode="prod">
        {ui({ ...me, can_change_email: true })}
      </ModeProvider>,
    );
    const text = screen.getByLabelText(/Beskriv med egna ord/);
    fireEvent.change(text, { target: { value: "Knappen svarar inte" } });
    const back = () =>
      act(
        async () => void document.dispatchEvent(new Event("visibilitychange")),
      );
    const line = () => screen.getByText(/Vi mejlar dig på/);
    await back();
    expect(line()).toHaveTextContent("gammal@exempel.se");
    const changed = { ...me, register_email: "ny@exempel.se" };
    answer = Response.json({ ...changed, id: member.id + 1 });
    await back();
    expect(line()).toHaveTextContent("gammal@exempel.se"); // another account's
    answer = Response.json(changed);
    await back();
    expect(line()).toHaveTextContent("ny@exempel.se");
    answer = Response.json({ ...me, register_email: "nyare@exempel.se" });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(line()).toHaveTextContent("nyare@exempel.se"); // two windows side by side
    expect(text).toHaveValue("Knappen svarar inte");
    vi.unstubAllGlobals();
  });

  it("drops a slow answer from before the change, and one of the account before", async () => {
    const answers: ((address: string) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      (_: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error()));
          answers.push((register_email) =>
            resolve(Response.json({ ...member, register_email })),
          );
        }),
    );
    const page = (user: UserContext) => (
      <ModeProvider mode="prod">
        {ui({ ...user, can_change_email: true })}
      </ModeProvider>
    );
    const { rerender } = render(page(member));
    const back = () =>
      act(
        async () => void document.dispatchEvent(new Event("visibilitychange")),
      );
    await back(); // the first was as the form opened
    await act(async () => answers[1]("ny@exempel.se"));
    await act(async () => answers[0]("gammal@exempel.se"));
    const line = () => screen.getByText(/Vi mejlar dig på/);
    expect(line()).toHaveTextContent("ny@exempel.se");
    rerender(page({ ...member, id: 2, email: "bo@exempel.se" }));
    expect(line()).toHaveTextContent("bo@exempel.se");
    vi.unstubAllGlobals();
  });

  it.each([
    ["in testmiljön", "demo", true],
    ["without a person whose address can be changed", "prod", false],
  ] as const)("has no Byt adress %s", (_, mode, can_change_email) => {
    render(
      <ModeProvider mode={mode}>
        {ui({ ...member, can_change_email })}
      </ModeProvider>,
    );
    expect(screen.getByText(/Vi mejlar dig på/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Byt adress" })).toBeNull();
  });

  it("promises no address it does not have, and takes one if the member gives it", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 400,
      field: "email",
      error: "Skriv en giltig e-postadress.",
    });
    render(ui({ ...member, email: "" }));
    expect(
      screen.getByText(
        "Föreningen får ditt namn. Det läggs aldrig ut på GitHub.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/din e-postadress, så att/)).toBeNull();
    await fill();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const field = screen.getByLabelText("Din e-postadress (frivillig)");
    fireEvent.change(field, { target: { value: "inte en adress" } });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(field).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
    expect(scroll.mock.contexts[0]).toHaveTextContent("Skriv en e-postadress");
    // An address the browser takes and the server does not: its message, not "logged out".
    fireEvent.change(field, { target: { value: "anna@exempel" } });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(
      await screen.findByText("Skriv en giltig e-postadress."),
    ).toBeInTheDocument();
    expect(send.mock.calls[0][0].get("kontakt")).toBe("konto-1");
  });

  it("leaves the view at the first error, not at the address field below it", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(ui(null));
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(screen.getByLabelText("Något fungerar inte")).toHaveFocus();
    expect(scroll).not.toHaveBeenCalled();
  });

  it("says logged out, and keeps the text, when the session ended after an address was typed", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 400,
      field: "kontakt",
      error: "Du har blivit utloggad. Logga in igen och skicka på nytt.",
    });
    render(ui({ ...member, email: "" }));
    await fill();
    fireEvent.change(screen.getByLabelText("Din e-postadress (frivillig)"), {
      target: { value: "anna@exempel.se" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(
      await screen.findByText(/Du har blivit utloggad\. Logga in i en ny flik/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Beskriv med egna ord")).toHaveValue(
      "Knappen gör inget",
    );
    expect(send.mock.calls[0][0].get("kontakt")).toBe("konto-1");
  });

  it("promises no answer to an account address the server cannot mail", () => {
    render(ui({ ...member, email: "anna" }));
    expect(screen.queryByText(/Vi mejlar dig på/)).toBeNull();
    expect(
      screen.getByLabelText("Din e-postadress (frivillig)"),
    ).toBeInTheDocument();
  });

  it("keeps the account the draft was begun as, and shows the refusal of another", async () => {
    const refusal = "Ett annat konto är inloggat nu. Texten finns kvar här.";
    send.mockResolvedValue({
      ok: false,
      status: 400,
      field: "konto",
      error: refusal,
    });
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const view = render(ui(member));
    await fill();
    view.rerender(ui({ ...member, id: 2 }));
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(await screen.findByText(refusal)).toBeInTheDocument();
    // the text is there before the effect that scrolls to it
    await waitFor(() =>
      expect(scroll.mock.contexts[0]).toHaveTextContent(refusal),
    );
    expect(send.mock.calls[0][0].get("kontakt")).toBe("konto-1");
    expect(screen.getByLabelText("Beskriv med egna ord")).toHaveValue(
      "Knappen gör inget",
    );
  });

  it("sends no kontakt from the logged-out form", async () => {
    send.mockResolvedValue({ ok: false, status: 500, error: "" });
    render(ui(null));
    await fill();
    fireEvent.change(screen.getByLabelText("Din e-postadress"), {
      target: { value: "anna@exempel.se" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].get("kontakt")).toBeNull();
  });

  it("does not name a name the account lacks", () => {
    render(ui({ ...member, fullname: null }));
    expect(
      screen.getByText(
        "Föreningen får din e-postadress, så att vi kan svara dig. Den läggs aldrig ut på GitHub.",
      ),
    ).toBeInTheDocument();
  });

  it("shows field errors and focuses the first, sending nothing", () => {
    render(ui(null));
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(
      screen.getByText("Välj om något inte fungerar eller om du önskar något."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Skriv några ord om vad det gäller."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Skriv en e-postadress/)).toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByLabelText("Något fungerar inte"),
    );
    expect(send).not.toHaveBeenCalled();
  });

  async function fill() {
    fireEvent.click(screen.getByLabelText("Något fungerar inte"));
    fireEvent.change(screen.getByLabelText("Beskriv med egna ord"), {
      target: { value: "Knappen gör inget" },
    });
  }

  it("says so when the session ended while the form was open, with a link to log in", async () => {
    send.mockResolvedValue({
      ok: false,
      status: 400,
      error: "Du har blivit utloggad. Logga in igen och skicka på nytt.",
      field: "kontakt",
    });
    render(ui(member));
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(
      await screen.findByText(/Du har blivit utloggad\. Logga in i en ny flik/),
    ).toHaveTextContent(
      "Du har blivit utloggad. Logga in i en ny flik och tryck sedan Skicka igen. Texten finns kvar här. Logga in",
    );
    const link = screen.getByRole("link", { name: "Logga in" });
    expect(link).toHaveAttribute("href", "/stamboken-online");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener");
    expect(screen.getByLabelText("Beskriv med egna ord")).toHaveValue(
      "Knappen gör inget",
    );
  });

  it("shows the server's text for a 4xx and the general one for 5xx and network errors", async () => {
    render(ui(member));
    await fill();
    const cases: [unknown, string][] = [
      [
        { ok: false, status: 422, error: "Bilden går inte att läsa." },
        "Bilden går inte att läsa.",
      ],
      [
        { ok: false, status: 415, error: "Otillåten filtyp." },
        "Otillåten filtyp.",
      ],
      [{ ok: false, status: 429, error: "För många." }, "För många."],
      [
        { ok: false, status: 503, error: "Service Unavailable" },
        "Det gick inte att skicka just nu",
      ],
      [{ ok: false, status: 0, error: "" }, "Det gick inte att skicka just nu"],
    ];
    for (const [answer, want] of cases) {
      send.mockResolvedValueOnce(answer);
      fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
      expect(await screen.findByText(new RegExp(want))).toBeInTheDocument();
    }
  });

  it("keeps Skicka off while an image is being prepared, and a removed image does not come back", async () => {
    let finish!: (b: Blob) => void;
    shrinkMock.mockReturnValue(new Promise<Blob>((r) => (finish = r)));
    render(ui(member));
    await fill();
    const input = document.querySelector("input[type=file]")!;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "a.jpg", { type: "image/jpeg" })] },
    });
    expect(screen.getByText("Förbereder bilden …")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skicka" })).toBeDisabled();
    await act(async () => finish(new Blob(["y"])));
    expect(await screen.findByText("a.jpg")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skicka" })).toBeEnabled();

    shrinkMock.mockReturnValue(new Promise<Blob>((r) => (finish = r)));
    fireEvent.change(input, {
      target: { files: [new File(["x"], "b.jpg", { type: "image/jpeg" })] },
    });
    const removes = screen.getAllByRole("button", { name: "Ta bort bilden" });
    fireEvent.click(removes[removes.length - 1]);
    await act(async () => finish(new Blob(["z"])));
    expect(screen.queryByText("b.jpg")).not.toBeInTheDocument();
    expect(screen.getByText("a.jpg")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skicka" })).toBeEnabled();
  });

  it("keeps the spam field away from password managers and screen readers", () => {
    render(ui(null));
    const field = document.querySelector("input[name=webbplats]")!;
    expect(field).toHaveAttribute("autocomplete", "off");
    expect(field).toHaveAttribute("tabindex", "-1");
    expect(field.closest("[aria-hidden=true]")).not.toBeNull();
  });

  it("sends the fields the API expects and shows the receipt", async () => {
    send.mockResolvedValue({
      ok: true,
      issueUrl: null,
      visibility: "privat",
      images: 0,
      replyTo: "anna@exempel.se",
    });
    render(ui(member));
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    expect(
      await screen.findByText("Tack! Vi har fått din synpunkt."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Bara föreningen kan läsa den."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Behöver vi svara skriver vi till anna@exempel.se."),
    ).toBeInTheDocument();
    const fd: FormData = send.mock.calls[0][0];
    expect(fd.get("typ")).toBe("fel");
    expect(fd.get("text")).toBe("Knappen gör inget");
    expect(fd.get("vem")).toBe("privat");
    expect(fd.get("kontakt")).toBe("konto-1");
    expect(fd.get("sida")).toBe("/stamboken/min-besattning");
    expect(fd.get("inskick_id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(fd.get("webbplats")).toBe("");
  });

  it("tries again with the same inskick_id when the first call is still working (409)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    send
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        error: "Skickas redan.",
      })
      .mockResolvedValueOnce({
        ok: true,
        issueUrl: null,
        visibility: "privat",
        images: 0,
        replyTo: null,
      });
    render(ui(member));
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await vi.advanceTimersByTimeAsync(2100);
    await waitFor(() =>
      expect(
        screen.getByText("Tack! Vi har fått din synpunkt."),
      ).toBeInTheDocument(),
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].get("inskick_id")).toBe(
      send.mock.calls[0][0].get("inskick_id"),
    );
    vi.useRealTimers();
  });
});

describe("two entries on one page", () => {
  it("gives each sheet its own labels and focuses the open one", () => {
    render(
      <>
        <TyckTillLink>Sidfot</TyckTillLink>
        <TyckTillLink label="Tyck till om sidan">
          <span>Tyck till</span>
        </TyckTillLink>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sidfot" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Avbryt" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Tyck till om sidan" }));
    const fields = screen.getAllByLabelText("Beskriv med egna ord");
    expect(fields).toHaveLength(2);
    expect(new Set(fields.map((f) => f.id)).size).toBe(2);
    const open = document.querySelector("dialog[open]")!;
    fireEvent.click(open.querySelector('button[type="submit"]')!);
    expect(open.contains(document.activeElement)).toBe(true);
  });
});

// On a phone the row in a dialog opened the sheet, the dialog closed, and the tab is hidden (#477).
it("gives focus to the menu button when neither the opener nor the tab is on screen", () => {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
    this: Element,
  ) {
    return (this.matches("[data-tour=menu]")
      ? [{}]
      : []) as unknown as DOMRectList;
  });
  const page = (inDialog: boolean, open: boolean) => (
    <>
      <button data-tour="menu">Meny</button>
      {inDialog && <button autoFocus>Tyck till i rutan</button>}
      <TyckTillTab hideOnPhone />
      <TyckTillDialog open={open} onClose={() => {}} />
    </>
  );
  const { rerender } = render(page(true, false));
  rerender(page(true, true));
  rerender(page(false, true));
  fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
  expect(screen.getByRole("button", { name: "Meny" })).toHaveFocus();
  vi.restoreAllMocks();
});

describe("while a dialog is open (#537)", () => {
  const onClose = vi.fn();
  beforeEach(() => onClose.mockReset());
  const page = (open: boolean, second = false) => (
    <>
      <TyckTillTab />
      <Dialog open={open} onClose={onClose} transitionDuration={0}>
        <input aria-label="Köparens namn" />
      </Dialog>
      <Dialog open={second} transitionDuration={0}>
        Du har blivit utloggad.
      </Dialog>
    </>
  );
  const tab = () => screen.findByRole("button", { name: "Tyck till om sidan" });
  const paper = () => document.querySelector(".MuiDialog-paper")!;
  const sheet = () => document.querySelector("dialog[open]");
  const escape = () =>
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

  it("moves the tab into the dialog, where focus and screen readers reach it, and back", async () => {
    const { rerender } = render(page(true));
    // By role: what MUI hides from screen readers is not found.
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    rerender(page(false));
    await waitFor(() => expect(paper()).toBeNull());
    expect(await tab()).toBeInTheDocument();
  });

  it("Escape on the tab closes the dialog it is in", async () => {
    render(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    fireEvent.keyDown(await tab(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the sheet to screen readers also when it was used before the dialog opened", async () => {
    const { rerender } = render(page(false));
    fireEvent.click(await tab());
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    rerender(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    fireEvent.click(await tab());
    expect(sheet()).not.toHaveAttribute("aria-hidden");
  });

  it("keeps focus in the bar while pointing, and Escape there leaves the dialog and its text", async () => {
    render(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    fireEvent.change(screen.getByLabelText("Köparens namn"), {
      target: { value: "Test Köpare" },
    });
    (await tab()).focus();
    fireEvent.click(await tab());
    fireEvent.click(screen.getByRole("button", { name: "Peka på sidan" }));
    expect(document.activeElement).toHaveTextContent("Avbryt");
    expect(paper().contains(document.activeElement)).toBe(true);

    // A tap on the page leaves focus in the dialog itself.
    act(() =>
      document.querySelector<HTMLElement>(".MuiDialog-container")!.focus(),
    );
    escape();
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(
      sheet()!.querySelector<HTMLElement>('button[aria-label="Stäng"]')!,
    );
    expect(document.activeElement).toBe(await tab());
    expect(screen.getByLabelText("Köparens namn")).toHaveValue("Test Köpare");
  });

  it("goes back to the sheet when the dialog pointed at closes by itself", async () => {
    const { rerender } = render(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    fireEvent.click(await tab());
    fireEvent.click(screen.getByRole("button", { name: "Peka på sidan" }));
    expect(sheet()).toBeNull();
    rerender(page(false));
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(document.body).not.toHaveAttribute("data-tyck-pointing");
    expect(screen.queryByText("Tryck på det som är fel på sidan.")).toBeNull();
  });

  it("goes back to the sheet when a new dialog covers the one pointed at", async () => {
    const { rerender } = render(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    fireEvent.click(await tab());
    fireEvent.click(screen.getByRole("button", { name: "Peka på sidan" }));
    rerender(page(true, true));
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(document.body).not.toHaveAttribute("data-tyck-pointing");
  });

  it("drops a picture that is finished after Escape", async () => {
    render(page(true));
    await waitFor(async () => expect(paper().contains(await tab())).toBe(true));
    let finish = (_: Blob) => {};
    captureMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    document.elementFromPoint = () => screen.getByLabelText("Köparens namn");
    fireEvent.click(await tab());
    fireEvent.click(screen.getByRole("button", { name: "Peka på sidan" }));
    fireEvent.click(document.querySelector("[data-tyck-ui]")!);
    fireEvent.click(screen.getByRole("button", { name: "Använd" }));
    escape();
    await waitFor(() => expect(sheet()).not.toBeNull());
    // Pointing again before the first picture is done: it must not take the old one.
    fireEvent.click(screen.getByRole("button", { name: "Peka på sidan" }));
    await act(async () => finish(new Blob(["x"], { type: "image/jpeg" })));
    expect(screen.getByText("Tryck på det som är fel på sidan.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Avbryt" })).toBeEnabled();
    escape();
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(screen.queryByText(/Bild av sidan/)).toBeNull();
  });

  it("Escape in a sheet opened from a link inside the dialog closes only the sheet", () => {
    render(
      <Dialog open onClose={onClose}>
        <TyckTillLink />
      </Dialog>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Tyck till" }));
    fireEvent.keyDown(sheet()!, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Ta bild av sidan", () => {
  const picture = () => new Blob(["x"], { type: "image/jpeg" });
  const take = (name = "Ta bild av sidan") =>
    fireEvent.click(screen.getByRole("button", { name }));
  const img = () =>
    screen.queryByRole("img", { name: "Bild av det som syntes i fönstret" });
  const send_ = () => screen.getByRole("button", { name: "Skicka" });
  const fillIn = () => {
    fireEvent.click(screen.getByLabelText("Något fungerar inte"));
    fireEvent.change(screen.getByLabelText("Beskriv med egna ord"), {
      target: { value: "Fel" },
    });
  };

  it("holds Skicka while it is taken, and sends it with nothing pointed at", async () => {
    let finish = (_: Blob) => {};
    viewMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    send.mockResolvedValue({ ok: true, images: 1, replyTo: null });
    render(ui(member));
    fillIn();
    take();
    expect(send_()).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Peka på sidan" }),
    ).toBeDisabled();
    await act(async () => finish(picture()));
    expect(img()).toBeInTheDocument();
    await act(async () => fireEvent.click(send_()));
    const fd = send.mock.calls[0][0] as FormData;
    expect(fd.getAll("bilder")).toHaveLength(1);
    expect(fd.has("pekat")).toBe(false);
  });

  it("takes the place of the last one, also when four are attached", async () => {
    viewMock.mockResolvedValue(picture());
    shrinkMock.mockResolvedValue(picture());
    render(ui(member));
    await act(async () => take());
    await act(async () => take("Ta om bilden"));
    await act(async () => take("Ta om"));
    expect(
      screen.getAllByRole("button", { name: "Ta bort bilden" }),
    ).toHaveLength(1);
    const files = [1, 2, 3].map(
      (n) => new File(["x"], `${n}.png`, { type: "image/png" }),
    );
    await act(async () =>
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: { files },
      }),
    );
    expect(screen.getByRole("button", { name: "Ta om bilden" })).toBeEnabled();
  });

  it("does not bring back a picture removed while it was taken", async () => {
    let finish = (_: Blob) => {};
    viewMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(ui(member));
    take();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort bilden" }));
    await act(async () => finish(picture()));
    expect(img()).toBeNull();
    expect(screen.queryByText(/syntes i fönstret/)).toBeNull();
  });

  it("says so when no picture can be taken, keeps the old one and lets it be sent", async () => {
    viewMock.mockResolvedValueOnce(picture()).mockResolvedValue(null);
    send.mockResolvedValue({ ok: true, images: 1, replyTo: null });
    render(ui(member));
    fillIn();
    await act(async () => take());
    await act(async () => take("Ta om bilden"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det går att skicka ändå",
    );
    expect(img()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort bilden" }));
    await act(async () => take());
    expect(screen.queryByRole("button", { name: "Ta bort bilden" })).toBeNull();
    await act(async () => fireEvent.click(send_()));
    expect(send).toHaveBeenCalled();
  });

  it("locks the pictures while they are sent, and opens them if it fails", async () => {
    let answer = (_: unknown) => {};
    viewMock.mockResolvedValue(picture());
    send.mockReturnValueOnce(new Promise((r) => (answer = r)));
    render(ui(member));
    fillIn();
    await act(async () => take());
    const buttons = () =>
      [
        "Ta om bilden",
        "Ta om",
        "Peka på sidan",
        "Bifoga bild",
        "Ta bort bilden",
      ].map((name) => screen.getByRole("button", { name }));
    buttons().forEach((b) => expect(b).toBeEnabled());
    await act(async () => fireEvent.click(send_()));
    buttons().forEach((b) => expect(b).toBeDisabled());
    await act(async () => answer({ ok: false, status: 503, error: "" }));
    buttons().forEach((b) => expect(b).toBeEnabled());
  });

  it("takes the part that was zoomed in on as it opened, not what the sheet was zoomed to", async () => {
    const zoom = {
      scale: 2,
      offsetLeft: 40,
      offsetTop: 80,
      width: 188,
      height: 370,
    };
    vi.stubGlobal("visualViewport", zoom);
    vi.stubGlobal("scrollY", 600);
    viewMock.mockResolvedValue(picture());
    render(ui(member));
    vi.stubGlobal("visualViewport", { ...zoom, scale: 3, offsetLeft: 0 });
    vi.stubGlobal("scrollY", 800);
    await act(async () => take());
    vi.unstubAllGlobals();
    expect(viewMock).toHaveBeenCalledWith({
      left: 40,
      top: 80,
      width: 188,
      height: 370,
      scrollX: 0,
      scrollY: 600,
    });
  });

  it("takes the whole window when only the keyboard has made the view lower", async () => {
    vi.stubGlobal("visualViewport", {
      scale: 1,
      offsetLeft: 0,
      offsetTop: 0,
      width: 375,
      height: 380,
    });
    viewMock.mockResolvedValue(picture());
    render(ui(member));
    await act(async () => take());
    vi.unstubAllGlobals();
    expect(viewMock).toHaveBeenCalledWith(null);
  });
});
