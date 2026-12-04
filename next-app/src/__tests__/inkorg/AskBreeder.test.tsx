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

const ask = (replyTo: string | null, herd: string | null) =>
  render(
    <AskBreeder
      itemId={12}
      replyTo={replyTo}
      herd={herd}
      documentId={null}
      crop={null}
      turn={null}
      onFrame={() => {}}
    />,
  );

describe("Svara avsändaren och Fråga uppfödaren", () => {
  it("offers only whom a mail can reach, and says who gets it before it goes", async () => {
    ask("Test Avsändare", null);
    expect(
      screen.queryByRole("button", { name: "Fråga uppfödaren" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Svara avsändaren" }));
    expect(screen.getByText(/Mejlet går till Test Avsändare\./)).toBeVisible();
    askBreeder.mockResolvedValue({ ok: true, data: {} });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Vilket år?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() =>
      expect(askBreeder).toHaveBeenCalledWith(
        12,
        "Vilket år?",
        "prod",
        null,
        "avsandaren",
      ),
    );
  });

  it("asks the holder of the item's herd, and shows nothing when nobody can be mailed", () => {
    ask(null, "G1");
    fireEvent.click(screen.getByRole("button", { name: "Fråga uppfödaren" }));
    expect(
      screen.getByText(/Frågan går per mejl till innehavaren av G1\./),
    ).toBeVisible();
    cleanup();
    const { container } = ask(null, null);
    expect(container).toBeEmptyDOMElement();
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
