import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PaperWaits } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/PaperWaits";
import type { InboxDocument } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { ModeProvider } from "@/lib/mode-context";

afterEach(cleanup);

type Waits = NonNullable<InboxDocument["paper_waits"]>;
const farfar = (kind?: "skrivfel" | "foralder") => ({
  registry: "G9003-2011 Gustav",
  status: "skiljer" as const,
  ...(kind && { advice: { kind, text: "Råd om farfar." } }),
});
const WRONG: Waits = {
  event: 5,
  on_paper: {},
  settled: false,
  rows: { farfar: farfar("skrivfel") },
  says: { farfar: "G9004-2011" },
  holder: "G9001",
};
const LINE = "- Farfar: på intyget G9004-2011, i Stamboken G9003-2011 Gustav\n";

describe("a rabbit that waits for a corrected certificate (#870)", () => {
  const show = (waits: Waits, asked = false) => {
    const spies = {
      onCompare: vi.fn(),
      onDismiss: vi.fn(),
      onNext: vi.fn(),
      ask: vi.fn((text: string, herd: string | null) => (
        <textarea data-testid="ask" data-herd={herd} readOnly value={text} />
      )),
    };
    render(
      <ModeProvider mode="prod">
        <PaperWaits
          itemId={12}
          doc={
            { id: 31, individual: "G9001-2511", paper_waits: waits } as never
          }
          asked={asked}
          pending={false}
          {...spies}
        />
      </ModeProvider>,
    );
    return spies;
  };
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const letter = () => screen.getByTestId("ask") as HTMLTextAreaElement;

  it("says what differs and writes the letter for a corrected certificate", () => {
    const { onCompare, onDismiss } = show(WRONG);
    expect(
      screen.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Farfar: på intyget G9004-2011, i Stamboken G9003-2011 Gustav. Råd om farfar.",
    );
    click("Skriv till uppfödaren om ett rättat intyg");
    expect(letter().dataset.herd).toBe("G9001");
    expect(letter().value).toBe(
      "Hej! Pappersintyget för G9001-2511 har fel uppgifter och behöver rättas:\n" +
        LINE +
        "Rätta intyget och svara på det här mejlet med ett nytt foto av det rättade intyget.",
    );
    click("Jämför intyget igen");
    expect(onCompare).toHaveBeenCalledOnce();
    click("Avfärda fotot");
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("asks who the father is when he may be another", () => {
    show({ ...WRONG, rows: { farfar: farfar("foralder") } });
    click("Fråga uppfödaren vem som är far");
    expect(letter().value).toBe(
      "Hej! Pappersintyget för G9001-2511 och Stamboken skiljer sig åt:\n" +
        LINE +
        "Vem är far till kaninen? Svara på det här mejlet med hans nummer. Är något fel på intyget: rätta det och skicka med ett nytt foto.",
    );
  });

  const morfar = (kind: "skrivfel" | "foralder") => ({
    ...WRONG,
    rows: {
      farfar: farfar("foralder"),
      morfar: {
        registry: "G9001-2015 Sten",
        status: "skiljer" as const,
        advice: { kind, text: "Råd om morfar." },
      },
    },
    says: { farfar: "G9004-2011", morfar: "G9003-1912" },
  });
  const MORFAR =
    "- Morfar: på intyget G9003-1912, i Stamboken G9001-2015 Sten\n";

  it("asks for both in one letter when the father may be another and morfar is a slip", () => {
    show(morfar("skrivfel"));
    click("Skriv till uppfödaren om ett rättat intyg");
    expect(letter().value).toBe(
      "Hej! Pappersintyget för G9001-2511 har fel uppgifter och behöver rättas:\n" +
        MORFAR +
        "Rätta intyget och svara på det här mejlet med ett nytt foto av det rättade intyget.\n" +
        "Intyget och Stamboken skiljer sig också åt här:\n" +
        LINE +
        "Vem är far till kaninen? Svara på det här mejlet med hans nummer. Är något fel på intyget: rätta det och skicka med ett nytt foto.",
    );
  });

  it("asks for the father and the mother in one question", () => {
    show(morfar("foralder"));
    click("Fråga uppfödaren vem som är far och mor");
    expect(letter().value).toContain(
      LINE +
        MORFAR +
        "Vem är far och vem är mor till kaninen? Svara på det här mejlet med deras nummer.",
    );
  });

  it("writes to the herd that has the rabbit when that is not the breeder's", () => {
    show({ ...WRONG, holder: "G9005" });
    click("Skriv till den som har kaninen om ett rättat intyg");
    expect(letter().dataset.herd).toBe("G9005");
  });

  it("says that the breeder has been asked", () => {
    show(WRONG, true);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Uppfödaren är ombedd att rätta intyget.",
    );
  });

  it("asks for the number too when Stamboken's was chosen over the paper's", () => {
    show({ ...WRONG, says: { ...WRONG.says, paper_number: "G9001-2521" } });
    click("Skriv till uppfödaren om ett rättat intyg");
    expect(letter().value).toContain(
      `${LINE}- Individnummer: på intyget G9001-2521, i Stamboken G9001-2511\n`,
    );
  });

  it("does not say that the certificate agrees when the rows are not told", () => {
    show({ ...WRONG, rows: {}, says: {} });
    expect(
      screen.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /uppfödaren/ })).toBeNull();
  });

  it("asks for nothing once Stamboken says the same, or the rabbit has another certificate", () => {
    show({ ...WRONG, rows: {}, says: {}, settled: true });
    expect(
      screen.getByRole("heading", { name: "Intyget stämmer nu" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /uppfödaren/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Jämför intyget igen" }),
    ).toBeEnabled();
    cleanup();
    show({ ...WRONG, got: { number: "4711", digital: true } });
    expect(
      screen.getByText(/har digitalt intyg 4711 i Stamboken/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /uppfödaren/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Avfärda fotot" })).toBeEnabled();
  });
});
