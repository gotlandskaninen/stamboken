import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { askBreeder } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask";
import { onPaper } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/letter";
import { PaperWaits } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/PaperWaits";
import type {
  InboxDocument,
  InboxEvent,
  ItemState,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { ModeProvider } from "@/lib/mode-context";

vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask", () => ({
  askBreeder: vi.fn(async () => ({ ok: true, data: {} })),
}));
// a date says its year only when that is another one
beforeEach(() => {
  vi.mocked(askBreeder).mockClear();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T12:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

type Waits = NonNullable<InboxDocument["paper_waits"]>;
const farfar = (advice: object) => ({
  registry: "G9003-2011 Gustav",
  status: "skiljer" as const,
  advice: { text: "Råd.", ...advice },
});
const COPIED = farfar({ kind: "skrivfel", same_as: "morfar" });
const SOLD: Waits = {
  event: 5,
  on_paper: {},
  settled: false,
  rows: { farfar: COPIED } as Waits["rows"],
  says: { farfar: "G9004-2011" },
  holder: "G9001",
  holder_mail: true,
  sold: { herd: "G9005", outside: false, mail: true },
};
const event = (id: number, kind: string, detail: object, mail?: object) =>
  ({
    id,
    at: `2027-01-0${id - 5}T10:00:00Z`,
    kind,
    user: null,
    detail,
    mail,
  }) as InboxEvent;
const ASKED = event(6, "fraga", {
  new_paper_for: 31,
  herd: "G9001",
  seen_paper: { event: 5, rows: { farfar: "G9003-2011 Gustav" } },
});
const TOLD = event(7, "fraga", {
  new_paper_for: 31,
  herd: "G9005",
  paper_letter: "vanta",
});
const ANSWER = event(9, "svar", { question: 6 });
const CORRECTS = event(10, "fraga", {
  new_paper_for: 31,
  herd: "G9005",
  paper_letter: "ratta",
});

describe("the letters about a sold rabbit's certificate (#879)", () => {
  const show = (
    waits: Partial<Waits> = {},
    events: InboxEvent[] = [],
    state: ItemState = "tagen",
    { documents, ...doc }: Partial<InboxDocument> & { documents?: object } = {},
  ) => {
    const ask = vi.fn(
      (
        text: string,
        herd: string | null,
        _done: () => void,
        letter?: string,
      ) => (
        <textarea
          data-testid="ask"
          data-herd={herd}
          data-letter={letter}
          readOnly
          value={text}
        />
      ),
    );
    render(
      <ModeProvider mode="prod">
        <PaperWaits
          item={{
            id: 12,
            state,
            events,
            assigned_to: { id: 1, name: "Hanna Handläggare" },
            documents: documents as InboxDocument[] | undefined,
          }}
          doc={
            {
              id: 31,
              individual: "G9001-2511",
              paper_waits: { ...SOLD, ...waits },
              ...doc,
            } as never
          }
          asked={events.length > 0}
          pending={false}
          ask={ask}
          onCompare={vi.fn()}
        />
      </ModeProvider>,
    );
  };
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const letter = () => screen.getByTestId("ask") as HTMLTextAreaElement;
  const part = (name: string) =>
    within(screen.getByRole("heading", { name }).closest("section")!);

  it("asks the breeder what is right, and tells the one who has the paper to wait", () => {
    show();
    expect(
      screen.getByText(/Kaninen är såld, så köparen har originalet\./),
    ).toBeVisible();
    click("Fråga uppfödaren vad som är rätt");
    expect(letter().dataset).toMatchObject({ herd: "G9001" });
    expect(letter().dataset.letter).toBeUndefined();
    expect(letter().value).toBe(
      `Hej! Pappersintyget för G9001-2511 och Stamboken säger olika:
- Farfar: på intyget står G9004-2011, samma kanin som morfar. I Stamboken är farfar G9003-2011 Gustav. Numret är troligen avskrivet från fel ruta.

Vad är rätt? Titta gärna på ditt eget blad av intyget och svara på det här mejlet.
Kaninen är såld, så köparen har originalet. Du behöver inte rätta något själv. Vi ber köparen rätta originalet när vi vet vad som är rätt.`,
    );
    cleanup();
    show();
    click("Skriv att intyget är fel");
    expect(letter().dataset).toMatchObject({ herd: "G9005", letter: "vanta" });
    expect(letter().value).toBe(
      `Hej! Du har kaninen G9001-2511. Något på pappersintyget stämmer inte med Stamboken:
- Farfar: på intyget står G9004-2011. I Stamboken är farfar G9003-2011 Gustav.

Vi frågar uppfödaren vad som är rätt. Vänta med att rätta intyget. Vi mejlar dig när vi vet.
Spara originalet så länge. Du behöver bara svara om du inte har det.`,
    );
  });

  it("asks who the father is, and what is right in the other rows", () => {
    const rows = { farfar: farfar({ kind: "foralder" }) };
    show({ rows: rows as Waits["rows"] });
    click("Fråga uppfödaren vad som är rätt");
    expect(letter().value).toContain(
      "\n\nVem är far till kaninen? Svara på det här mejlet med hans nummer.\nKaninen är såld",
    );
    cleanup();
    show({
      rows: {
        ...rows,
        birth_date: { registry: "2025-03-02", status: "skiljer" },
      } as Waits["rows"],
      says: { ...SOLD.says, birth_date: "2025-03-01" },
    });
    click("Fråga uppfödaren vad som är rätt");
    expect(letter().value).toContain(
      "- Födelsedatum: på intyget står 2025-03-01. I Stamboken står 2025-03-02.",
    );
    expect(letter().value).toContain(
      "med hans nummer.\nVad är rätt på de andra raderna? Titta gärna",
    );
  });

  it("offers what to correct once the breeder has answered, or the handler works on", () => {
    show({}, [ASKED, TOLD], "vantar_uppfodare");
    expect(
      part("1. Uppfödaren, G9001").getByText("Fick frågan 1 januari."),
    ).toBeVisible();
    const has = () => part("2. Den som har kaninen, G9005");
    expect(
      has().getByText("Fick veta 2 januari att intyget är fel."),
    ).toBeVisible();
    expect(has().queryByRole("button")).toBeNull();
    cleanup();
    for (const events of [
      [ASKED, TOLD, ANSWER],
      [ASKED, TOLD], // phoned, and the case is "tagen" again
    ]) {
      show({}, events);
      click("Skriv vad som ska rättas");
      expect(letter().dataset).toMatchObject({
        herd: "G9005",
        letter: "ratta",
      });
      expect(letter().value).toBe(
        `Hej! Nu vet vi vad som ska stå på pappersintyget för G9001-2511:
- Farfar: ändra G9004-2011 till G9003-2011 Gustav.

Rätta originalet: stryk eller måla över det som är fel och skriv det rätta på samma papper. Svara på det här mejlet med ett foto av hela intyget.`,
      );
      cleanup();
    }
    show({}, [ASKED, TOLD, ANSWER, CORRECTS], "vantar_uppfodare");
    expect(
      part("1. Uppfödaren, G9001").getByText(
        "Svarade 4 januari. Läs svaret ovanför.",
      ),
    ).toBeVisible();
    expect(
      has().getByText("Fick veta 5 januari vad som ska rättas."),
    ).toBeVisible();
  });

  it("counts no letter that did not arrive, nor one about an earlier fault", () => {
    const bounced = { ...ASKED, mail: { status: "bounced" } } as InboxEvent;
    show({ event: 8 }, [bounced, TOLD]);
    expect(screen.queryByText(/Fick/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Skriv att intyget är fel" }),
    ).toBeVisible();
  });

  it("credits no one with a letter to another: the rabbit is sold again (#879)", () => {
    show(
      { sold: { herd: "G9006", outside: false, mail: true } },
      [ASKED, TOLD],
      "vantar_uppfodare",
    );
    const has = part("2. Den som har kaninen, G9006");
    expect(has.queryByText(/Fick veta/)).toBeNull();
    expect(
      has.getByRole("button", { name: "Skriv att intyget är fel" }),
    ).toBeVisible();
  });

  it("never asks the one who is to correct it to wait, and can write again", () => {
    // the breeder was phoned, so no answer is in the case, and it waits for the one who corrects
    show({}, [ASKED, CORRECTS], "vantar_uppfodare");
    expect(
      screen.queryByRole("button", { name: "Skriv att intyget är fel" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Skriv vad som ska rättas" }),
    ).toBeVisible();
  });

  it("knows the breeder's answer when the next photo is wrong too", () => {
    const events = [ASKED, TOLD, ANSWER].map((e) => ({
      ...e,
      detail: {
        ...e.detail,
        ...(e.detail?.new_paper_for ? { new_paper_for: 30 } : {}),
      },
    })) as InboxEvent[];
    const documents = (individual: string) => ({
      documents: [{ id: 30, individual }],
    });
    show({ event: 11 }, events, "tagen", documents("G9001-2511"));
    expect(
      screen.getByRole("button", { name: "Skriv vad som ska rättas" }),
    ).toBeVisible();
    cleanup();
    show({ event: 11 }, events, "tagen", documents("G9001-2512"));
    expect(
      screen.queryByRole("button", { name: "Skriv vad som ska rättas" }),
    ).toBeNull();
  });

  it("asks the breeder again about a row that was not in the first letter", () => {
    const rows = { farfar: COPIED, mormor: farfar({}) } as Waits["rows"];
    show({ rows, says: { farfar: "G9004-2011", mormor: "G9004-2012" } }, [
      ASKED,
      ANSWER,
    ]);
    expect(
      screen.getByRole("button", { name: "Fråga uppfödaren vad som är rätt" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Skriv vad som ska rättas" }),
    ).toBeNull();
  });

  it("asks one who may have corrected a right certificate to change it back", () => {
    show({ settled: true, rows: {}, says: {} }, [], "tagen", {
      holder_told: {
        herd: "G9005",
        letter: "ratta",
        mail: true,
        at: "2027-01-05T10:00:00Z",
      },
    });
    click("Skriv att intyget är rätt");
    expect(letter().value).toMatch(
      /^Hej! Pappersintyget för G9001-2511 var rätt från början\.[^]*Har du redan ändrat det: skriv tillbaka det som stod där först\./,
    );
  });

  it("gives no value where Stamboken has none", () => {
    for (const registry of ["finns inte", null]) {
      show(
        { rows: { farfar: { registry, status: "skiljer" } } as Waits["rows"] },
        [ASKED, ANSWER],
      );
      click("Skriv vad som ska rättas");
      expect(letter().value).toContain("\n- Farfar: stryk G9004-2011.\n");
      cleanup();
    }
  });

  it("leaves a buyer outside the association to the one who sold it", () => {
    const outside = (herd: string) =>
      show({ sold: { herd, outside: true, mail: false } });
    outside("G9001");
    click("Fråga uppfödaren vad som är rätt");
    expect(letter().value).toMatch(
      /Är intyget fel: be köparen rätta originalet och skicka ett foto till oss\.$/,
    );
    expect(screen.getByText(/Brevet till uppfödaren/)).toBeVisible();
    cleanup();
    outside("G9003");
    click("Fråga uppfödaren vad som är rätt");
    expect(letter().value).toMatch(
      /köparen har originalet\. Du behöver inte rätta något själv\.$/,
    );
    expect(
      screen.getByText(
        /Be den som sålde den senast, G9003, att kontakta köparen\./,
      ),
    ).toBeVisible();
    expect(
      screen.getAllByRole("button", { name: /^(Skriv|Fråga)/ }),
    ).toHaveLength(1);
  });

  it("tells the one who waits that the certificate was right", () => {
    const told = { herd: "G9005", letter: "vanta" as const, mail: true };
    const right = { settled: true, rows: {}, says: {} };
    show(right, [], "tagen", {
      holder_told: { ...told, at: "2027-01-02T10:00:00Z" },
    });
    click("Skriv att intyget är rätt");
    expect(letter().dataset).toMatchObject({ herd: "G9005", letter: "klart" });
    expect(letter().value).toBe(
      "Hej! Uppfödaren har svarat: pappersintyget för G9001-2511 är rätt. Vi har rättat Stamboken i stället. Du behöver inte göra något.",
    );
    cleanup();
    show(right, [ASKED, ANSWER]); // nobody waits
    expect(
      screen.queryByRole("button", { name: "Skriv att intyget är rätt" }),
    ).toBeNull();
  });

  it("prints the letter with where to answer, and notes it (#850)", async () => {
    show({ holder_mail: false });
    const breeder = part("1. Uppfödaren, G9001");
    expect(
      breeder.getByText(
        "Har ingen e-post i matrikeln. Ring, eller skriv ut brevet och posta det.",
      ),
    ).toBeVisible();
    click("Skriv ut brevet");
    const page = { document: document.implementation.createHTMLDocument() };
    const print = vi.fn();
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(Object.assign(page, { print }) as unknown as Window);
    click("Skriv ut");
    expect(breeder.getByRole("alert")).toHaveTextContent(
      "Skriv ditt telefonnummer eller din adress",
    );
    expect(open).not.toHaveBeenCalled();
    fireEvent.change(
      breeder.getByLabelText("Ditt telefonnummer eller din adress"),
      { target: { value: "070-000 00 00" } },
    );
    click("Skriv ut");
    expect(print).toHaveBeenCalledOnce();
    const printed = page.document.body.textContent;
    expect(printed).toContain("och ring eller skriv till mig.");
    expect(printed).toMatch(
      /Med vänlig hälsning\nHanna Handläggare\n070-000 00 00$/,
    );
    expect(printed).not.toContain("mejl");
    expect(askBreeder).not.toHaveBeenCalled();
    fireEvent.change(breeder.getByLabelText("Brevet"), {
      target: { value: "Hej! Som jag skrev det." },
    });
    click("Anteckna att du har hört av dig");
    await waitFor(() => expect(askBreeder).toHaveBeenCalledOnce());
    const [, kept, ...rest] = vi.mocked(askBreeder).mock.calls[0];
    expect(kept).toBe("Hej! Som jag skrev det."); // what was posted, without the phone number
    expect(rest.slice(1)).toEqual([
      null,
      "innehavaren",
      "G9001",
      null,
      31,
      {
        by_hand: true,
        seen_paper: { event: 5, rows: { farfar: "G9003-2011 Gustav" } },
      },
    ]);
    open.mockRestore();
  });

  it("does the same for a breeder who still has the rabbit (#850)", () => {
    show({ sold: null, holder_mail: false });
    click("Skriv ut brevet");
    expect(screen.getByLabelText("Brevet")).toHaveTextContent(
      /Skicka sedan ett nytt foto till mig\./,
    );
    expect(screen.queryByText(/Den som har kaninen/)).toBeNull();
  });
});

it("asks for no mail on paper", () => {
  expect(
    onPaper("Svara på det här mejlet med ett foto av hela intyget.", "H"),
  ).toBe(
    "Skicka sedan ett foto av hela intyget till mig.\n\nMed vänlig hälsning\nH",
  );
  expect(onPaper("Vänta. Vi mejlar dig när vi vet.", "H")).toContain(
    "Vi hör av oss när vi vet.",
  );
});
