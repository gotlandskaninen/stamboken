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
  fireEvent.change(screen.getByRole("textbox", { name: /Svaret hamnar här/ }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
};

describe("Svara avsändaren, Fråga uppfödaren och Fråga genbanksansvarig", () => {
  it("replies to the sender and says who gets it before it goes", async () => {
    ask("Test Avsändare", null);
    expect(
      screen.queryByRole("button", { name: "Fråga genbanksansvarig" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Svara avsändaren" }));
    expect(
      screen.getByRole("textbox", { name: /Mejlet går till/ }),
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
      ),
    );
  });

  it("asks the holder of the breeder's herd, which the handler may change", async () => {
    ask(null, "G2");
    fireEvent.click(
      screen.getByRole("button", { name: "Fråga uppfödaren (G2)" }),
    );
    const herd = screen.getByRole("textbox", { name: "Besättning" });
    expect(herd).toHaveValue("G2");
    expect(
      screen.getByRole("textbox", {
        name: /Frågan går per mejl till innehavaren av G2 ?\./, // jsdom puts a space around the span
      }),
    ).toBeVisible();
    fireEvent.change(herd, { target: { value: " m3 " } });
    expect(
      screen.getByRole("textbox", {
        name: /Frågan går per mejl till innehavaren av M3 ?\./,
      }),
    ).toBeVisible();
    // A screen reader's name for the form never repeats the code it no longer asks.
    expect(
      screen.getByRole("form", { name: "Fråga uppfödaren" }),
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
      ),
    );
  });

  it("follows the suggestion until the handler types, so a withdrawn one never goes", () => {
    const { rerender } = ask(null, "G2");
    fireEvent.click(
      screen.getByRole("button", { name: "Fråga uppfödaren (G2)" }),
    );
    // The document became a yearly form: the API no longer suggests G2.
    rerender(<AskBreeder {...props(null, null)} />);
    const herd = screen.getByRole("textbox", { name: "Besättning" });
    expect(herd).toHaveValue("");
    fireEvent.change(herd, { target: { value: "G7" } });
    rerender(<AskBreeder {...props(null, "G2")} />);
    expect(herd).toHaveValue("G7"); // the handler's own choice stays
  });

  it("lets the handler choose the herd when the breeder cannot be told, and asks the genebank's managers", async () => {
    ask(null, null, true);
    fireEvent.click(screen.getByRole("button", { name: "Fråga uppfödaren" }));
    expect(screen.getByRole("textbox", { name: "Besättning" })).toHaveValue("");
    expect(
      screen.getByText(/Skriv besättningen som ska få frågan\./),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Fråga genbanksansvarig" }),
    );
    expect(screen.queryByRole("textbox", { name: "Besättning" })).toBeNull();
    send("Godkänns färgen?");
    await waitFor(() =>
      expect(askBreeder).toHaveBeenCalledWith(
        12,
        "Godkänns färgen?",
        "prod",
        null,
        "genbanksansvarig",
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

describe("AskBreeder: the explanations (#599)", () => {
  it("explains each mail button in the words the association approved", () => {
    ask("Per Provberg", "G9002", true);
    const tips: Record<string, string> = {
      "Svara avsändaren":
        "Ett mejl till den som skickade in. Svaret hamnar i ärendet.",
      "Fråga uppfödaren (G9002)":
        "Ett mejl till innehavaren av besättningen du väljer. Svaret hamnar i ärendet.",
      "Fråga genbanksansvarig":
        "Ett mejl till genbankens andra genbanksansvariga. Svaret hamnar i ärendet.",
    };
    for (const [name, tip] of Object.entries(tips)) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: `Vad gör ${name}?` }),
      ).toHaveAccessibleDescription(tip);
    }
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
    // starts without an attachment, also one another form had on (Codex 2026-12-19): never turned on by itself
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("textbox", { name: /Frågan går/ })).toHaveValue(
      "Hej!\n- Farfar: på intyget A, i Stamboken B",
    );
    expect(screen.getByLabelText("Besättning")).toHaveValue("G9001");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    onFrame.mockClear();
    unmount(); // closed by its caller: no frame is left on the photo
    expect(onFrame).toHaveBeenLastCalledWith(false);
  });

  it("follows the herd it is given", () => {
    const { rerender } = render(
      <AskBreeder {...props(null, "G9001")} draft="Hej!" />,
    );
    expect(screen.getByLabelText("Besättning")).toHaveValue("G9001");
    rerender(<AskBreeder {...props(null, "G9002")} draft="Hej!" />);
    expect(screen.getByLabelText("Besättning")).toHaveValue("G9002");
  });
});
