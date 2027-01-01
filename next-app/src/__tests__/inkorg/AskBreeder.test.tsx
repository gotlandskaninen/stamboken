import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const askBreeder = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask", () => ({
  askBreeder,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const chooseHerd = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  chooseHerd,
}));

import { AskBreeder } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/AskBreeder";
import { ChooseHerd } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ChooseHerd";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
});

const props = (
  replyTo: string | null,
  breederHerd: string | null,
  managers = false,
) => ({
  itemId: 12,
  replyTo,
  breederHerd,
  managers,
  documentId: null,
  crop: null,
  turn: null,
  onFrame: () => {},
});

const ask = (
  replyTo: string | null,
  breederHerd: string | null,
  managers = false,
) => render(<AskBreeder {...props(replyTo, breederHerd, managers)} />);

const send = (text: string) => {
  askBreeder.mockResolvedValue({ ok: true, data: {} });
  fireEvent.change(
    screen.getByRole("textbox", {
      name: /Svaret hamnar här|Din fråga/,
    }),
    {
      target: { value: text },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
};

describe("Svara och Fråga någon annan", () => {
  it("keeps the text when the connection is lost, and drops an error that no longer holds", async () => {
    ask(null, "G2", true);
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    const text = () => screen.getByRole("textbox", { name: /Svaret hamnar/ });
    fireEvent.change(text(), { target: { value: "Vilken färg?" } });
    askBreeder.mockRejectedValue(new Error("fetch failed"));
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Anslutningen bröts\. Vi vet inte om mejlet gick iväg\./,
    );
    expect(text()).toHaveValue("Vilken färg?");
    // nor does a time-out say whether the server had already sent it
    askBreeder.mockResolvedValue({
      ok: false,
      problem: {
        status: 408,
        title: "Timeout",
        detail: "Servern svarade inte i tid",
      },
    });
    const again = screen.getByRole("button", { name: "Skicka mejlet" });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);
    await waitFor(() => expect(askBreeder).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Anslutningen bröts\./,
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Genbankens andra genbanksansvariga" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps what is typed and whom it is to, until it is sent or cancelled (#773)", async () => {
    const open = (breeder: string | null, replyTo: string | null = "Greta") =>
      render(<AskBreeder {...props(replyTo, breeder, true)} userId={3} />);
    const text = () => screen.getByRole("textbox", { name: /Svaret hamnar/ });
    const type = (value: string) =>
      fireEvent.change(text(), { target: { value } });
    open("G2");
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon annan" }));
    type("Vilken färg?");
    cleanup();
    open("G7"); // another document's breeder: the text was for G2
    expect(text()).toHaveValue("Vilken färg?");
    expect(text()).not.toHaveFocus();
    expect(screen.getByRole("textbox", { name: /^Besättningen/ })).toHaveValue(
      "G2",
    );
    fireEvent.click(screen.getByRole("radio", { name: /andra genbanks/ }));
    cleanup();
    open("G7");
    expect(screen.getByRole("radio", { name: /andra genbanks/ })).toBeChecked();

    askBreeder.mockResolvedValue({ ok: false, problem: { detail: "Nej." } });
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    expect(sessionStorage).toHaveLength(0); // one who comes back now finds nothing to send again
    await screen.findByText("Nej.");
    expect(sessionStorage).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avbryt" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(sessionStorage).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Svara Greta" }));
    type("Hej!");
    cleanup();
    open("G7", null); // the sender can no longer be written to: never to someone else by itself
    expect(screen.getByRole("textbox", { name: /^Besättningen/ })).toHaveValue(
      "",
    );
    askBreeder.mockResolvedValue({ ok: true, data: {} });
    fireEvent.click(screen.getByRole("radio", { name: /andra genbanks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    await screen.findByRole("button", { name: /^Fråga/ });
    expect(sessionStorage).toHaveLength(0);
  });

  it("says again that the mail may have gone when one comes back to its text (#773)", async () => {
    const open = () =>
      render(<AskBreeder {...props("Greta", "G2")} userId={3} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon annan" }));
    const text = () => screen.getByRole("textbox", { name: /Svaret hamnar/ });
    fireEvent.change(text(), { target: { value: "Vilken färg?" } });
    askBreeder.mockRejectedValue(new Error("fetch failed"));
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    await screen.findByRole("alert");
    cleanup();
    open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Vi vet inte om mejlet gick iväg/,
    );
    // to another herd it has not gone, but still to the first, also when the next try is refused
    const herd = (value: string) =>
      fireEvent.change(screen.getByRole("textbox", { name: /^Besättningen/ }), {
        target: { value },
      });
    herd("G7");
    expect(screen.queryByRole("alert")).toBeNull();
    herd("G2");
    askBreeder.mockResolvedValue({
      ok: false,
      problem: { status: 503, detail: "Nej." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    await screen.findByText("Nej.");
    cleanup();
    open();
    expect(text()).toHaveValue("Vilken färg?");
    expect(screen.getByRole("alert")).toHaveTextContent(/Vi vet inte/);
    // an emptied text is followed by another mail
    fireEvent.change(text(), { target: { value: "" } });
    fireEvent.change(text(), { target: { value: "Var är hon född?" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("locks whom it is to and Avbryt while the mail goes, so what is sent is not kept (#773)", async () => {
    render(<AskBreeder {...props("Greta", "G2")} userId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon annan" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Svaret hamnar/ }), {
      target: { value: "Vilken färg?" },
    });
    let answer = (_: unknown) => {};
    askBreeder.mockReturnValue(new Promise((done) => (answer = done)));
    fireEvent.click(screen.getByRole("button", { name: "Skicka mejlet" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avbryt" })).toBeDisabled(),
    );
    expect(
      screen.getByRole("textbox", { name: /^Besättningen/ }),
    ).toHaveAttribute("readonly");
    answer({ ok: true, data: {} });
    await screen.findByRole("button", { name: "Fråga någon annan" });
    expect(sessionStorage).toHaveLength(0);
  });

  it("leaves the herd empty when a suggestion comes to a begun text (#773)", () => {
    const { rerender } = ask("Greta", null);
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon annan" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: /Svaret hamnar här|Din fråga/ }),
      { target: { value: "Vilken färg?" } },
    );
    rerender(<AskBreeder {...props("Greta", "G7")} />);
    expect(screen.getByRole("textbox", { name: /^Besättningen/ })).toHaveValue(
      "",
    );
  });

  it("does not send a begun text to a new suggestion, or to another genebank's managers (#773)", () => {
    const form = (breeder: string, genebank: number) => (
      <AskBreeder
        {...props("Greta", breeder, true)}
        userId={3}
        genebank={genebank}
      />
    );
    const herd = () => screen.getByRole("textbox", { name: /^Besättningen/ });
    const { rerender } = render(form("G2", 1));
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon annan" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Svaret hamnar/ }), {
      target: { value: "Vilken färg?" },
    });
    rerender(form("G7", 1));
    expect(herd()).toHaveValue("G2");
    fireEvent.click(screen.getByRole("radio", { name: /andra genbanks/ }));
    cleanup();
    render(form("G2", 1));
    expect(screen.getByRole("radio", { name: /andra genbanks/ })).toBeChecked();
    cleanup();
    render(form("G2", 2)); // the case has moved
    expect(
      screen.getByRole("radio", { name: /andra genbanks/ }),
    ).not.toBeChecked();
    expect(herd()).toHaveValue("");
  });

  it("replies to the sender and says who gets it before it goes", async () => {
    ask("Test Avsändare", null);
    fireEvent.click(
      screen.getByRole("button", { name: "Svara Test Avsändare" }),
    );
    expect(
      screen.getByRole("textbox", { name: /Det här blir ett mejl till/ }),
    ).toBeVisible();
    expect(screen.getByText("Test Avsändare")).toHaveAttribute(
      "data-tyck-till",
      "dolj",
    );
    send("Vilket år?");
    await waitFor(() =>
      expect(askBreeder).toHaveBeenCalledWith(
        12,
        "Vilket år?",
        "prod",
        null,
        "avsandaren",
        null,
        null,
        null,
      ),
    );
  });

  it("asks the holder of the breeder's herd, which the handler may change", async () => {
    ask(null, "G2");
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    expect(screen.queryByRole("radio")).toBeNull(); // no managers to choose
    const herd = screen.getByRole("textbox", {
      name: "Besättningen som ska få frågan",
    });
    expect(herd).toHaveValue("G2");
    expect(
      screen.getByRole("textbox", {
        name: /ett mejl till innehavaren av G2 ?\./, // jsdom puts a space around the span
      }),
    ).toBeVisible();
    fireEvent.change(herd, { target: { value: " m3 " } });
    expect(
      screen.getByRole("textbox", {
        name: /ett mejl till innehavaren av M3 ?\./,
      }),
    ).toBeVisible();
    // A screen reader's name for the form never repeats the code it no longer asks.
    expect(
      screen.getByRole("form", { name: "Fråga någon annan" }),
    ).toBeInTheDocument();
    send("Vilken färg?");
    await waitFor(() =>
      expect(askBreeder).toHaveBeenCalledWith(
        12,
        "Vilken färg?",
        "prod",
        null,
        "innehavaren",
        "M3",
        null,
        null,
      ),
    );
  });

  it("says which certificate the breeder is asked to correct (#832)", async () => {
    render(<AskBreeder {...props(null, "G2")} newPaperFor={31} />);
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    send("Farfar är fel.");
    await waitFor(() =>
      expect(askBreeder.mock.lastCall?.slice(4)).toEqual([
        "innehavaren",
        "G2",
        null,
        31,
      ]),
    );
  });

  it("tells which rabbit it is when a certificate is to be corrected, also to a herd the handler typed (#870)", async () => {
    const onRefused = vi.fn();
    askBreeder.mockResolvedValueOnce({
      ok: false,
      problem: { status: 409, detail: "Mejlet är inte skickat." },
    });
    render(
      <AskBreeder
        {...props(null, "G2")}
        newPaperFor={31}
        held={{ rabbit: 7, onRefused }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Besättningen som ska få frågan" }),
      { target: { value: "G7" } },
    );
    send("Farfar är fel.");
    await waitFor(() =>
      expect(askBreeder.mock.lastCall?.slice(4)).toEqual([
        "innehavaren",
        "G7",
        7,
        31,
      ]),
    );
    await screen.findByText("Mejlet är inte skickat."); // in the letter, by the herd
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("follows the suggestion until the handler types, so a withdrawn one never goes", () => {
    const { rerender } = ask(null, "G2");
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    // The document became a yearly form: the API no longer suggests G2.
    rerender(<AskBreeder {...props(null, null)} />);
    const herd = screen.getByRole("textbox", {
      name: "Besättningen som ska få frågan",
    });
    expect(herd).toHaveValue("");
    fireEvent.change(herd, { target: { value: "G7" } });
    rerender(<AskBreeder {...props(null, "G2")} />);
    expect(herd).toHaveValue("G7"); // the handler's own choice stays
  });

  it("lets the handler choose the herd when the breeder cannot be told, and asks the genebank's managers", async () => {
    ask(null, null, true);
    fireEvent.click(screen.getByRole("button", { name: "Fråga någon" }));
    expect(
      screen.getByRole("textbox", { name: "Besättningen som ska få frågan" }),
    ).toHaveValue("");
    expect(screen.getByText("Din fråga")).toBeVisible();
    fireEvent.click(
      screen.getByRole("radio", { name: "Genbankens andra genbanksansvariga" }),
    );
    expect(
      screen.queryByRole("textbox", { name: "Besättningen som ska få frågan" }),
    ).toBeNull();
    send("Godkänns färgen?");
    await waitFor(() =>
      expect(askBreeder).toHaveBeenCalledWith(
        12,
        "Godkänns färgen?",
        "prod",
        null,
        "genbanksansvarig",
        null,
        null,
        null,
      ),
    );
  });
});

describe("Välj besättning", () => {
  it("shows the herd chosen and saves only another", () => {
    render(
      <ChooseHerd
        itemId={12}
        current="G1"
        choices={[
          { herd: "G1", genebank_id: 1, suggested: false },
          { herd: "M3", genebank_id: 2, suggested: true },
        ]}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Byt besättning" }),
    ).toHaveValue("G1");
    expect(
      screen.getByRole("button", { name: "Spara besättning" }),
    ).toBeDisabled();
  });

  it("preselects the herd the certificates point to and saves the one chosen", async () => {
    chooseHerd.mockResolvedValue({
      ok: false,
      problem: {
        status: 403,
        detail: "Du arbetar inte i besättningens genbank.",
      },
    });
    render(
      <ChooseHerd
        itemId={12}
        current={null}
        choices={[
          { herd: "G1", genebank_id: 1, suggested: false },
          { herd: "M3", genebank_id: 2, suggested: true },
        ]}
      />,
    );
    expect(screen.getByRole("combobox")).toHaveValue("M3");
    expect(
      screen.getByRole("option", { name: "M3 (enligt intygen)" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Spara besättning" }));
    await waitFor(() =>
      expect(chooseHerd).toHaveBeenCalledWith(12, "M3", "prod"),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Du arbetar inte i besättningens genbank.",
    );
  });

  it("has nothing chosen without a suggestion", () => {
    render(
      <ChooseHerd
        itemId={12}
        current={null}
        choices={[
          { herd: "G1", genebank_id: 1, suggested: false },
          { herd: "M3", genebank_id: 2, suggested: false },
        ]}
      />,
    );
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(
      screen.getByRole("button", { name: "Spara besättning" }),
    ).toBeDisabled();
  });
});

describe("AskBreeder: the buttons", () => {
  it("keeps an address out of the button and explains both", () => {
    ask("greta@example.com", "G9002", true);
    expect(
      screen.getByRole("button", { name: "Svara avsändaren" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Vad gör Svara?" }),
    ).toHaveAccessibleDescription(
      "Ett mejl till den som skickade in. Svaret hamnar i ärendet.",
    );
    expect(
      screen.getByRole("button", { name: "Vad gör Fråga någon annan?" }),
    ).toHaveAccessibleDescription(/^Ett mejl till en uppfödare eller /);
  });
});

describe("a drafted question (#617)", () => {
  it("opens to the breeder with the text and no attachment, leaves the frame to the handler, and takes it off when it goes", () => {
    const onFrame = vi.fn();
    const onClose = vi.fn();
    const { unmount } = render(
      <AskBreeder
        {...props("Test Avsändare", "G9001")}
        onFrame={onFrame}
        draft={"Hej!\n- Farfar: på intyget A, i Stamboken B"}
        onClose={onClose}
      />,
    );
    expect(onFrame).not.toHaveBeenCalled(); // never turned on by itself
    expect(screen.getByRole("textbox", { name: /ett mejl till/ })).toHaveValue(
      "Hej!\n- Farfar: på intyget A, i Stamboken B",
    );
    expect(screen.getByLabelText("Besättningen som ska få frågan")).toHaveValue(
      "G9001",
    );
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    onFrame.mockClear();
    unmount(); // closed by its caller: no frame is left on the photo
    expect(onFrame).toHaveBeenLastCalledWith(false);
  });

  it("takes its frame off by the latest onFrame when it goes, so the next question does not get it", () => {
    const [first, latest] = [vi.fn(), vi.fn()];
    const { rerender, unmount } = render(
      <AskBreeder {...props("Greta Alm", null)} onFrame={first} />,
    );
    rerender(<AskBreeder {...props("Greta Alm", null)} onFrame={latest} />);
    unmount();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("follows the herd it is given", () => {
    const { rerender } = render(
      <AskBreeder {...props(null, "G9001")} draft="Hej!" />,
    );
    expect(screen.getByLabelText("Besättningen som ska få frågan")).toHaveValue(
      "G9001",
    );
    rerender(<AskBreeder {...props(null, "G9002")} draft="Hej!" />);
    expect(screen.getByLabelText("Besättningen som ska få frågan")).toHaveValue(
      "G9002",
    );
  });
});
