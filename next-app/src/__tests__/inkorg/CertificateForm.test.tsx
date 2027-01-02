import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { cloneElement, useEffect } from "react";
import { clickInAct } from "../breeding/clickInAct";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";

// the search of Mor and Far asks the server action, never the store
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({
    currentData: undefined,
    isFetching: false,
  }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/forsaljning", () => ({
  createSaleRequest: vi.fn(),
  findSaleRabbit: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask", () => ({
  askBreeder: vi.fn(async () => ({ ok: true, data: {} })),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  reconcileDocument: vi.fn(async () => null),
  saveCertificate: vi.fn(),
  correctDocument: vi.fn(),
  tryCorrect: vi.fn(),
  trySave: vi.fn(async () => null),
  searchRabbits: vi.fn(async () => ({ items: [], total: 0 })),
}));

import {
  createSaleRequest,
  findSaleRabbit,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/forsaljning";
import { CertificateForm } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/CertificateForm";
import { AskBreeder } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/AskBreeder";
import { askBreeder } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask";
import {
  reconcileDocument,
  saveCertificate,
  correctDocument,
  tryCorrect,
  trySave,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";
import type {
  InboxDocument,
  Proposal,
  ReconciledRow,
  Reconciliation,
  RowStatus,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { litterTold } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(() => {
  cleanup();
  vi.mocked(saveCertificate).mockReset();
  vi.mocked(reconcileDocument).mockReset();
  vi.mocked(reconcileDocument).mockResolvedValue(null);
  vi.mocked(trySave).mockReset();
  vi.mocked(trySave).mockResolvedValue(null);
});

/** An untouched letter, as AskBreeder has it: it follows its draft, and closes when there is none any longer. */
function LetterStub({
  text,
  herd,
  onGone,
}: {
  text: string | null;
  herd: string | null;
  onGone: () => void;
}) {
  useEffect(() => {
    if (text === null) onGone();
  });
  return text === null ? null : (
    <textarea data-testid="ask" data-herd={herd} readOnly value={text} />
  );
}
const letterStub: NonNullable<
  React.ComponentProps<typeof CertificateForm>["askBreeder"]
> = (text, herd, onDone) => (
  <LetterStub text={text} herd={herd} onGone={() => onDone(true)} />
);

// A synthetic reading: the number read, the mother one character off, the
// father's branch against the registry, the birth date unreadable.
const PROPOSAL: Proposal = {
  fields: {
    paper_number: { value: "G9001-2511", source: "läst", read: "G9001 2511" },
    mother: { value: "G9001-2211", source: "härlett", read: "G9OO1 2211" },
    father: { value: null, source: "avviker", read: "G9002 2311" },
    birth_date: { value: null, source: "osäker", read: "10/5" },
    farfar: {
      value: null,
      source: "avviker",
      read: "G9003 2011",
      registry: "G9002-2011",
    },
  },
  checks: [
    { ok: true, text: "Intygsnumret är ledigt." },
    {
      ok: false,
      text: "Far: far- och morföräldrarna på intyget är inte registrets för G9002-2311.",
    },
  ],
};

const doc = (changes: Partial<InboxDocument> = {}): InboxDocument => ({
  id: 31,
  status: "ny",
  mime: "image/jpeg",
  warnings: [],
  duplicates: [],
  doc_type: "intyg",
  cert_format: null,
  rotation: 0,
  straighten: 0,
  mask_rects: null,
  copy_frame: null,
  frame_suggestion: null,
  waiting_for: null,
  interpretation_status: "klar",
  proposal: PROPOSAL,
  individual: null,
  has_copy: false,
  ...changes,
});

const form = (d: InboxDocument, onSaved = () => undefined) => (
  <CertificateForm
    itemId={12}
    doc={d}
    colors={["viltgrå"]}
    canSave
    onSaved={onSaved}
    onSkip={() => undefined}
  />
);
const show = (d: InboxDocument) => render(form(d));

// A rabbit in Stamboken: its number read but unsure, the paper's number and
// certificate read.
const FOUND: Proposal = {
  fields: {
    individual: { value: null, source: "osäker", read: "G9001 2411" },
    paper_number: { value: "G9001-2411", source: "läst", read: "G9001 2411" },
    paper_certificate: { value: "SYN-777", source: "läst", read: "SYN 777" },
  },
  checks: [],
};
const ANSWER: Reconciliation = {
  rows: {
    individual: { registry: null, status: "osaker" },
    paper_number: { registry: "G9001-2411", status: "stammer" },
    paper_certificate: { registry: "SYN-778", status: "skiljer" },
    name: { registry: "Elsa", status: "ingen" },
    sex: { registry: "female", status: "ingen" },
  },
  checks: [
    { ok: false, text: "G9001-2411 har redan intyg SYN-778 i Stamboken." },
  ],
};
// An answer with no row that differs: Spara is open (#617: it waits for an answer to the values typed).
const NO_DIFFERENCE: Reconciliation = { rows: {}, checks: [] };
const ALL_ROWS = [
  "Individnummer på pappret",
  "Intygsnummer",
  "Namn",
  "Kön",
  "Födelsedatum",
  "Färg",
  "Färganteckning",
  "Ögonfärg",
  "Klofärg",
  "Färg på buken",
  "Antal födda",
  "Levande efter 6 veckor",
  "Far",
  "Farfar",
  "Farmor",
  "Mor",
  "Morfar",
  "Mormor",
];

// The question about a row that differs, with its answers (#809)
const CHANGE = "Intyget stämmer: ändra i Stamboken";
// each says what Stamboken has too: "Intyget är fel: rätt är 5"
const WRONG = /^Intyget är fel/;
const MISREAD = /^(Fotot lästes|Insändaren skrev) fel: på intyget står/;
const UNSURE = "Vet inte: fråga uppfödaren";
const TELL = "Skriv till den som har kaninen att pappret behöver rättas";
// A row of the certificate, in either part (#787)
const rowOf = (label: string) =>
  document.querySelector<HTMLElement>(`[data-row="${label}"]`)!;
/** Opens a row of the first part, closed or settled, so that what it asks is in the page. */
const openRow = (label: string) => {
  const row = rowOf(label);
  if (!row) return;
  if (row.tagName === "BUTTON") fireEvent.click(row);
  else {
    const change = within(row).queryByRole("button", {
      name: `Ändra ${label}`,
    });
    if (change) fireEvent.click(change);
  }
};
/** A row with what it asks and offers in the page: the first part shows one at a time. */
const opened = (label: string) => {
  openRow(label);
  return rowOf(label);
};
const question = (row: string) => {
  const found = () =>
    document.querySelector<HTMLElement>(`[data-row="${row}"][data-question]`);
  if (found()) openRow(row);
  return found();
};
/** What the question about a row says of the paper and of Stamboken. */
const values = (row: string) => {
  const open = question(row)!;
  const said = open.querySelector<HTMLElement>("[data-said]");
  const paper = said
    ? `${said.dataset.said === "read" ? "Tolkningen av fotot läste" : "I avskriften står"}: ${said.querySelector("strong")!.textContent}`
    : ([...open.querySelectorAll("p")].find((p) =>
        p.textContent!.startsWith("På intyget står:"),
      )?.textContent ??
      // not repeated when the reading's own box says the same
      `På intyget står: ${open.querySelector('[data-who="bt"] strong')?.textContent}`);
  return [
    paper,
    `I Stamboken står: ${open.querySelector('[data-who="sb"] strong')?.textContent}`,
  ];
};
/** An answer: a button that is pressed once chosen. */
const radio = (name: string | RegExp, row?: string): HTMLElement => {
  const within_ = (label: string) =>
    within(question(label)!).queryByRole("button", { name });
  if (row) return within_(row)!;
  const now = screen.queryByRole("button", { name });
  if (now) return now;
  for (const el of document.querySelectorAll("[data-question]")) {
    const hit = within_(el.getAttribute("data-row")!);
    if (hit) return hit;
  }
  return null!;
};
const pick = (name: string | RegExp, row?: string) =>
  fireEvent.click(radio(name, row));
/** Vet inte, and the letter opened. */
const askNow = () => {
  pick(UNSURE);
  fireEvent.click(
    screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
  );
};

const registryOf = (label: string) =>
  opened(label).querySelector('[data-label="I Stamboken"], [data-who="sb"]');
/** The field of a row; in the first part it may have to be asked for. */
const input = (label: string) => {
  if (!screen.queryByLabelText(label) && rowOf(label)) {
    openRow(label);
    const own = within(rowOf(label)).queryByRole("button", {
      name: /(skriv|Skriv|välj) själv$/,
    });
    if (own) fireEvent.click(own);
  }
  return screen.getByLabelText(label);
};
const type = (label: string, value: string) =>
  fireEvent.change(input(label), { target: { value } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Spara opens once what was typed is compared (#787). */
const ready = () =>
  waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeEnabled(),
  );
/** What a new rabbit's paper also has, and Spara asks for (Jonas 2026-11-27). */
const fillPaper = () => {
  type("Kön", "female");
  type("Färg", "viltgrå");
  type("Antal födda", "5");
  type("Levande efter 6 veckor", "4");
};

describe("CertificateForm with the image reading's proposal", () => {
  it("prefills läst and härlett, leaves avviker and osäker empty", () => {
    show(doc());
    expect(input("Individnummer på pappret")).toHaveValue("G9001-2511");
    expect(input("Mor")).toHaveValue("G9001-2211");
    expect(input("Far")).toHaveValue("G9002-2311"); // only his father differs (#809)
    expect(screen.queryByLabelText("Farfar")).toBeNull(); // no field (#445)
    expect(input("Födelsedatum")).toHaveValue("");
    // an example number in an empty field reads as a value (Jonas 2026-12-06)
    for (const label of ["Individnummer på pappret", "Mor", "Far"])
      expect(input(label)).not.toHaveAttribute("placeholder");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    expect(input("Individnummer i Stamboken")).not.toHaveAttribute(
      "placeholder",
    );
  });

  it("says why a photo too small was not read, and that Tolka igen reads it", () => {
    const small = doc({ proposal: null, interpretation_status: "for_litet" });
    show(small);
    expect(
      screen.getByText(/för litet för att tolkas av sig självt/),
    ).toHaveTextContent("klicka Tolka igen");
    cleanup();
    // Someone who only reads the item gets the reason, not a button they lack.
    render(
      <CertificateForm
        itemId={12}
        doc={small}
        colors={[]}
        canSave={false}
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(
      screen.getByText(/för litet för att tolkas av sig självt/),
    ).not.toHaveTextContent("Tolka igen");
  });

  it("keeps the queue's compact look: Kön a menu, not the member's choices", () => {
    show(doc({ proposal: null, interpretation_status: "vantar" }));
    const form = input("Namn").closest("form")!;
    expect(form.className).not.toContain("memberFields");
    expect(screen.getByRole("combobox", { name: /^Kön/ })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Kön" })).toBeNull();
  });

  it("keeps the queue's hint for the count at 6 weeks: the queue asks for it", () => {
    show(doc({ proposal: null, interpretation_status: "vantar" }));
    expect(screen.getByText("Står inte alltid på intyget.")).toBeTruthy();
    expect(screen.queryByText(/lämna tomt/)).toBeNull();
  });

  it("shows a new rabbit's rows with what was read, grandparents under their parent", () => {
    show(doc());
    expect(screen.queryByLabelText("Individnummer i Stamboken")).toBeNull();
    const labels = [...document.querySelectorAll("[data-row]")].map((row) =>
      row.getAttribute("data-row"),
    );
    expect(labels).toEqual(ALL_ROWS); // nothing is raised before the answer
    expect(input("Far")).toHaveValue("G9002-2311"); // the reading's, in the field
    expect(opened("Farfar")).toHaveTextContent("G9003-2011");
    expect(rowOf("Farfar")).toHaveAttribute("data-grandparent", "true");
    expect(opened("Födelsedatum")).toHaveTextContent("10/5");
    expect(rowOf("Intygsnummer")).not.toHaveTextContent("bildtolkningen läste");
  });

  it("tabs from Far to Mor, as on the certificate (#728)", () => {
    show(doc());
    const fields = Array.from(document.querySelectorAll("input, select"));
    const after = fields.slice(fields.indexOf(input("Far")) + 1);
    expect(after).toContain(input("Mor")); // no grandparent has a field
  });

  it("lists the checks of what is typed, with the note to compare with the photo", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {},
      checks: [
        { ok: true, text: "Intygsnumret är ledigt." },
        { ok: false, text: "Far saknas." },
      ],
    });
    show(doc());
    const checks = await screen.findByRole("list", { name: "Kontroller" });
    const lines = within(checks).getAllByRole("listitem");
    expect(lines.map((li) => li.getAttribute("data-ok"))).toEqual([
      "true",
      "false",
    ]);
    expect(checks).toHaveTextContent("Far saknas.");
    expect(checks).not.toHaveTextContent("far- och morföräldrarna"); // the stored reading's
    expect(screen.getByText(/Jämför varje rad med fotot/)).toBeInTheDocument();
    expect(screen.queryByText(/räknas inte om/)).toBeNull();
  });

  it("opens on the paper certificate when the rabbit is in Stamboken", () => {
    const found: Proposal = {
      fields: { individual: { value: "G9001-2411", source: "läst" } },
      checks: [
        { ok: true, text: "G9001-2411 finns redan med digitalt intyg." },
      ],
    };
    show(doc({ proposal: found }));
    expect(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(input("Individnummer i Stamboken")).toHaveValue("G9001-2411");
  });

  it("while the photo is read, or when it failed, the form is empty", () => {
    show(doc({ interpretation_status: "vantar", proposal: null }));
    expect(screen.getByText(/Fotot tolkas/)).toBeInTheDocument();
    expect(input("Individnummer på pappret")).toHaveValue("");
    cleanup();
    show(doc({ interpretation_status: "misslyckad" }));
    expect(screen.getByText(/Fotot gick inte att tolka/)).toBeInTheDocument();
    expect(input("Mor")).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Kontroller" })).toBeNull();
  });
});

describe("CertificateForm when the reading finishes while it is open", () => {
  const reading = () =>
    doc({ interpretation_status: "vantar", proposal: null });

  it("never replaces what the handler typed: it offers the reading", () => {
    const { rerender } = show(reading());
    type("Individnummer på pappret", "G9001-9999");
    rerender(form(doc()));
    expect(input("Individnummer på pappret")).toHaveValue("G9001-9999");
    expect(
      screen.getByText(/Bildtolkningen har läst fotot/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fyll i det inlästa" }));
    expect(input("Individnummer på pappret")).toHaveValue("G9001-9999");
    expect(input("Mor")).not.toHaveValue(""); // what no one has typed is filled in
    expect(screen.queryByText(/Bildtolkningen har läst fotot/)).toBeNull();
  });

  it("shows the image reading's explanation while the form is still empty (#808)", () => {
    const text = "Kullen har en annan mor än intyget.";
    const proposal = {
      ...PROPOSAL,
      checks: [{ ok: false, text, explains: true }],
    };
    show(doc({ proposal }));
    const list = screen.getByRole("list", {
      name: "Bildtolkningen, kontrollera mot fotot",
    });
    expect(list).toHaveTextContent(text);
    type("Individnummer på pappret", "G9001-2514");
    expect(
      screen.queryByRole("list", {
        name: "Bildtolkningen, kontrollera mot fotot",
      }),
    ).toBeNull();
  });

  it("fills an untouched form with the reading at once", () => {
    const { rerender } = show(reading());
    rerender(form(doc()));
    expect(input("Individnummer på pappret")).toHaveValue("G9001-2511");
    expect(screen.queryByText(/Bildtolkningen har läst fotot/)).toBeNull();
  });
});

describe("CertificateForm's table for a new rabbit", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the grandparents as read with the rest, and a near match fills the father", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        father: {
          registry: "finns inte",
          status: "skiljer",
          note: "finns inte i registret",
          near: [
            { number: "G9002-2311", name: "Max", sex: "male" },
            { number: "G9003-2311", name: "Max", sex: "male" },
          ],
        },
      },
      checks: [],
    });
    show(doc());
    type("Far", "G9000-2311");
    await wait(250);
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({
        mode: "ny_kanin",
        father: "G9000-2311",
        farfar: "G9003-2011", // read, and compared without a field
        mother: "G9001-2211",
      }),
      "prod",
    );
    expect(
      within(opened("Far")).getByText("finns inte i registret"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "G9003-2311 Max (hane)" }),
    );
    expect(input("Far")).toHaveValue("G9003-2311");
  });

  describe("tells the photo which row is worked on (#834)", () => {
    const UNSURE = {
      paper_number: { registry: null, status: "osaker" },
      father: { registry: "finns inte", status: "skiljer" },
      mother: { registry: "finns inte", status: "skiljer" },
    } as const;
    const answers = (rows: object) =>
      vi.mocked(reconcileDocument).mockResolvedValue({ rows, checks: [] });
    const onRow = vi.fn();
    const begin = async (rows: object) => {
      onRow.mockClear();
      answers(rows);
      const shown = render(
        <CertificateForm
          itemId={12}
          doc={doc()}
          colors={["viltgrå"]}
          canSave
          onSaved={() => undefined}
          onSkip={() => undefined}
          onRow={onRow}
        />,
      );
      await wait(250);
      return shown;
    };
    const row = () => onRow.mock.lastCall![0];

    it("the open one, then the one with the focus until another has it", async () => {
      const { unmount } = await begin(UNSURE);
      expect(row()).toBe("paper_number");
      fireEvent.focus(input("Namn"));
      expect(row()).toBe("name");
      fireEvent.blur(input("Namn")); // a click on the photo
      expect(row()).toBe("name");
      fireEvent.focus(
        screen.getByRole("region", {
          name: "Att avgöra: Individnummer på pappret",
        }),
      );
      expect(row()).toBe("paper_number");
      opened("Far");
      expect(row()).toBe("father");
      unmount();
      expect(row()).toBeNull();
    });

    it("an answer that comes while another row is read does not take it away", async () => {
      await begin({ paper_number: UNSURE.paper_number });
      answers({ father: UNSURE.father }); // the number is settled, and the father opens
      type("Namn", "Runa");
      fireEvent.focus(input("Namn"));
      fireEvent.blur(input("Namn"));
      onRow.mockClear();
      await wait(250);
      expect(
        screen.getByRole("region", { name: "Att avgöra: Far" }),
      ).toBeVisible();
      expect(onRow).not.toHaveBeenCalled();
    });

    it("Klar goes straight to the next, past one that was left open before it", async () => {
      await begin(UNSURE);
      const far = opened("Far");
      onRow.mockClear();
      fireEvent.click(within(far).getByRole("button", { name: /^Klar/ }));
      expect(onRow.mock.calls.flat()).not.toContain("paper_number");
      expect(row()).toBe("mother");
    });
  });

  it("says what each green row was checked against, never a bare stämmer", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        paper_number: {
          registry: "Stamboken ger G9001-2511",
          status: "stammer",
          note: "passar kullen",
        },
        paper_certificate: {
          registry: "ledigt",
          status: "stammer",
          note: "ledigt",
        },
        mother: {
          registry: "G9001-2211 Mira",
          status: "stammer",
          note: "finns i registret",
        },
        morfar: {
          registry: "G9004-2011",
          status: "stammer",
          note: "stämmer med registret",
        },
      },
      checks: [],
    });
    show(doc());
    await wait(250);
    const paper = within(opened("Individnummer på pappret"));
    expect(paper.getByText("passar kullen")).toBeTruthy();
    expect(registryOf("Individnummer på pappret")).toHaveTextContent(
      "Stamboken ger G9001-2511",
    );
    expect(within(opened("Mor")).getByText("finns i registret")).toBeTruthy();
    expect(
      within(opened("Morfar")).getByText("stämmer med registret"),
    ).toBeTruthy();
    expect(screen.queryByText("stämmer")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Vad färgerna betyder" }),
    ).toBeInTheDocument(); // the colours' legend, also in a narrow pane
    expect(input("Färg")).toHaveAttribute("aria-invalid", "false"); // empty and required, not yet an error
  });

  it("tries the save once nothing is left, and says above Spara what it writes", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({
      plan: ["Kaninen registreras som G9001-2511 med pappersintyg P-1."],
      refused: false,
    });
    show(doc());
    await wait(250);
    expect(trySave).not.toHaveBeenCalled(); // mandatory rows still empty
    expect(screen.queryByRole("region", { name: "När du sparar" })).toBeNull();
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    expect(trySave).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({
        action: "ny_kanin",
        father: "G9002-2311",
        litter_size: 5,
        litter_size6w: 4,
      }),
      "prod",
    );
    const plan = screen.getByRole("region", { name: "När du sparar" });
    expect(plan).toHaveTextContent(
      "Kaninen registreras som G9001-2511 med pappersintyg P-1.",
    );
    expect(plan).not.toHaveAttribute("data-state");
  });

  const complete = () => {
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
  };
  const MARKS = {
    litter: 5,
    count: 1,
    alive: 4,
    rows: null,
    text: "1 unge i kullistan markeras som död, så att kullen har 4 levande efter 6 veckor.",
  };

  it("sends back the kits När du sparar told it marks as dead (#931)", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({
      plan: [MARKS.text],
      refused: false,
      mark_dead: MARKS,
    });
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "mark_dead_changed",
        detail: "Kullistan har ändrats.",
        extensions: { mark_dead: { ...MARKS, count: 2, text: "2 ungar…" } },
      },
    });
    show(doc());
    complete();
    await wait(250);
    expect(screen.queryByRole("group", { name: /död/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      mark_dead: { litter: 5, count: 1, alive: 4 },
    });
    expect(
      screen.getByText(
        /^2 ungar… Inget är sparat än\. Läs under När du sparar/,
      ),
    ).toBeInTheDocument();
  });

  it("asks which kit is dead when they can be told apart, and waits for the answer (#931)", async () => {
    const rows = [2, 3].map((n) => ({
      id: 70 + n,
      name: `Unge ${n}`,
      text: `Unge ${n}: hona`,
    }));
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({
      plan: [],
      refused: true,
      problem: { title: "roster_alive_exceeds_6w", detail: "…" },
      mark_dead: { ...MARKS, rows, text: "Välj vilken unge som är död." },
    });
    show(doc());
    complete();
    await wait(250);
    const save = screen.getByRole("button", { name: "Spara och nästa" });
    expect(save).toBeDisabled();
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent("Svara först på vilken unge som är död.");
    const box = screen.getByRole("group", { name: "Vilken unge är död?" });
    expect(box).toHaveTextContent(
      "Kullistan har 5 levande ungar, men kullen hade 4 levande efter 6 veckor.",
    );
    const told = "Unge 3 i kullistan markeras som död.";
    vi.mocked(trySave).mockResolvedValue({
      plan: [told],
      refused: false,
      mark_dead: { ...MARKS, rows, text: told },
    });
    const third = within(box).getByRole("radio", { name: "Unge 3: hona" });
    fireEvent.click(third);
    await wait(250);
    expect(third).toBeChecked(); // the same box, so the focus stays in it
    const chosen = { mark_dead: { litter: 5, count: 1, alive: 4, rows: [73] } };
    expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject(chosen);
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent(told);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: { status: 500, title: "x", detail: "x" },
    });
    fireEvent.click(save);
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject(chosen);
  });

  it("keeps what it told of the kits when the trial stops at the number's dialog (#931)", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    const chooses = "När du sparar öppnas rutan där du väljer.";
    vi.mocked(trySave).mockResolvedValue({ plan: [chooses], refused: true });
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 422,
        title: "roster_alive_exceeds_6w",
        detail: "…",
        extensions: { mark_dead: MARKS },
      },
    });
    show(doc());
    complete();
    await wait(250);
    const save = screen.getByRole("button", { name: "Spara och nästa" });
    fireEvent.click(save);
    await wait(0);
    await wait(250);
    const plan = screen.getByRole("region", { name: "När du sparar" });
    expect(plan).toHaveTextContent(chooses);
    expect(plan).toHaveTextContent(MARKS.text);
    fireEvent.click(save);
    await wait(0);
    await wait(250);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      mark_dead: { litter: 5, count: 1, alive: 4 },
    });
    // told of another count: asked about anew, once the values are compared
    type("Levande efter 6 veckor", "3");
    expect(save).toBeDisabled();
    await wait(250);
    fireEvent.click(save);
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).not.toHaveProperty(
      "mark_dead",
    );
  });

  it("asks which kit is dead anew when the count has been changed and put back (#931)", async () => {
    const rows = [2, 3].map((n) => ({
      id: 70 + n,
      name: `Unge ${n}`,
      text: `Unge ${n}: hona`,
    }));
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockImplementation(async (_item, _doc, body) => ({
      plan: body.mark_dead ? ["Unge 3 i kullistan markeras som död."] : [],
      refused: !body.mark_dead,
      mark_dead: { ...MARKS, rows },
    }));
    show(doc());
    complete();
    await wait(250);
    const third = () => screen.getByRole("radio", { name: "Unge 3: hona" });
    fireEvent.click(third());
    await wait(250);
    expect(third()).toBeChecked();
    for (const count of ["3", "4"]) {
      type("Levande efter 6 veckor", count);
      await wait(250);
      expect(third()).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: "Spara och nästa" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("region", { name: "När du sparar" }),
      ).toHaveTextContent("Svara först på vilken unge som är död.");
    }
  });

  it("writes to the breeder when the handler does not know which kit is dead (#931)", async () => {
    const rows = [
      { id: 72, name: "Unge 2", text: "Unge 2 (G9001-2512): hona, gul" },
      { id: 73, name: "Unge 3", text: "Unge 3 (G9001-2513): hane, svart" },
    ];
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({
      plan: [],
      refused: true,
      mark_dead: { ...MARKS, rows, text: "Välj vilken unge som är död." },
    });
    const asked = vi.fn((text: string | null, herd: string | null) => (
      <p>{`${herd}: ${text}`}</p>
    ));
    render(
      <CertificateForm
        itemId={12}
        doc={doc()}
        colors={["viltgrå"]}
        canSave
        askBreeder={asked}
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    complete();
    await wait(250);
    const box = screen.getByRole("group", { name: "Vilken unge är död?" });
    const unsure = within(box).getByRole("radio", {
      name: "Vet inte: fråga uppfödaren",
    });
    fireEvent.click(unsure);
    await wait(250);
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent("Du har svarat Vet inte om vilken unge som är död.");
    fireEvent.click(
      within(box).getByRole("button", { name: "Skriv frågan till uppfödaren" }),
    );
    await wait(0);
    const [text, herd, , , about] = asked.mock.lastCall as unknown[];
    expect([herd, about]).toEqual(["G9001", "ask"]);
    expect(text).toBe(
      `Hej! Vi lägger in pappersintyget för G9001-2511 i Stamboken. Kullen hade 4 levande efter 6 veckor, men kullistan har 5 levande ungar.
Vilken av de här ungarna är död?
- Unge 2 (G9001-2512): hona, gul
- Unge 3 (G9001-2513): hane, svart
Svara på det här mejlet med ungens nummer. Lever alla: skriv det, så rättar vi antalet efter 6 veckor.`,
    );
    fireEvent.click(within(box).getByRole("radio", { name: /^Unge 3/ }));
    await wait(250);
    expect(unsure).not.toBeChecked();
    expect(asked.mock.lastCall?.[0]).toBeNull(); // the letter closes
  });

  it("words a refusal as Spara words it, and says when the trial failed", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValueOnce({
      plan: [],
      refused: true,
      problem: { title: "Bad Request", detail: "certificate_quota_exceeded" },
    });
    show(doc());
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    const plan = screen.getByRole("region", { name: "När du sparar" });
    expect(plan).toHaveTextContent(
      "Spara avvisas: Kullen har inga intyg kvar att ge (antal levande efter 6 veckor).",
    );
    expect(plan).toHaveAttribute("data-state", "refused");
    vi.mocked(trySave).mockResolvedValueOnce(null); // a 500 or a timeout
    type("Namn", "Testa");
    await wait(250);
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent("Stamboken kunde inte prova sparandet just nu.");
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveAttribute("data-state", "unknown"); // never the green of a plan
    expect(
      screen.queryByText("Jämförelsen med Stamboken misslyckades."),
    ).toBeNull(); // the table's answer stands
  });

  it("keeps the plan through a refused save that cut a trial short, then tries again", async () => {
    let pending: (answer: Reconciliation) => void = () => undefined;
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({
      plan: ["Kaninen registreras som G9001-2511 med pappersintyg P-1."],
      refused: false,
    });
    let refuse: (
      result: Awaited<ReturnType<typeof saveCertificate>>,
    ) => void = () => undefined;
    vi.mocked(saveCertificate).mockImplementationOnce(
      () => new Promise((result) => (refuse = result)),
    );
    show(doc());
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    expect(trySave).toHaveBeenCalledTimes(1);
    vi.mocked(reconcileDocument).mockImplementationOnce(
      () => new Promise((answer) => (pending = answer)),
    );
    type("Namn", "Testa");
    await wait(250); // the recompute waits on the table
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    expect(saveCertificate).toHaveBeenCalledTimes(1);
    const refused = { status: 400, title: "Ogiltig begäran", detail: "Nej." };
    try {
      await act(async () => pending({ rows: {}, checks: [] })); // while Spara saves: no trial
      expect(trySave).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => refuse({ ok: false, problem: refused })); // never leave the save pending
    }
    await wait(250);
    expect(trySave).toHaveBeenCalledTimes(2); // asked again once the save was refused
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toBeInTheDocument();
  });

  it("never tries values changed while the table was asked", async () => {
    let pending: (answer: Reconciliation) => void = () => undefined;
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({ plan: ["…"], refused: false });
    show(doc());
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    vi.mocked(reconcileDocument).mockImplementationOnce(
      () => new Promise((answer) => (pending = answer)),
    );
    await wait(250); // the complete form is asked, and the table waits
    type("Intygsnummer", ""); // emptied meanwhile
    await act(async () => pending({ rows: {}, checks: [] }));
    expect(trySave).not.toHaveBeenCalled();
    await wait(250);
    expect(trySave).not.toHaveBeenCalled(); // no longer complete
  });

  it("asks the trial again when Spara is refused, so no green plan stays beside the refusal", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave)
      .mockResolvedValueOnce({
        plan: ["Kaninen registreras som G9001-2511 med pappersintyg P-1."],
        refused: false,
      })
      .mockResolvedValueOnce({
        plan: [],
        refused: true,
        problem: { title: "Bad Request", detail: "certificate_quota_exceeded" },
      });
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 400,
        title: "Bad Request",
        detail: "certificate_quota_exceeded",
      },
    });
    show(doc());
    type("Intygsnummer", "P-1");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent("Kaninen registreras");
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    await wait(250);
    expect(trySave).toHaveBeenCalledTimes(2);
    const plan = screen.getByRole("region", { name: "När du sparar" });
    expect(plan).not.toHaveTextContent("Kaninen registreras");
    expect(plan).toHaveAttribute("data-state", "refused");
  });

  it("tries exactly the body Spara then sends", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({ plan: ["…"], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc());
    type("Intygsnummer", "P-1");
    type("Far", "g9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    const tried = vi.mocked(trySave).mock.lastCall?.[2];
    expect(tried).toEqual(vi.mocked(saveCertificate).mock.lastCall?.[2]);
    expect(tried).toMatchObject({ sex: "female", father: "G9002-2311" });
  });

  it("names the undo the view shows, in the trial and the save (#803)", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    vi.mocked(trySave).mockResolvedValue({ plan: ["…"], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc({ registration_undone: { id: 7, at: "2026-01-02", by: null } }));
    type("Intygsnummer", "P-1");
    type("Far", "g9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    expect(vi.mocked(trySave).mock.lastCall?.[2]).toHaveProperty(
      "seen_undo",
      7,
    );
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toHaveProperty(
      "seen_undo",
      7,
    );
  });

  it("a number already in the registry offers its rabbit, and the switch keeps the paper", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        paper_number: {
          registry: "finns redan: G9001-2411 Elsa",
          status: "skiljer",
          note: "finns redan i registret",
          existing: "G9001-2411",
        },
      },
      checks: [],
    });
    show(doc());
    type("Individnummer på pappret", "G9001-2411");
    await wait(250);
    expect(
      within(opened("Individnummer på pappret")).getByText(
        "finns redan i registret",
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Byt till kanin som finns" }),
    );
    expect(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(input("Individnummer i Stamboken")).toHaveValue("G9001-2411");
    expect(input("Individnummer på pappret")).toHaveValue("G9001-2411");
    // Back to a new rabbit, another number already there: the switch takes that one.
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        paper_number: {
          registry: "finns redan: G9001-2412 Ebbe",
          status: "skiljer",
          note: "finns redan i registret",
          existing: "G9001-2412",
        },
      },
      checks: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    type("Individnummer på pappret", "G9001-2412");
    await wait(250);
    fireEvent.click(
      screen.getByRole("button", { name: "Byt till kanin som finns" }),
    );
    expect(input("Individnummer i Stamboken")).toHaveValue("G9001-2412");
  });

  it("offers the genebank's spelling of a colour in another case", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: { color: { registry: "viltgrå", status: "skiljer" } },
      checks: [],
    });
    render(
      <CertificateForm
        itemId={12}
        doc={doc()}
        colors={[]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    type("Färg", "Viltgrå");
    await wait(250);
    fireEvent.click(screen.getByRole("button", { name: "Skriv viltgrå" }));
    expect(input("Färg")).toHaveValue("viltgrå");
  });

  it("a check on why farfar differs fills only rows with a field, and links the father's copy (#348)", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: { farfar: { registry: "G9003-2011", status: "skiljer" } },
      checks: [
        {
          ok: null,
          text: "Farfar och farmor på pappret är föräldrar till G9002-2311 Max. Menar du G9002-2311?",
          fill: { key: "father", value: "G9002-2311" },
        },
        {
          ok: null,
          text: "Farfar: troligen felskrivet eller felläst. Stamboken har G9003-2011.",
          fill: { key: "farfar", value: "G9003-2011" },
        },
        {
          ok: null,
          text: "Fars eget intyg finns som kopia på hans sida.",
          rabbit: "G9003-2311",
        },
      ],
    });
    show(doc());
    type("Far", "G9003-2311");
    await wait(250);
    const link = screen.getByRole("link", {
      name: "Öppna G9003-2311 i ny flik",
    });
    expect(link).toHaveAttribute("href", "/stamboken/individ/G9003-2311");
    expect(link).toHaveAttribute("target", "_blank"); // the typed form is not left
    expect(
      screen.queryByRole("button", { name: "Skriv G9003-2011" }),
    ).toBeNull(); // farfar has no field
    fireEvent.click(screen.getByRole("button", { name: "Skriv G9002-2311" }));
    expect(input("Far")).toHaveValue("G9002-2311");
  });

  it("sends a new rabbit's parents as the table matched them", async () => {
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc());
    type("Intygsnummer", "P-1");
    type("Mor", "g9001 2211");
    type("Far", "G9002 2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(600); // compared
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    expect(saveCertificate).toHaveBeenCalledWith(
      12,
      31,
      expect.objectContaining({ mother: "G9001-2211", father: "G9002-2311" }),
      "prod",
    );
  });

  it("Ta inläst fills a number normalised, and is not offered for a date it cannot take", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        father: { registry: null, status: "osaker" },
        birth_date: { registry: null, status: "osaker" },
      },
      checks: [],
    });
    show(doc());
    await wait(250);
    expect(within(opened("Födelsedatum")).getByText("osäker")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Ta inläst: Födelsedatum" }),
    ).toBeNull(); // "10/5" has no year
    opened("Far");
    fireEvent.click(screen.getByRole("button", { name: "Ta inläst: Far" }));
    expect(input("Far")).toHaveValue("G9002-2311");
  });
});

// #602: a buyer's certificate of a rabbit born in another herd saves its sale with it.
describe("CertificateForm sells a bought new rabbit in the same save", () => {
  const buyerForm = (d: InboxDocument, buyer: string, onSaved = vi.fn()) => (
    <CertificateForm
      itemId={12}
      doc={d}
      colors={["viltgrå"]}
      canSave
      buyer={buyer}
      onSaved={onSaved}
      onSkip={() => undefined}
    />
  );
  const fillRest = () => {
    type("Intygsnummer", "P-1");
    type("Far", "g9002-2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
  };
  const saleDate = () =>
    screen.getByLabelText(/Säljdatum/, { selector: "input" });

  it("asks for the sale date and sends the sale with the rabbit", async () => {
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    render(buyerForm(doc(), "G1"));
    fillRest();
    expect(
      screen.getByRole("group", { name: "Försäljningen till G1" }),
    ).toHaveTextContent("Kaninen är född i G9001.");
    const save = screen.getByRole("button", {
      name: "Spara kaninen och försäljningen",
    });
    expect(save).toBeDisabled();
    expect(screen.getByText(/Kvar att fylla i: säljdatum\./)).toBeTruthy();
    fireEvent.change(saleDate(), { target: { value: "2025-08-01" } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(saveCertificate).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveCertificate).mock.calls[0][2]).toMatchObject({
      action: "ny_kanin",
      paper_number: "G9001-2511",
      sale: { date: "2025-08-01", buyer: "G1" },
    });
  });

  it("reads the herd of birth as the save sends the number: spaces and dashes too", () => {
    // Codex 2026-12-18: "g9001 2511" saved the same rabbit without its sale
    render(buyerForm(doc(), "G1"));
    for (const typed of ["g9001 2511", "G9001–2511", "G9001 - 2511"]) {
      type("Individnummer på pappret", typed);
      expect(
        screen.getByRole("group", { name: "Försäljningen till G1" }),
      ).toHaveTextContent("Kaninen är född i G9001.");
    }
  });

  it("offers the date the photo shows", () => {
    const sold = doc({
      proposal: {
        ...PROPOSAL,
        sale: {
          buyer_herd: null,
          buyer: null,
          date: "2025-07-15",
          seller_herd: null,
          checks: [],
        },
      },
    });
    render(buyerForm(sold, "G1"));
    expect(saleDate()).toHaveValue(""); // offered, never filled by itself (Opus 2026-12-18)
    fireEvent.click(
      screen.getByRole("button", {
        name: "Använd datumet på fotot: 2025-07-15",
      }),
    );
    expect(saleDate()).toHaveValue("2025-07-15");
  });

  it("puts no other rabbit beside a typed sale date when the photo is read again (#726)", () => {
    const { rerender } = render(buyerForm(doc(), "G1"));
    fireEvent.change(saleDate(), { target: { value: "2025-08-01" } });
    rerender(
      buyerForm(doc({ interpretation_status: "vantar", proposal: null }), "G1"),
    );
    const other = {
      ...PROPOSAL,
      fields: {
        ...PROPOSAL.fields,
        paper_number: { value: "G9001-2512", source: "läst" as const },
      },
    };
    rerender(buyerForm(doc({ proposal: other }), "G1"));
    // never another rabbit beside the date, and not the one the photo no longer shows: asked for
    expect(input("Individnummer på pappret")).toHaveValue("");
    expect(screen.getByRole("button", { name: /^Spara/ })).toBeDisabled();
  });

  it("without a date on the photo, says to ask the breeder and the sender", () => {
    render(buyerForm(doc(), "G1"));
    expect(
      screen.getByText(/Står inget säljdatum på intyget\? Fråga uppfödaren/),
    ).toBeInTheDocument();
  });

  it("sells nothing to the herd the rabbit is born in, nor for a rabbit in Stamboken", () => {
    render(buyerForm(doc(), "G9001"));
    expect(
      screen.queryByRole("group", { name: /Försäljningen till/ }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeTruthy();
    cleanup();
    render(buyerForm(doc(), "G1"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    expect(
      screen.queryByRole("group", { name: /Försäljningen till/ }),
    ).toBeNull();
  });

  it("sells nothing where the item buys nothing (a yearly form, another feature's item)", () => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc()}
        colors={["viltgrå"]}
        canSave
        buyer="G1"
        canBuy={false}
        onSaved={vi.fn()}
        onSkip={() => undefined}
      />,
    );
    expect(
      screen.queryByRole("group", { name: /Försäljningen till/ }),
    ).toBeNull();
  });
});

// The form moved to RegisterFromCertificate (4b), and its fields to the table:
// the queue's save is unchanged.
describe("CertificateForm saves as before the move", () => {
  const fillRest = () => {
    type("Intygsnummer", "P-1");
    type("Far", "g9002-2311");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
  };
  const NEW_RABBIT = {
    action: "ny_kanin",
    paper_number: "G9001-2511",
    paper_certificate: "P-1",
    mother: "G9001-2211",
    father: "G9002-2311",
    birth_date: "2025-05-10",
    rex: false, // main's rex choice, sent with every new rabbit
    sex: "female",
    color: "viltgrå",
    litter_size: 5,
    litter_size6w: 4,
  };

  it("posts the item's document with the form's payload, and hands on the saved document", async () => {
    const saved = doc({ individual: "G9001-2511" } as Partial<InboxDocument>);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: saved },
    });
    const onSaved = vi.fn();
    render(form(doc(), onSaved));
    fillRest();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(saveCertificate).toHaveBeenCalledWith(
      12,
      31,
      expect.objectContaining(NEW_RABBIT),
      "prod",
    );
  });

  it("keeps Spara shut until Hona or Hane is chosen", async () => {
    render(form(doc(), vi.fn()));
    type("Intygsnummer", "P-1");
    type("Far", "g9002-2311");
    type("Födelsedatum", "2025-05-10");
    type("Färg", "viltgrå");
    type("Antal födda", "5");
    type("Levande efter 6 veckor", "4");
    const save = screen.getByRole("button", { name: "Spara och nästa" });
    expect(save).toBeDisabled();
    expect(screen.getByText(/Kvar att fylla i: kön\./)).toBeTruthy();
    type("Kön", "female");
    await ready();
  });

  it("keeps the Päls choice: Rex is sent", async () => {
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc());
    fillRest();
    fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await waitFor(() =>
      expect(saveCertificate).toHaveBeenCalledWith(
        12,
        31,
        expect.objectContaining({ ...NEW_RABBIT, rex: true }),
        "prod",
      ),
    );
  });

  it("a number conflict opens the dialog, and Pappret rättas sends Stamboken's number", async () => {
    vi.mocked(saveCertificate)
      .mockResolvedValueOnce({
        ok: false,
        problem: {
          status: 409,
          title: "number_conflict",
          detail:
            "Individnumret på pappersintyget stämmer inte med Stambokens.",
          extensions: {
            check_status: "conflict",
            stamboken_number: "G9001-2511",
            paper_number: "G9001-2521",
            conflicts: [
              { kind: "litter", paper: "2", stamboken: "1", holder: null },
            ],
            choices: ["use_stamboken_number", "paper_is_right"],
            actions: [],
          },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { item: {} as never, document: doc() },
      });
    show(doc());
    fillRest();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    const corrected = await screen.findByRole("button", {
      name: "Pappret rättas",
    });
    await waitFor(() => expect(corrected).toBeEnabled()); // the first save has finished
    // #787: the certificate waits for a corrected one
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Kaninen registreras som G9001-2511. Intyget och fotot läggs inte in förrän ett rättat intyg har kommit.",
    );
    fireEvent.click(corrected);
    await waitFor(() => expect(saveCertificate).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveCertificate).mock.calls[1][2]).toMatchObject({
      ...NEW_RABBIT,
      resolution: {
        expected_number: "G9001-2511",
        choice: "use_stamboken_number",
      },
    });
    // the refusal stood next to the paper's number, with the queue's hint
    expect(
      screen.getByText("Stämmer pappret? Lämna ärendet till genbanksansvarig."),
    ).toBeInTheDocument();
    expect(rowOf("Individnummer på pappret")).toHaveTextContent(
      "stämmer inte med Stambokens",
    );
  });
});

describe("CertificateForm's table for a rabbit in Stamboken", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows every row beside the registry, with what was read and a status in words", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(ANSWER);
    show(doc({ proposal: FOUND }));
    await wait(250);
    for (const label of ["Individnummer i Stamboken", ...ALL_ROWS])
      expect(rowOf(label)).toBeInTheDocument();
    expect(rowOf("Intygsnummer")).toHaveTextContent("SYN 777"); // Inläst
    expect(input("Intygsnummer")).toHaveValue("SYN-777");
    expect(registryOf("Intygsnummer")).toHaveTextContent("SYN-778");
    expect(
      within(opened("Intygsnummer")).getByText("skiljer sig från registret"),
    ).toBeTruthy();
    expect(
      within(opened("Individnummer på pappret")).getByText(
        "stämmer med registret",
      ),
    ).toBeTruthy();
    expect(registryOf("Kön")).toHaveTextContent("Hona");
    expect(within(opened("Namn")).getByText("inget att jämföra")).toBeTruthy();
    expect(registryOf("Farmor")).toBeNull(); // nothing to say of it
    expect(
      screen.getByText(
        "1 i ordning · 1 osäker · 1 avviker · 2 utan jämförelse",
      ),
    ).toBeInTheDocument();
    const checks = screen.getByRole("list", { name: "Kontroller" });
    expect(checks).toHaveTextContent("har redan intyg SYN-778");
    expect(screen.queryByText(/räknas inte om/)).toBeNull();
  });

  it("asks again 250 ms after the last change, with every row as typed", async () => {
    show(doc({ proposal: FOUND }));
    await wait(250);
    expect(reconcileDocument).toHaveBeenCalledTimes(1);
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({
        mode: "pappersintyg",
        individual: "",
        paper_number: "G9001-2411",
        paper_certificate: "SYN-777",
        morfar: "",
      }),
      "prod",
    );
    type("Individnummer i Stamboken", "G9001-241");
    await wait(200);
    type("Individnummer i Stamboken", "G9001-2411");
    await wait(249);
    expect(reconcileDocument).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(reconcileDocument).toHaveBeenCalledTimes(2);
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({
        individual: "G9001-2411",
        morfar: "",
      }),
      "prod",
    );
  });

  it("keeps one recompute in flight, asks again for the latest values, and saves only on the answer to them", async () => {
    let first: (answer: Reconciliation) => void = () => undefined;
    vi.mocked(reconcileDocument)
      .mockImplementationOnce(() => new Promise((answer) => (first = answer)))
      .mockResolvedValue(ANSWER);
    let saved: (
      result: Awaited<ReturnType<typeof saveCertificate>>,
    ) => void = () => undefined;
    vi.mocked(saveCertificate).mockImplementationOnce(
      () => new Promise((result) => (saved = result)),
    );
    show(doc({ proposal: FOUND }));
    await wait(250);
    type("Individnummer i Stamboken", "G9001-2411");
    await wait(250);
    type("Namn", "Elsa");
    await wait(250);
    expect(reconcileDocument).toHaveBeenCalledTimes(1); // still the first
    // #617: no answer to these values yet, so nothing is saved on a row that may differ
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeDisabled();
    await act(async () =>
      first({
        rows: { name: { registry: "Lova", status: "skiljer" } },
        checks: [],
      }),
    );
    await wait(0);
    expect(opened("Namn")).not.toHaveTextContent("Lova"); // for values since changed
    expect(reconcileDocument).toHaveBeenCalledTimes(2); // once, for the latest values
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await wait(0);
    expect(saveCertificate).toHaveBeenCalledTimes(1);
    expect(reconcileDocument).toHaveBeenCalledTimes(2); // nothing asked while saving
    const refused = { status: 400, title: "Ogiltig begäran", detail: "Nej." };
    await act(async () => saved({ ok: false, problem: refused }));
    await wait(250);
    expect(reconcileDocument).toHaveBeenCalledTimes(3); // once, for the latest values
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({ individual: "G9001-2411", name: "Elsa" }),
      "prod",
    );
    // the answer for the latest values; a registry value the field has is not repeated (#787)
    expect(within(rowOf("Namn")).getByText("inget att jämföra")).toBeTruthy();
  });

  it("waits for the new mode's answer after a switch, and shows no rows of the old one", async () => {
    vi.mocked(reconcileDocument)
      .mockResolvedValueOnce(ANSWER)
      .mockResolvedValueOnce(null);
    show(doc({ proposal: FOUND }));
    await wait(250);
    expect(screen.getAllByText("stämmer med registret").length).toBeGreaterThan(
      0,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    expect(screen.getByText("Jämför med registret …")).toBeInTheDocument();
    expect(screen.queryByText("stämmer med registret")).toBeNull();
    expect(screen.queryByRole("list", { name: "Kontroller" })).toBeNull();
    await wait(250); // the new mode's recompute fails
    expect(
      screen.getByText("Jämförelsen med Stamboken misslyckades."),
    ).toBeInTheDocument();
    expect(screen.queryByText("stämmer med registret")).toBeNull();
    expect(screen.queryByText("Jämför med registret …")).toBeNull();
    expect(screen.queryByText(/utan jämförelse/)).toBeNull();
  });

  it("says quietly when a recompute fails, and shows no rows of values since changed", async () => {
    vi.mocked(reconcileDocument)
      .mockResolvedValueOnce(ANSWER)
      .mockResolvedValueOnce(null) // a 429 or a refusal
      .mockResolvedValueOnce(ANSWER);
    show(doc({ proposal: FOUND }));
    await wait(250);
    const failed = "Jämförelsen med Stamboken misslyckades.";
    expect(screen.queryByText(failed)).toBeNull();
    expect(
      within(opened("Intygsnummer")).getByText("skiljer sig från registret"),
    ).toBeTruthy();
    type("Namn", "Elsa");
    await wait(250);
    expect(screen.getByText(failed)).toBeInTheDocument();
    expect(screen.queryByText("skiljer sig från registret")).toBeNull();
    type("Namn", "Elsa B");
    await wait(250);
    expect(screen.queryByText(failed)).toBeNull();
    expect(
      within(opened("Intygsnummer")).getByText("skiljer sig från registret"),
    ).toBeTruthy();
  });

  it("a request the network rejects shows the error line, and the next change asks again", async () => {
    vi.mocked(reconcileDocument)
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(ANSWER);
    show(doc({ proposal: FOUND }));
    await wait(250);
    expect(
      screen.getByText("Jämförelsen med Stamboken misslyckades."),
    ).toBeInTheDocument();
    type("Namn", "Elsa");
    await wait(250);
    expect(reconcileDocument).toHaveBeenCalledTimes(2);
    expect(
      within(opened("Intygsnummer")).getByText("skiljer sig från registret"),
    ).toBeTruthy();
  });

  it("never shows an answer beside a number it was not asked for", async () => {
    let forA: (answer: Reconciliation) => void = () => undefined;
    vi.mocked(reconcileDocument)
      .mockResolvedValueOnce({ rows: {}, checks: [] })
      .mockImplementationOnce(() => new Promise((answer) => (forA = answer)))
      .mockResolvedValueOnce({
        rows: {
          individual: { registry: "G9001-2412 Ebbe", status: "stammer" },
        },
        checks: [{ ok: null, text: "G9001-2412 finns i Stamboken." }],
      });
    show(doc({ proposal: FOUND }));
    await wait(250);
    type("Individnummer i Stamboken", "G9011-2411"); // A
    await wait(250);
    type("Individnummer i Stamboken", "G9001-2412"); // B, before A's answer
    await wait(100);
    await act(async () =>
      forA({
        rows: {
          individual: {
            registry: "finns inte",
            status: "skiljer",
            near: [{ number: "G9001-2411", name: "Elsa", sex: "female" }],
          },
        },
        checks: [{ ok: false, text: "G9011-2411 finns inte i Stamboken." }],
      }),
    );
    expect(registryOf("Individnummer i Stamboken")).toBeNull();
    expect(screen.queryByText("Menar du:")).toBeNull();
    expect(screen.queryByText(/G9011-2411 finns inte/)).toBeNull();
    expect(screen.getByText("Jämför med registret …")).toBeInTheDocument();
    await wait(250);
    expect(registryOf("Individnummer i Stamboken")).toHaveTextContent(
      "G9001-2412 Ebbe",
    );
    expect(
      screen.getByText("G9001-2412 finns i Stamboken."),
    ).toBeInTheDocument();
  });

  it("offers the numbers one character off, and one fills the field", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        individual: {
          registry: "finns inte",
          status: "skiljer",
          near: [{ number: "G9001-2411", name: "Elsa", sex: "female" }],
        },
      },
      checks: [],
    });
    show(doc({ proposal: FOUND }));
    type("Individnummer i Stamboken", "G9011-2411");
    await wait(250);
    expect(screen.getByText("Menar du:")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "G9001-2411 Elsa (hona)" }),
    );
    expect(input("Individnummer i Stamboken")).toHaveValue("G9001-2411");
  });

  describe("#874: who the father may be", () => {
    const TEXT =
      "Troligen G9003-2011 Fårö. Farfar, farmor och namnet stämmer. Två siffror i numret har bytt plats.";
    const READ: Proposal = {
      fields: {
        paper_number: { value: null, source: "osäker", read: "G9001 2511" },
        father: { value: null, source: "osäker", read: "G9003 2101" },
      },
      checks: [],
    };
    /** The father's row suggests `rabbits` until the field has one of them. */
    const suggest = (
      rabbits: NonNullable<ReconciledRow["suggested"]>["rabbits"],
      more = 0,
      row: ReconciledRow = { registry: null, status: "osaker" },
    ) =>
      vi
        .mocked(reconcileDocument)
        .mockImplementation(async (_item, _id, typed) => ({
          rows: {
            // as the API: what was read, or the sender wrote, and is not the one typed
            father: ["G9003-2011", "G9003-2012", "G9003-2013"].includes(
              typed.father,
            )
              ? {
                  registry: `${typed.father} Fårö`,
                  status: "stammer",
                  asks:
                    rabbits.find((r) => r.number === typed.father)?.asks ??
                    PHOTO,
                }
              : rabbits.length
                ? { ...row, suggested: { rabbits, more } }
                : row,
          },
          checks: [],
        }));
    const far = () => within(opened("Far"));
    const PHOTO = [{ number: "G9003-2101", from: "photo" as const }];
    const answer = (name: string | RegExp) =>
      screen.getByRole("button", { name });
    const MISREAD = "Fotot lästes fel: på intyget står G9003-2011";
    const WRONG = "Intyget är fel: rätt är G9003-2011";
    const spara = () => answer("Spara och nästa");
    const fillRest = () => {
      type("Individnummer på pappret", "G9001-2511");
      type("Intygsnummer", "P-1");
      type("Mor", "G9001-2211");
      type("Födelsedatum", "2025-05-10");
      fillPaper();
    };
    /** What Spara would send of it. */
    const tried = () => vi.mocked(trySave).mock.lastCall?.[2];

    it.each([
      [MISREAD, "misread", "Fotot lästes fel: G9003-2101."],
      [WRONG, "wrong", "Intyget är fel: där står G9003-2101."],
    ])("is taken with what was wrong: %s", async (button, answered, said) => {
      suggest([{ number: "G9003-2011", text: TEXT, asks: PHOTO }]);
      show(doc({ proposal: READ }));
      await wait(250);
      expect(far().getByText(TEXT)).toBeVisible();
      expect(rowOf("Far")).toHaveTextContent("BildtolkningenG9003-2101");
      expect(far().getByLabelText("Far")).toHaveValue("");
      fireEvent.click(far().getByRole("button", { name: button }));
      await wait(250);
      expect(vi.mocked(reconcileDocument).mock.lastCall![2]).toMatchObject({
        father: "G9003-2011",
      });
      expect(rowOf("Far")).toHaveTextContent(`G9003-2011${said}`);
      fillRest();
      await wait(250);
      expect(tried()).toMatchObject({
        father: "G9003-2011",
        parents_read: { father: { read: "G9003-2101", answer: answered } },
        registry_kept: {},
      });
      expect(tried()).not.toHaveProperty("paper_wrong");
    });

    it("needs an answer for another number typed than the one read", async () => {
      suggest([]);
      show(doc({ proposal: READ }));
      await wait(250);
      fillRest();
      type("Far", "G9003-2011");
      await wait(250);
      expect(spara()).toBeDisabled();
      expect(
        screen.getByRole("region", { name: "Att avgöra: Far" }),
      ).toHaveTextContent("Vad gäller?");
      // what was read after all: nothing to answer
      type("Far", "G9003-2101");
      await wait(250);
      expect(screen.queryByRole("button", { name: MISREAD })).toBeNull();
      type("Far", "G9003-2011");
      await wait(250);
      fireEvent.click(answer(WRONG));
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent(
        "Intyget är fel: där står G9003-2101.",
      );
      expect(tried()).toMatchObject({
        parents_read: { father: { read: "G9003-2101", answer: "wrong" } },
      });
      // and changed
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      expect(answer(WRONG)).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(answer(MISREAD));
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { read: "G9003-2101", answer: "misread" } },
      });
    });

    it("an answer is for the father it was given for", async () => {
      suggest([{ number: "G9003-2011", text: TEXT, asks: PHOTO }]);
      show(doc({ proposal: READ }));
      await wait(250);
      fireEvent.click(far().getByRole("button", { name: MISREAD }));
      await wait(250);
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      type("Far", "G9003-2013");
      await wait(250);
      expect(
        answer("Fotot lästes fel: på intyget står G9003-2013"),
      ).toHaveAttribute("aria-pressed", "false");
    });

    const SENDER = {
      transcription: {
        far: { genbanksnr: "G9003", ar_kull_individ: "2013" },
      },
      transcription_proposal: {
        fields: {
          father: {
            value: "G9003-2013",
            source: "läst" as const,
            read: "G9003 2013",
          },
        },
        checks: [],
      },
    };

    it("says what the sender wrote where the photo has nothing", async () => {
      const asks = [{ number: "G9003-2013", from: "sender" as const }];
      suggest([{ number: "G9003-2011", text: TEXT, asks }]);
      show(doc({ proposal: { fields: {}, checks: [] }, ...SENDER }));
      await wait(250);
      fireEvent.click(
        answer("Insändaren skrev fel: på intyget står G9003-2011"),
      );
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent(
        "Insändaren skrev fel: G9003-2013.",
      );
    });

    it("says which number the paper has when the two read are not the same", async () => {
      const asks = [
        ...PHOTO,
        { number: "G9003-2013", from: "sender" as const },
      ];
      suggest([{ number: "G9003-2011", text: TEXT, asks }]);
      show(doc({ proposal: READ, ...SENDER }));
      await wait(250);
      fireEvent.click(
        answer("Intyget är fel: där står G9003-2013, rätt är G9003-2011"),
      );
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent(
        "Intyget är fel: där står G9003-2013.",
      );
    });

    it("takes a click on the sender's for what the photo says", async () => {
      suggest([]);
      show(doc({ proposal: READ, ...SENDER }));
      await wait(250);
      const open = screen.getByRole("region", { name: "Att avgöra: Far" });
      expect(open).toHaveTextContent("Klicka på det som står på fotot");
      fireEvent.click(
        within(open).getByRole("button", { name: "Insändaren G9003-2013" }),
      );
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent("Fotot lästes fel: G9003-2101.");
      fillRest();
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { read: "G9003-2101", answer: "misread" } },
      });
      // the paper may be wrong all the same
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      fireEvent.click(answer("Intyget är fel: rätt är G9003-2013"));
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { read: "G9003-2101", answer: "wrong" } },
      });
    });

    it("asks the breeder which of those as likely it is, never picked for a wrong paper", async () => {
      suggest(
        [
          {
            number: "G9003-2011",
            text: "Kan vara A.",
            asks: PHOTO,
          },
          {
            number: "G9003-2012",
            text: "Kan vara B.",
            asks: PHOTO,
          },
        ],
        2,
      );
      const ask = vi.fn(letterStub);
      render(cloneElement(form(doc({ proposal: READ })), { askBreeder: ask }));
      await wait(250);
      fillRest();
      await wait(250);
      const list = far().getByRole("list", { name: "Far kan vara" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(4);
      expect(list).toHaveTextContent("2 till kan passa.");
      expect(far().getByLabelText("Far")).toHaveValue("G"); // the genebank's letter
      expect(
        screen.queryByRole("button", { name: /^Intyget är fel: rätt/ }),
      ).toBeNull();
      fireEvent.click(
        within(list).getByRole("button", {
          name: "Intyget är fel: fråga uppfödaren vem som är far",
        }),
      );
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent(
        "Vet inte: fråga uppfödarenPå intyget står G9003-2101.",
      );
      expect(spara()).toBeDisabled();
      fireEvent.click(answer("Skriv frågan till uppfödaren"));
      await wait(250);
      const letter = screen.getByTestId("ask").textContent;
      expect(letter).not.toMatch(/G9003-201[12]/); // the answer is the breeder's own
      expect(letter).toContain(
        "- Far: på intyget står G9003-2101. Det stämmer inte med Stamboken.\nVem är far till kaninen? Svara på det här mejlet med hans nummer.",
      );
      // the photo looked at again
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      fireEvent.click(far().getByRole("button", { name: MISREAD }));
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent("Fotot lästes fel: G9003-2101.");
    });

    it("keeps a wrong paper wrong when the photo is read again and nothing else is read", async () => {
      suggest([{ number: "G9003-2011", text: TEXT, asks: PHOTO }]);
      const view = render(form(doc({ proposal: READ })));
      await wait(250);
      fillRest();
      await wait(250);
      fireEvent.click(far().getByRole("button", { name: WRONG }));
      await wait(250);
      // as the API while it is read again, and when that found no father
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { father: { registry: "G9003-2011 Fårö", status: "stammer" } },
        checks: [],
      });
      for (const proposal of [null, { fields: {}, checks: [] }]) {
        view.rerender(form(doc({ proposal })));
        type("Namn", proposal ? "Runa" : "Rut");
        await wait(250);
        expect(rowOf("Far")).toHaveTextContent(
          "Intyget är fel: där står G9003-2101.",
        );
        expect(tried()).toMatchObject({
          name: proposal ? "Runa" : "Rut",
          parents_read: { father: { read: "G9003-2101", answer: "wrong" } },
        });
      }
      // the paper looked at again: nothing read says another, so nothing is sent
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      fireEvent.click(answer(MISREAD));
      await wait(250);
      expect(tried()).not.toHaveProperty("parents_read");
      expect(spara()).toBeEnabled();
    });

    it("asks again when a number comes back after the paper was said to be wrong", async () => {
      const reads = (number: string): Proposal => ({
        ...READ,
        fields: {
          ...READ.fields,
          father: { value: null, source: "osäker", read: number },
        },
      });
      const says = (number: string) =>
        vi.mocked(reconcileDocument).mockResolvedValue({
          rows: {
            father: {
              registry: "G9003-2011 Fårö",
              status: "stammer",
              asks: [{ number, from: "photo" }],
            },
          },
          checks: [],
        });
      says("G9003-2101");
      const view = render(form(doc({ proposal: reads("G9003 2101") })));
      await wait(250);
      fillRest();
      type("Far", "G9003-2011");
      await wait(250);
      fireEvent.click(answer(MISREAD));
      await wait(250);
      says("G9003-2113");
      view.rerender(form(doc({ proposal: reads("G9003 2113") })));
      await wait(250);
      fireEvent.click(answer(WRONG));
      await wait(250);
      says("G9003-2101");
      view.rerender(form(doc({ proposal: reads("G9003 2101") })));
      await wait(250);
      expect(answer(MISREAD)).toHaveAttribute("aria-pressed", "false");
      expect(spara()).toBeDisabled();
    });

    it("stays on the row when a suggestion is filled in, for what applies is asked there", async () => {
      vi.mocked(reconcileDocument).mockImplementation(
        async (_item, _id, typed) => ({
          rows: {
            // to be settled as well
            paper_number: { registry: null, status: "osaker" },
            father: {
              registry: `${typed.father} Fårö`,
              status: "stammer",
              ...(typed.father ? { asks: PHOTO } : {}),
              ...(typed.father === "G9003-2011"
                ? {}
                : {
                    suggested: {
                      rabbits: [
                        { number: "G9003-2011", text: TEXT, asks: PHOTO },
                      ],
                      more: 0,
                    },
                  }),
            },
          },
          checks: [],
        }),
      );
      show(doc({ proposal: READ }));
      await wait(250);
      type("Far", "G9003-2013");
      await wait(250);
      const fill = { name: "Fyll i G9003-2011" };
      if (!screen.queryByRole("button", fill))
        fireEvent.click(screen.getByRole("button", { name: /^Far / }));
      fireEvent.click(answer(fill.name));
      await wait(250);
      expect(answer(MISREAD)).toBeVisible();
      expect(answer(WRONG)).toBeVisible();
    });

    it("shows the number asked about when the page is loaded while the photo is read again", async () => {
      suggest([]);
      show(doc({ proposal: null, interpretation_status: "vantar" }));
      type("Far", "G9003-2011");
      await wait(250);
      expect(answer(WRONG)).toBeVisible();
      expect(rowOf("Far")).toHaveTextContent("BildtolkningenG9003-2101");
    });

    it("does not go back to the click on the sender's once the paper was said to be wrong", async () => {
      suggest([]);
      show(doc({ proposal: READ, ...SENDER }));
      await wait(250);
      fillRest();
      fireEvent.click(
        far().getByRole("button", { name: "Insändaren G9003-2013" }),
      );
      await wait(250);
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { answer: "misread" } },
      });
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      fireEvent.click(answer("Intyget är fel: rätt är G9003-2013"));
      await wait(250);
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { answer: "wrong" } },
      });
      type("Individnummer på pappret", "G9001-2512");
      await wait(250);
      expect(
        answer("Fotot lästes fel: på intyget står G9003-2013"),
      ).toHaveAttribute("aria-pressed", "false");
      expect(spara()).toBeDisabled();
    });

    it("asks when GX1 was read and the father is of G1, as the API", async () => {
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: {
          father: {
            registry: "G1-1911 Fårö",
            status: "stammer",
            asks: [{ number: "GX1-1911", from: "photo" }],
          },
        },
        checks: [],
      });
      show(doc({ proposal: READ }));
      await wait(250);
      fillRest();
      type("Far", "G1-1911");
      await wait(250);
      expect(spara()).toBeDisabled();
      fireEvent.click(answer("Fotot lästes fel: på intyget står G1-1911"));
      await wait(250);
      expect(tried()).toMatchObject({
        parents_read: { father: { read: "GX1-1911", answer: "misread" } },
      });
      expect(spara()).toBeEnabled();
    });

    it("does not take a click on the sender's for an answer about a later reading", async () => {
      suggest([]);
      show(doc({ proposal: READ, ...SENDER }));
      await wait(250);
      fillRest();
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: {
          father: {
            registry: "G9003-2013 Fårö",
            status: "stammer",
            asks: [{ number: "G9003-2102", from: "photo" }],
          },
        },
        checks: [],
      });
      fireEvent.click(
        far().getByRole("button", { name: "Insändaren G9003-2013" }),
      );
      await wait(250);
      expect(
        answer("Fotot lästes fel: på intyget står G9003-2013"),
      ).toHaveAttribute("aria-pressed", "false");
      expect(spara()).toBeDisabled();
    });

    it("asks the breeder only once it is settled what the paper says, and not when the number read is right", async () => {
      const ASK = "Intyget är fel: fråga uppfödaren vem som är far";
      const both = ["G9003-2011", "G9003-2012"].map((number) => ({
        number,
        text: `Kan vara ${number}.`,
        asks: PHOTO,
      }));
      suggest(both);
      const withAsk = (d: InboxDocument) =>
        cloneElement(form(d), { askBreeder: vi.fn(letterStub) });
      // the sender's or the photo's
      const view = render(withAsk(doc({ proposal: READ, ...SENDER })));
      await wait(250);
      expect(screen.queryByRole("button", { name: ASK })).toBeNull();
      view.unmount();
      render(withAsk(doc({ proposal: READ })));
      await wait(250);
      fillRest();
      await wait(250);
      fireEvent.click(answer(ASK));
      await wait(250);
      expect(spara()).toBeDisabled();
      // no one fits any more, once a grandparent is answered about: the question stands
      suggest([]);
      type("Namn", "Runa");
      await wait(250);
      expect(rowOf("Far")).toHaveTextContent("Vet inte: fråga uppfödaren");
      expect(spara()).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Ändra Far" }));
      type("Far", "G9003-2101");
      await wait(250);
      fireEvent.click(far().getByRole("button", { name: /^Klar/ }));
      await wait(250);
      expect(rowOf("Far")).not.toHaveTextContent("Vet inte");
      expect(spara()).toBeEnabled();
    });

    it("raises a father filled in from the reading, and not one the handler typed", async () => {
      suggest([{ number: "G9003-2011", text: TEXT }], 0, {
        registry: "G9003-2101 Nils",
        status: "stammer",
      });
      const field = {
        value: "G9003-2101",
        source: "läst" as const,
        read: "G9003 2101",
      };
      show(doc({ proposal: { ...READ, fields: { father: field } } }));
      await wait(250);
      expect(
        screen.getByRole("region", { name: "Att avgöra: Far" }),
      ).toHaveTextContent(TEXT);
      cleanup();
      show(doc({ proposal: { fields: {}, checks: [] } }));
      type("Far", "G9003-2101");
      await wait(250);
      expect(
        screen.queryByRole("region", { name: "Att avgöra: Far" }),
      ).toBeNull();
      expect(rowOf("Far")).toHaveTextContent(TEXT); // still said
    });
  });

  it("Ta inläst fills an osäker row with what was read, as the registry writes it", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(ANSWER);
    show(doc({ proposal: FOUND }));
    await wait(250);
    // only the osäker row offers it
    expect(screen.getAllByRole("button", { name: /^Ta inläst/ })).toHaveLength(
      1,
    );
    opened("Individnummer i Stamboken");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ta inläst: Individnummer i Stamboken",
      }),
    );
    expect(input("Individnummer i Stamboken")).toHaveValue("G9001-2411");
  });
});

describe("CertificateForm, what the sender was told (#786)", () => {
  it("lists what did not match beside her transcription", () => {
    show(
      doc({
        transcription_proposal: { fields: {}, checks: [] },
        transcription: {
          mor: { genbanksnr: "G9001-2001" },
          svar: { mor: "hane" },
        },
      }),
    );
    expect(
      within(
        screen.getByRole("list", { name: "Stambokens svar vid inskicket" }),
      ).getByRole("listitem"),
    ).toHaveTextContent(
      "Mor, Stambokens svar vid inskicket: G9001-2001 är en hane i Stamboken.",
    );
  });
});

describe("CertificateForm saves a paper certificate as before the table", () => {
  it("leaves the rows only compared out of the form, so they never stop Spara", () => {
    show(doc({ proposal: FOUND }));
    const owner = (label: string) =>
      (screen.getByLabelText(label) as HTMLInputElement).form;
    for (const label of ["Individnummer i Stamboken", "Intygsnummer"])
      expect(owner(label)).not.toBeNull();
    for (const label of ["Antal födda", "Födelsedatum", "Kön"])
      expect(owner(label)).toBeNull();
    expect(screen.queryByLabelText("Mormor")).toBeNull();
    cleanup();
    show(doc());
    for (const label of ["Antal födda", "Födelsedatum", "Kön"])
      expect(owner(label)).not.toBeNull();
  });

  it("sends the numbers as the table matched them", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(NO_DIFFERENCE);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc({ proposal: FOUND }));
    type("Individnummer i Stamboken", "g9001 2411");
    type("Individnummer på pappret", " G9001 - 2411 ");
    type("Intygsnummer", " AB 12 ");
    // #617: Spara waits for the answer to the values typed
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Spara och nästa" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await waitFor(() =>
      expect(saveCertificate).toHaveBeenCalledWith(
        12,
        31,
        {
          action: "pappersintyg",
          individual: "G9001-2411",
          paper_number: "G9001-2411",
          paper_certificate: "AB 12", // trimmed only, as saving compares it
          compared: expect.any(Object),
          registry_kept: {},
        },
        "prod",
      ),
    );
  });

  it("sends the rabbit, the paper's number and the certificate, nothing compared only", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(NO_DIFFERENCE);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc({ proposal: FOUND }));
    type("Individnummer i Stamboken", "g9001-2411");
    type("Namn", "Elsa");
    // #617: Spara waits for the answer to the values typed
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Spara och nästa" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await waitFor(() => expect(saveCertificate).toHaveBeenCalled());
    expect(saveCertificate).toHaveBeenCalledWith(
      12,
      31,
      {
        action: "pappersintyg",
        individual: "G9001-2411",
        paper_certificate: "SYN-777",
        paper_number: "G9001-2411",
        compared: expect.any(Object),
        registry_kept: {},
      },
      "prod",
    );
  });

  it("places a refusal at its row", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(NO_DIFFERENCE);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "Konflikt",
        detail: "Intygsnumret SYN-777 används redan.",
        extensions: { field: "paper_certificate" },
      },
    });
    show(doc({ proposal: FOUND }));
    type("Individnummer i Stamboken", "G9001-2411");
    // #617: Spara waits for the answer to the values typed
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Spara och nästa" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
    await screen.findByText("Intygsnumret SYN-777 används redan.");
    expect(rowOf("Intygsnummer")).toHaveTextContent("används redan");
    expect(input("Intygsnummer")).toHaveAttribute("aria-invalid", "true");
  });
});

// Jonas 2026-11-27: as in "Registrera kanin", Spara waits until nothing mandatory is left.
describe("CertificateForm's mandatory rows", () => {
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const left = () => screen.queryByText(/^Kvar att fylla i:/)?.textContent;
  const FILLED: [string, string][] = [
    ["Individnummer på pappret", "G9001-2511"],
    ["Intygsnummer", "P-1"],
    ["Kön", "female"],
    ["Födelsedatum", "2025-05-10"],
    ["Färg", "viltgrå"],
    ["Antal födda", "5"],
    ["Levande efter 6 veckor", "4"],
    ["Mor", "G9001-2211"],
    ["Far", "G9002-2311"],
  ];

  it("a new rabbit waits for each one, and says which", async () => {
    show(doc({ proposal: null, interpretation_status: "misslyckad" }));
    expect(spara()).toBeDisabled();
    expect(left()).toBe(
      "Kvar att fylla i: individnummer på pappret, intygsnummer, kön, födelsedatum, färg, antal födda, levande efter 6 veckor, far, mor.",
    );
    for (const [label, value] of FILLED) type(label, value);
    await ready();
    expect(left()).toBeUndefined();
    for (const [label, value] of FILLED) {
      type(label, "");
      expect(spara()).toBeDisabled();
      expect(left()).toBe(
        `Kvar att fylla i: ${label[0].toLowerCase()}${label.slice(1)}.`,
      );
      expect(rowOf(label)).toHaveAttribute("data-missing", "true");
      type(label, value);
      expect(rowOf(label)).not.toHaveAttribute("data-missing");
    }
    await ready();
  });

  it("a count is a whole number from 1, and alive at 6 weeks no more than born", async () => {
    show(doc({ proposal: null, interpretation_status: "misslyckad" }));
    for (const [label, value] of FILLED) type(label, value);
    for (const [label, value] of [
      ["Antal födda", "0"],
      ["Levande efter 6 veckor", "0"],
      ["Levande efter 6 veckor", "6"], // 5 born
    ]) {
      const before = (screen.getByLabelText(label) as HTMLInputElement).value;
      type(label, value);
      expect(spara()).toBeDisabled();
      expect(left()).toContain(label.toLowerCase());
      type(label, before);
    }
    await ready();
  });

  it("offers a doe or a buck, not Okänt, and sends the one chosen", async () => {
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    show(doc({ proposal: null, interpretation_status: "misslyckad" }));
    for (const [label, value] of FILLED) type(label, value);
    expect(
      within(screen.getByLabelText("Kön"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Välj", "Hona", "Hane"]);
    await ready();
    fireEvent.click(spara());
    await waitFor(() =>
      expect(saveCertificate).toHaveBeenCalledWith(
        12,
        31,
        expect.objectContaining({ sex: "female", color: "viltgrå" }),
        "prod",
      ),
    );
  });

  it("a rabbit in Stamboken needs only its three numbers", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(NO_DIFFERENCE);
    show(doc({ proposal: FOUND }));
    expect(spara()).toBeDisabled();
    expect(left()).toBe("Kvar att fylla i: individnummer i Stamboken.");
    type("Individnummer i Stamboken", "G9001-2411");
    await waitFor(() => expect(spara()).toBeEnabled());
    for (const label of ["Individnummer på pappret", "Intygsnummer"]) {
      const before = (screen.getByLabelText(label) as HTMLInputElement).value;
      type(label, "");
      expect(spara()).toBeDisabled();
      expect(left()).toBe(`Kvar att fylla i: ${label.toLowerCase()}.`);
      type(label, before);
      await waitFor(() => expect(spara()).toBeEnabled());
    }
    expect(rowOf("Färg")).not.toHaveAttribute("data-missing"); // compared only
  });

  it("without the genebank's colour list a new rabbit is not saved, whatever is typed", () => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: null, interpretation_status: "misslyckad" })}
        colors={[]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    for (const [label, value] of FILLED)
      type(label, label === "Färg" ? "Svart" : value);
    expect(spara()).toBeDisabled();
    expect(left()).toBe("Kvar att fylla i: färg.");
    expect(
      screen.getByText(/Färglistan kunde inte hämtas/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    expect(screen.queryByText(/Färglistan kunde inte hämtas/)).toBeNull(); // not needed there
  });

  describe("an item without a genebank (a mail from a sender the register does not know)", () => {
    const BY_LETTER = { G: ["viltgrå", "svart"], M: ["blå"] };
    const open = (colorsByLetter: Record<string, string[]> | null) =>
      render(
        <CertificateForm
          itemId={12}
          doc={doc({ proposal: null, interpretation_status: "misslyckad" })}
          colors={[]}
          colorsByLetter={colorsByLetter}
          canSave
          onSaved={() => undefined}
          onSkip={() => undefined}
        />,
      );
    const options = () =>
      within(screen.getByLabelText("Färg"))
        .queryAllByRole("option")
        .map((o) => o.textContent);

    it("is about the rabbit whose corrected certificate the case waits for, unless the photo says another (#878)", () => {
      const inBox = (
        proposal: Proposal | null,
        sender: Proposal | null = null,
      ) => {
        cleanup();
        render(
          <CertificateForm
            itemId={12}
            doc={doc({ proposal, transcription_proposal: sender })}
            colors={[]}
            canSave
            corrects="G9001-2411"
            onSaved={() => undefined}
            onSkip={() => undefined}
          />,
        );
        return screen.queryByLabelText<HTMLInputElement>(
          "Individnummer i Stamboken",
        )?.value;
      };
      expect(inBox(null)).toBe("G9001-2411");
      const read = { value: "G9001-2599", read: "2599", source: "läst" };
      expect(
        inBox({ fields: { paper_number: read }, checks: [] } as never),
      ).toBeUndefined(); // a new rabbit
      const blank = { fields: {}, checks: [] } as never;
      expect(inBox(blank)).toBe("G9001-2411");
      const sender = { fields: { paper_number: read }, checks: [] } as never;
      expect(inBox(blank, sender)).not.toBe("G9001-2411");
    });

    it("takes the colours of the genebank the paper's number names, and saves", async () => {
      vi.mocked(saveCertificate).mockResolvedValue({
        ok: true,
        data: { item: {} as never, document: doc() },
      });
      open(BY_LETTER);
      for (const [label, value] of FILLED) type(label, value);
      expect(options()).toEqual(["Välj", "viltgrå", "svart"]); // G: Gotland's
      await ready();
      expect(screen.queryByText(/Välj färg när/)).toBeNull();
      fireEvent.click(spara());
      await waitFor(() =>
        expect(saveCertificate).toHaveBeenCalledWith(
          12,
          31,
          expect.objectContaining({ color: "viltgrå" }),
          "prod",
        ),
      );
    });

    it("waits for the number before a colour can be chosen", () => {
      open(BY_LETTER);
      for (const [label, value] of FILLED)
        if (label !== "Individnummer på pappret") type(label, value);
      expect(spara()).toBeDisabled();
      expect(
        screen.getByText(/Välj färg när individnumret på pappret är ifyllt/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/kunde inte hämtas/)).toBeNull();
      type("Individnummer på pappret", "X9001-2511"); // a letter no genebank has
      expect(spara()).toBeDisabled();
      type("Individnummer på pappret", "M9001-2511");
      expect(options()).toEqual(["Välj", "blå"]);
    });

    it("says so when the lists could not be fetched", () => {
      open(null);
      type("Individnummer på pappret", "G9001-2511");
      expect(spara()).toBeDisabled();
      expect(
        screen.getByText(/Färglistan kunde inte hämtas/),
      ).toBeInTheDocument();
    });
  });

  it("someone who may not save gets no list of what is left", () => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: null, interpretation_status: "misslyckad" })}
        colors={["viltgrå"]}
        canSave={false}
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(left()).toBeUndefined();
  });
});

describe("CertificateForm: Köpt kanin (#374, Jonas 2026-12-06)", () => {
  const held = {
    id: 7,
    number: "G9002-2501",
    name: "Kanel",
    herd: "G9002",
    waiting: null,
  };
  const pressed = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-pressed");

  it("opens on Köpt kanin when the rabbit is in another herd or the photo is digital", () => {
    for (const changes of [
      { held_elsewhere: held },
      { cert_format: "digitalt_v2" },
      { cert_format: "v1_pdf" },
    ]) {
      render(
        <CertificateForm
          itemId={12}
          doc={doc(changes)}
          colors={["viltgrå"]}
          canSave
          buyer="G9001"
          onSaved={() => undefined}
          onSkip={() => undefined}
        />,
      );
      expect(pressed("Köpt kanin")).toBe("true");
      expect(
        screen.getByLabelText("Individnummer eller intygsnummer"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Spara och nästa" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("switches between saving the certificate and asking for the sale", () => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ held_elsewhere: held })}
        colors={["viltgrå"]}
        canSave
        buyer="G9001"
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    expect(pressed("Köpt kanin")).toBe("false");
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Köpt kanin" }));
    expect(
      screen.getByText("G9002-2501 Kanel står i besättning G9002."),
    ).toBeInTheDocument();
  });

  it("opens on the reading's choice otherwise", () => {
    render(form(doc()));
    expect(pressed("Köpt kanin")).toBe("false");
  });

  it("takes a reading that comes later, until the handler has chosen or typed", () => {
    const { rerender } = render(form(doc()));
    expect(pressed("Köpt kanin")).toBe("false");
    rerender(form(doc({ cert_format: "digitalt_v2" })));
    expect(pressed("Köpt kanin")).toBe("true");
    expect(screen.queryByText(/Jämför varje rad/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    rerender(form(doc({ cert_format: "v1_pdf" })));
    expect(pressed("Köpt kanin")).toBe("false");
    cleanup();
    const typed = render(form(doc()));
    fireEvent.change(input("Namn"), { target: { value: "Kanel" } });
    typed.rerender(form(doc({ held_elsewhere: held })));
    expect(pressed("Köpt kanin")).toBe("false");
  });

  it("offers no Köpt kanin where the item may not ask for a sale", () => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ cert_format: "digitalt_v2", held_elsewhere: held })}
        colors={["viltgrå"]}
        canSave
        buyer="G9001"
        canBuy={false}
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "Köpt kanin" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Spara och nästa" }),
    ).toBeInTheDocument();
  });

  it("is never first for a colleague's item, and stays a choice (#701)", () => {
    for (const changes of [
      { held_elsewhere: held },
      { cert_format: "digitalt_v2" },
    ]) {
      render(
        <CertificateForm
          itemId={12}
          doc={doc({ ...changes, from_colleague: true })}
          colors={["viltgrå"]}
          canSave
          buyer="G9001"
          onSaved={() => undefined}
          onSkip={() => undefined}
        />,
      );
      expect(pressed("Köpt kanin")).toBe("false");
      fireEvent.click(screen.getByRole("button", { name: "Köpt kanin" }));
      expect(pressed("Köpt kanin")).toBe("true");
      cleanup();
    }
  });

  it("shows what the paper does not share with the registry beside the rabbit", () => {
    render(form(doc({ held_elsewhere: held })));
    expect(
      screen.getByText(/far- och morföräldrarna på intyget är inte registrets/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Intygsnumret är ledigt.")).toBeNull();
  });

  it("skips the document from Köpt kanin too", () => {
    const onSkip = vi.fn();
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ cert_format: "digitalt_v2" })}
        colors={["viltgrå"]}
        canSave
        buyer="G9001"
        onSaved={() => undefined}
        onSkip={onSkip}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hoppa över" }));
    expect(onSkip).toHaveBeenCalled();
  });
});

describe("CertificateForm with the sender's transcription (#463)", () => {
  const RAW = { namn: "Lotta", fodelsedatum: "2026-05-01" };
  const WRITTEN: Proposal = {
    fields: {
      name: { value: "Lotta", source: "läst", read: "Lotta" },
      birth_date: { value: "2026-05-01", source: "läst", read: "2026-05-01" },
    },
    checks: [],
  };

  it("offers the transcription beside the reading, and fills the form only on the button", () => {
    show(
      doc({
        proposal: null,
        interpretation_status: "vantar",
        transcription: RAW,
        transcription_proposal: WRITTEN,
      }),
    );
    expect(
      screen.getByText(/har också skrivit av uppgifterna/),
    ).toBeInTheDocument();
    expect(input("Namn")).toHaveValue("");
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(input("Namn")).toHaveValue("Lotta");
    expect(input("Födelsedatum")).toHaveValue("2026-05-01");
    // the button has done its job: one line says so, and has the focus
    expect(
      screen.queryByRole("button", { name: "Använd insändarens uppgifter" }),
    ).toBeNull();
    expect(screen.queryByText(/har också skrivit av uppgifterna/)).toBeNull();
    expect(
      screen.getByText(/Formuläret har insändarens uppgifter/),
    ).toHaveFocus();
  });

  it("shows what the sender wrote and was answered in Köpt kanin too, without filling", () => {
    show(
      doc({
        held_elsewhere: {
          id: 1,
          number: "G9002-2511",
          name: "Ett",
          herd: "G9002",
          waiting: null,
        },
        transcription: { ...RAW, svar: { far: "saknas" } },
        transcription_proposal: WRITTEN,
      }),
    );
    expect(screen.getByRole("button", { name: "Köpt kanin" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText(/har också skrivit av uppgifterna/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: "Stambokens svar vid inskicket" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Använd insändarens uppgifter" }),
    ).not.toBeInTheDocument();
    // everything she wrote, to read
    const written = screen.getByLabelText("Avskriften");
    for (const [key, value] of Object.entries(RAW))
      if (typeof value === "string") expect(written).toHaveTextContent(value);
      else
        expect(written).toHaveTextContent(
          (value as { genbanksnr?: string }).genbanksnr ?? "",
        );
  });

  it("says the two are the same, and never that they are confirmed", () => {
    const reading: Proposal = { ...WRITTEN, fields: { ...WRITTEN.fields } };
    show(
      doc({
        proposal: reading,
        transcription: RAW,
        transcription_proposal: WRITTEN,
      }),
    );
    expect(screen.queryByText("Att avgöra")).toBeNull();
    expect(screen.queryByText(/bekräftat/i)).toBeNull();
  });

  it("keeps everything to check once her words are in the form", () => {
    const why =
      "Individnumret G1398-2101 hör inte till kullen. G1398-2011 gör det.";
    show(
      doc({
        proposal: null,
        interpretation_status: "vantar",
        transcription: {
          ...RAW,
          far: { genbanksnr: "G1398-2101" },
          anteckning: "Farfar står fel.",
        },
        transcription_proposal: {
          ...WRITTEN,
          fields: {
            ...WRITTEN.fields,
            father: { value: null, source: "osäker", read: "G1398-2101" },
          },
          checks: [{ ok: false, text: why }],
        },
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(
      screen.queryByRole("button", { name: "Använd insändarens uppgifter" }),
    ).toBeNull();
    expect(
      screen.getByRole("list", { name: "Det här behöver du kontrollera" }),
    ).toHaveTextContent(why);
    expect(rowOf("Far")).toHaveTextContent("insändaren skrev G1398-2101");
    expect(input("Far")).toHaveValue("");
    expect(screen.getByText("Farfar står fel.")).toBeInTheDocument();
  });

  it("shows the free texts the reading cannot compare, and calls nothing the same", () => {
    show(
      doc({
        proposal: { ...WRITTEN, fields: { ...WRITTEN.fields } },
        transcription: {
          ...RAW,
          farganteckning: "Kolsvart",
          ogonfarg: "Brun",
        },
        transcription_proposal: WRITTEN,
      }),
    );
    expect(rowOf("Färganteckning")).toHaveTextContent(
      "insändaren skrev Kolsvart",
    );
    expect(rowOf("Ögonfärg")).toHaveTextContent("insändaren skrev Brun");
    // one click takes it, and the row has nothing more to say
    const take = { name: "Ta insändarens: Ögonfärg" };
    fireEvent.click(screen.getByRole("button", take));
    expect(input("Ögonfärg")).toHaveValue("Brun");
    expect(input("Ögonfärg")).toHaveFocus();
    expect(screen.queryByRole("button", take)).toBeNull();
    expect(rowOf("Ögonfärg")).not.toHaveTextContent("insändaren skrev");
  });

  it("tells two numbers apart where only the herd ends elsewhere, also after a switch", () => {
    const number = (read: string) => ({
      fields: {
        ...WRITTEN.fields,
        paper_number: { value: read, source: "läst" as const, read },
      },
      checks: [],
    });
    show(
      doc({
        proposal: number("G1232 2111"),
        transcription: { ...RAW, genbanksnr: "G123-22111" },
        transcription_proposal: number("G123-22111"),
      }),
    );
    const differs = () =>
      expect(opened("Individnummer på pappret")).toHaveTextContent(
        "G1232-2111",
      );
    differs();
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    differs();
  });

  it.each(["vantar", "misslyckad"] as const)(
    "shows the free texts also with the reading %s",
    (status) => {
      show(
        doc({
          proposal: null,
          interpretation_status: status,
          transcription: { ...RAW, farganteckning: "Kolsvart" },
          transcription_proposal: WRITTEN,
        }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
      );
      expect(rowOf("Färganteckning")).toHaveTextContent(
        "insändaren skrev Kolsvart",
      );
    },
  );

  it("shows both values where they differ", () => {
    const reading: Proposal = {
      fields: {
        ...WRITTEN.fields,
        birth_date: { value: "2026-05-02", source: "läst" },
      },
      checks: [],
    };
    show(
      doc({
        proposal: reading,
        transcription: RAW,
        transcription_proposal: WRITTEN,
      }),
    );
    for (const said of ["2026-05-01", "2026-05-02"])
      expect(opened("Födelsedatum")).toHaveTextContent(said);
  });

  it("keeps the transcription when the image reading arrives after it, and offers the reading", () => {
    const waiting = doc({
      proposal: null,
      interpretation_status: "vantar",
      transcription: RAW,
      transcription_proposal: WRITTEN,
    });
    const { rerender } = show(waiting);
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(input("Namn")).toHaveValue("Lotta");
    const read: Proposal = {
      fields: { name: { value: "Lena", source: "läst", read: "Lena" } },
      checks: [],
    };
    rerender(
      <CertificateForm
        itemId={12}
        doc={{ ...waiting, proposal: read, interpretation_status: "klar" }}
        colors={[]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    expect(input("Namn")).toHaveValue("Lotta");
    fireEvent.click(screen.getByRole("button", { name: "Fyll i det inlästa" }));
    expect(input("Namn")).toHaveValue("Lena");
  });

  it("applies only the fields the sender wrote, and keeps the rest of the form", () => {
    show(
      doc({
        proposal: null,
        interpretation_status: "vantar",
        transcription: RAW,
        transcription_proposal: WRITTEN,
      }),
    );
    type("Färg", "viltgrå");
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(input("Namn")).toHaveValue("Lotta");
    expect(input("Färg")).toHaveValue("viltgrå");
  });

  it("does not take the parents the register added to a date-only transcription", () => {
    const withParents: Proposal = {
      fields: {
        ...WRITTEN.fields,
        mother: { value: "G9001-2211", source: "härlett" },
        father: { value: "G9003-2311", source: "härlett" },
      },
      checks: [],
    };
    show(
      doc({
        proposal: null,
        interpretation_status: "vantar",
        transcription: { fodelsedatum: "2026-05-01" },
        transcription_proposal: withParents,
      }),
    );
    type("Mor", "G9001-1111");
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(input("Födelsedatum")).toHaveValue("2026-05-01");
    expect(input("Mor")).toHaveValue("G9001-1111");
  });

  it("switches to a new rabbit when the sender names one, though the reading found another", () => {
    const found: Proposal = {
      fields: {
        individual: { value: "G9001-2411", source: "läst", read: "G9001 2411" },
        paper_number: {
          value: "G9001-2411",
          source: "läst",
          read: "G9001 2411",
        },
      },
      checks: [],
    };
    const written: Proposal = {
      fields: {
        paper_number: {
          value: "G9001-2512",
          source: "läst",
          read: "G9001 2512",
        },
      },
      checks: [],
    };
    show(
      doc({
        proposal: found,
        transcription: { genbanksnr: "G9001", ar_kull_individ: "2512" },
        transcription_proposal: written,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(screen.getByRole("button", { name: "Ny kanin" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(input("Individnummer på pappret")).toHaveValue("G9001-2512");
  });

  it("takes a number written in one field as the same number read in two", () => {
    const number = (read: string): Proposal => ({
      fields: { paper_number: { value: "G9001-2512", source: "läst", read } },
      checks: [],
    });
    show(
      doc({
        proposal: number("G9001 2512"),
        transcription: { genbanksnr: "G9001-2512" },
        transcription_proposal: number("G9001-2512"),
      }),
    );
    expect(screen.queryByText("Att avgöra")).toBeNull();
  });

  it("says nothing of agreement when no field could be compared", () => {
    const parentOnly: Proposal = { fields: {}, checks: [] };
    show(
      doc({
        proposal: { fields: {}, checks: [] },
        transcription: { far: { namn: "Olle" } },
        transcription_proposal: parentOnly,
      }),
    );
    expect(screen.queryByText(/^Samma i avskriften/)).toBeNull();
  });

  it("never says Samma for a field the sender wrote that the reading could not confirm", () => {
    const written: Proposal = {
      fields: { mother: { value: null, source: "osäker", read: "G1-2211" } },
      checks: [],
    };
    const reading: Proposal = { fields: {}, checks: [] };
    show(
      doc({
        proposal: reading,
        transcription: { mor: { genbanksnr: "G1-2211" } },
        transcription_proposal: written,
      }),
    );
    expect(screen.queryByText(/^Samma i avskriften/)).toBeNull();
    expect(rowOf("Mor")).toHaveTextContent("insändaren skrev G1-2211");
  });

  it("shows the sender's note alone, with nothing to fill in", () => {
    show(
      doc({
        transcription: {
          anteckning: "Farfar står fel, det ska vara G9001-2401.",
        },
        transcription_proposal: null,
      }),
    );
    expect(screen.getByText("Insändaren skriver:")).toBeInTheDocument();
    expect(
      screen.getByText("Farfar står fel, det ska vara G9001-2401."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Använd insändarens uppgifter" }),
    ).toBeNull();
  });

  it("shows the note beside the transcription", () => {
    show(
      doc({
        proposal: null,
        interpretation_status: "vantar",
        transcription: { ...RAW, anteckning: "Mor är fel i registret." },
        transcription_proposal: WRITTEN,
      }),
    );
    expect(
      screen.getByText(
        /har också skrivit av uppgifterna på intyget och skriver:/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Mor är fel i registret.")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    expect(input("Namn")).toHaveValue("Lotta");
  });

  it("shows nothing when there is no transcription", () => {
    show(doc());
    expect(screen.queryByText(/har också skrivit av uppgifterna/)).toBeNull();
  });
});

const correctionValues = {
  number: "G1-2611",
  position: 1,
  breeding_id: 4,
  bunny_id: 8,
  name: "Unge A",
  sex: "female",
  color: "viltgrå",
  color_note: null,
  eye_color: null,
  claw_color: null,
  belly_color: null,
  hair_notes: null,
  rex: false,
  litter_size: 2,
  litter_size6w: 2,
  certificate_type: "paper" as const,
  paper_number: "G1-2611",
  paper_certificate: "SYN-123",
};
function showCorrection(needsReason: boolean) {
  render(
    <CertificateForm
      itemId={12}
      doc={doc({ status: "klar" })}
      canSave
      colors={["viltgrå"]}
      onSaved={vi.fn()}
      onSkip={vi.fn()}
      correct={{
        individualId: 7,
        number: correctionValues.number,
        values: correctionValues,
        needsReason,
        litters: [{ id: 4, birth_date: "2026-03-01" }],
      }}
    />,
  );
}

it("labels a required reason before previewing and shows a shared trial and save error once", async () => {
  const problem = {
    status: 400,
    title: "Bad Request",
    detail: "Ange en anledning.",
  };
  vi.mocked(tryCorrect).mockResolvedValue({ refused: true, plan: [], problem });
  vi.mocked(correctDocument).mockResolvedValue({ ok: false, problem });
  showCorrection(true);
  const reason = screen.getByRole("textbox", {
    name: "Anledning (obligatorisk)",
  });
  expect(reason).toBeRequired();
  const save = screen.getByRole("button", { name: "Spara rättelsen" });
  expect(save).toBeDisabled();
  fireEvent.change(reason, { target: { value: "  " } });
  expect(save).toBeDisabled();
  fireEvent.change(reason, { target: { value: "  Fel rad  " } });
  expect(save).toBeEnabled();
  expect(await screen.findByText(problem.detail)).toBeVisible();
  await clickInAct("Spara rättelsen");
  expect(correctDocument).toHaveBeenCalledWith(
    12,
    31,
    expect.objectContaining({ reason: "Fel rad" }),
    "prod",
  );
  expect(screen.getByRole("alert")).toHaveTextContent(problem.detail);
  expect(screen.getAllByText(problem.detail)).toHaveLength(1);
});

it("tries and saves the document correction beside the photo with the rabbit as shown", async () => {
  const detail = "Någon har ändrat kaninen. Ladda om sidan.";
  vi.mocked(tryCorrect).mockResolvedValue({
    plan: ["Rättelsen kan sparas."],
    refused: false,
  });
  vi.mocked(correctDocument).mockResolvedValue({
    ok: false,
    problem: { status: 409, title: "rabbit_changed", detail },
  });
  showCorrection(false);
  expect(screen.getByLabelText("Kull")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Byt rad eller kull" }),
  ).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Namn")).toHaveValue("Unge A");
  type("Namn", "Unge B");
  const body = expect.objectContaining({
    individual_id: 7,
    shown: correctionValues,
    values: expect.objectContaining({
      name: "Unge B",
      breeding_id: 4,
      bunny_id: 8,
      litter_size6w: 2,
    }),
  });
  await waitFor(() =>
    expect(tryCorrect).toHaveBeenCalledWith(12, 31, body, "prod"),
  );
  expect(await screen.findByText("Rättelsen kan sparas.")).toBeVisible();
  await clickInAct("Spara rättelsen");
  expect(correctDocument).toHaveBeenCalledWith(12, 31, body, "prod");
  expect(screen.getByRole("alert")).toHaveTextContent(detail);
  expect(screen.getByLabelText("Namn")).toHaveValue("Unge B");
  expect(trySave).not.toHaveBeenCalled();
});

describe("CertificateForm: a row that differs from the registry (#617)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // antal födda differs unless typed as the registry has it; the certificate number always differs (its own flow)
  const answerFor = async (
    _item: number,
    _doc: number,
    values: Record<string, string>,
  ): Promise<Reconciliation> => ({
    rows: {
      ...ANSWER.rows,
      litter_size: {
        registry: "5",
        status: values.litter_size === "5" ? "stammer" : "skiljer",
      },
    },
    checks: [],
  });
  const LOCK = ["På intyget står: 6", "I Stamboken står: 5"];
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const shownWith = async (
    extra: Partial<React.ComponentProps<typeof CertificateForm>> = {},
    typeIndividual = true,
  ) => {
    vi.mocked(reconcileDocument).mockImplementation(answerFor);
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: true,
      data: { item: {} as never, document: doc() },
    });
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: FOUND })}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
        {...extra}
      />,
    );
    if (typeIndividual) type("Individnummer i Stamboken", "G9001-2411");
    type("Antal födda", "6");
    await wait(250);
  };

  it("locks Spara and says why, until the handler chooses", async () => {
    await shownWith();
    expect(values("Antal födda")).toEqual(LOCK);
    expect(screen.getByText("Vad gäller?")).toBeInTheDocument();
    expect(spara()).toBeDisabled();
    expect(
      screen.getByText(/Kvar att fylla i: vad som gäller för antal födda/),
    ).toBeInTheDocument();
    // the certificate number differs too, and never locks: only antal födda is named
    expect(question("Intygsnummer")).toBeNull();
  });

  it("starts where it was when it was saved as wrong, and asks about the wrong row again (#870)", async () => {
    vi.mocked(reconcileDocument).mockImplementation(
      async (item, id, typed) => ({
        ...(await answerFor(item, id, typed)),
        holder: "G9001",
      }),
    );
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    const waits = {
      event: 77,
      rows: {},
      says: { litter_size: "6" },
      on_paper: {
        litter_size: "6",
        farfar: "G9004-2011",
        paper_number: "G9001-2421", // Stamboken's was chosen over it
        paper_certificate: "620801",
      },
      settled: false,
    };
    render(
      <CertificateForm
        itemId={12}
        // the reading has Stamboken's farfar where the paper has another, one character off
        doc={doc({ proposal: FOUND, paper_waits: waits })}
        savedOn="G9001-2411"
        askBreeder={() => null}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    await wait(250);
    expect(vi.mocked(reconcileDocument).mock.lastCall?.[2]).toMatchObject({
      individual: "G9001-2411",
      paper_number: "G9001-2421",
      paper_certificate: "620801",
      litter_size: "6",
      farfar: "G9004-2011",
    });
    expect(spara()).toBeDisabled();
    pick(MISREAD);
    await wait(250);
    await wait(250);
    expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
      seen_wrong: 77,
      compared: { litter_size: "6", farfar: "G9004-2011" },
    });
    // its breeder's to correct, also once the rabbit is sold
    pick(WRONG);
    await wait(250);
    await wait(250);
    expect(
      screen.getByRole("button", {
        name: "Skriv till uppfödaren att pappret behöver rättas",
      }),
    ).toBeInTheDocument();
  });

  it("unlocks on 'fotot lästes fel', sends the choice, and locks again when a value changes", async () => {
    await shownWith();
    pick(MISREAD);
    expect(radio(MISREAD)).toHaveAttribute("aria-pressed", "true");
    await wait(250);
    expect(spara()).toBeEnabled();
    fireEvent.click(spara());
    await wait(0);
    const body = vi.mocked(saveCertificate).mock.lastCall?.[2] as Record<
      string,
      unknown
    >;
    expect(body.registry_kept).toEqual({ litter_size: "5" }); // the registry value seen
    expect(body.compared).toEqual(
      expect.objectContaining({ litter_size: "6" }),
    );
    type("Antal födda", "7");
    await wait(250);
    expect(values("Antal födda")[0]).toBe("På intyget står: 7");
    expect(radio(MISREAD)).toHaveAttribute("aria-pressed", "false");
    expect(spara()).toBeDisabled();
  });

  it("takes another answer at once, and a row that comes to match leaves no box", async () => {
    await shownWith();
    pick(MISREAD);
    await wait(250);
    expect(spara()).toBeEnabled();
    pick(UNSURE.split(":")[0]); // this handler may not ask the breeder
    await wait(250);
    expect(spara()).toBeDisabled();
    type("Antal födda", "5");
    await wait(250);
    expect(screen.queryByText("Vad gäller?")).toBeNull();
    expect(spara()).toBeEnabled();
  });

  it("is not locked by the certificate number, which has its own flow", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue(ANSWER); // paper_certificate skiljer, no data row
    show(doc({ proposal: FOUND }));
    type("Individnummer i Stamboken", "G9001-2411");
    await wait(250);
    expect(screen.queryByText("Vad gäller?")).toBeNull();
    expect(spara()).toBeEnabled();
  });

  describe("#701: the name from the certificate", () => {
    const nameAnswer = (
      row: Partial<ReconciledRow>,
    ): ((...args: unknown[]) => Promise<Reconciliation>) => {
      return async () => ({
        rows: { name: { registry: "Elsa", status: "skiljer", ...row } },
        checks: [],
      });
    };
    const named = async (
      row: Partial<ReconciledRow>,
      extra: Partial<React.ComponentProps<typeof CertificateForm>> = {},
    ) => {
      vi.mocked(reconcileDocument).mockImplementation(nameAnswer(row));
      vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
      render(
        <CertificateForm
          itemId={12}
          doc={doc({ proposal: FOUND })}
          colors={["viltgrå"]}
          canSave
          onSaved={() => undefined}
          onSkip={() => undefined}
          {...extra}
        />,
      );
      type("Individnummer i Stamboken", "G9001-2411");
      type("Namn", "Ängens Elsa");
      await wait(250);
    };
    it("changes the name with the save once chosen, and can be taken back", async () => {
      await named({ may_change: true, rabbit: 5 });
      pick(MISREAD);
      pick(CHANGE);
      expect(radio(MISREAD)).toHaveAttribute("aria-pressed", "false");
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_changed: { name: "Elsa", rabbit: 5 },
        compared: { name: "Ängens Elsa" },
        registry_kept: {},
      });
    });

    it("asks again when the number has passed to another rabbit", async () => {
      await named({ may_change: true, rabbit: 5 });
      pick(CHANGE);
      vi.mocked(reconcileDocument).mockImplementation(
        nameAnswer({ may_change: true, rabbit: 6 }),
      );
      type("Antal födda", "6"); // anything that asks again
      await wait(250);
      expect(radio(CHANGE)).toHaveAttribute("aria-pressed", "false");
    });

    it("tells one who may not change the name, and offers no such choice", async () => {
      await named({ may_change: false });
      expect(radio(CHANGE)).toBeNull();
      expect(
        screen.getByText(/Du får inte ändra det här i Stamboken/),
      ).toBeInTheDocument();
    });

    it("offers to add a name where Stamboken has none, without locking", async () => {
      await named({ registry: null, status: "ingen", may_change: true });
      expect(screen.queryByText("Vad gäller?")).toBeNull();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Lägg in namnet Ängens Elsa i Stamboken",
        }),
      );
      expect(
        screen.getByText(/Namnet blir Ängens Elsa när du sparar/),
      ).toBeInTheDocument();
    });
  });

  describe('#763: "Intyget är fel"', () => {
    const ask = vi.fn(letterStub);
    const choose = async (extra = {}) => {
      await shownWith({ askBreeder: ask, ...extra });
      vi.mocked(reconcileDocument).mockImplementation(async (...args) => ({
        ...(await answerFor(
          args[0],
          args[1],
          args[2] as Record<string, string>,
        )),
        holder: "G9005",
      }));
      type("Namn", "Elsa");
      await wait(250);
      pick(WRONG);
      await wait(250);
    };

    it("keeps Stamboken, opens Spara and says which rows of the paper are wrong", async () => {
      await choose();
      expect(radio(WRONG, "Antal födda")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(vi.mocked(reconcileDocument)).toHaveBeenCalled();
      type("Intygsnummer", "P-1");
      type("Individnummer på pappret", "G9001-2411");
      await wait(250);
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_kept: { litter_size: "5" },
        paper_wrong: ["litter_size"],
      });
    });

    it("offers the mail to who has the rabbit, filled in and never sent by itself", async () => {
      await choose();
      expect(screen.queryByTestId("ask")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      const box = screen.getByTestId("ask") as HTMLTextAreaElement;
      expect(box.dataset.herd).toBe("G9005");
      expect(box.value).toContain("behöver rättas");
      expect(box.value).toContain("- Antal födda: på intyget 6, rätt är 5");
      expect(ask.mock.lastCall?.at(-1)).toBe(true); // so the case knows once it is saved (#870)
    });

    it("asks again when the value changes, and another answer takes the letter away", async () => {
      await choose();
      type("Antal födda", "7");
      await wait(250);
      expect(radio(WRONG)).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("button", { name: TELL })).toBeNull();
      type("Antal födda", "6");
      await wait(250);
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      pick(MISREAD);
      expect(screen.queryByTestId("ask")).toBeNull();
      expect(screen.queryByRole("button", { name: TELL })).toBeNull();
      pick(WRONG); // and does not open by itself
      expect(screen.queryByTestId("ask")).toBeNull();
    });

    it("offers no mail when Stamboken has not said who has the rabbit", async () => {
      await shownWith({ askBreeder: ask });
      pick(WRONG);
      expect(screen.queryByRole("button", { name: TELL })).toBeNull();
    });

    it("keeps a count the handler let stand though the registry's has become preliminary", async () => {
      await choose();
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { litter_size: { registry: null, status: "ingen" } },
        checks: [],
      });
      type("Intygsnummer", "P-1");
      type("Individnummer på pappret", "G9001-2411");
      await wait(250);
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_kept: { litter_size: "5" },
      });
    });

    it("saves a wrong certificate on the rabbit before its sale, from Köpt kanin (#870)", async () => {
      await shownWith(
        {
          doc: doc({ proposal: FOUND, held_elsewhere: held }),
          buyer: "G9001",
          askBreeder: ask,
        },
        false,
      );
      type("Namn", "Elsa");
      await wait(250);
      const send = () =>
        screen.queryByRole("button", { name: /^Skicka försäljningsbegäran/ });
      expect(send()).toBeInTheDocument();
      pick(WRONG);
      expect(send()).toBeNull();
      expect(screen.queryByRole("button", { name: /^Skriv till/ })).toBeNull(); // the letter comes once it is saved
      expect(screen.getByText(/^Intyget är fel\. Spara det/)).toBeVisible();
      vi.mocked(findSaleRabbit).mockResolvedValue({ ok: true, data: held });
      fireEvent.submit(
        screen.getByRole("form", { name: "Försäljningsbegäran" }),
      );
      await wait(0);
      expect(createSaleRequest).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", { name: "Spara intyget på kaninen först" }),
      );
      await wait(250);
      expect(
        screen.getByRole("button", {
          name: "Pappersintyg på en kanin som finns",
        }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(input("Individnummer i Stamboken")).toHaveValue(held.number);
      expect(radio(WRONG)).toHaveAttribute("aria-pressed", "true"); // what she answered is still there
    });

    it("sells from a digital certificate's photo, which is never saved as a paper's (#870)", async () => {
      await shownWith(
        {
          doc: doc({
            proposal: FOUND,
            held_elsewhere: held,
            cert_format: "digitalt_v2",
          }),
          buyer: "G9001",
        },
        false,
      );
      pick(WRONG);
      expect(
        screen.getByRole("button", { name: /^Skicka försäljningsbegäran/ }),
      ).toBeInTheDocument();
    });

    it("opens a new letter when the other one is asked for", async () => {
      await choose();
      type("Namn", "Elsie");
      vi.mocked(reconcileDocument).mockImplementation(async (...args) => ({
        rows: {
          ...(
            await answerFor(args[0], args[1], args[2] as Record<string, string>)
          ).rows,
          name: { registry: "Elsa", status: "skiljer" },
        },
        checks: [],
        holder: "G9005",
      }));
      type("Namn", "Elsie B");
      await wait(250);
      const box = () => screen.getByTestId("ask") as HTMLTextAreaElement;
      pick(UNSURE, "Namn");
      fireEvent.click(
        screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
      );
      expect(box().value).toContain("Vilket är rätt?");
      expect(box().value).toContain("- Namn:");
      expect(box().value).not.toContain("Antal födda");
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      expect(box().value).toContain("behöver rättas");
      expect(box().value).toContain("- Antal födda:");
      expect(box().value).not.toContain("Namn");
    });

    it("never says that nothing in Stamboken is the right value", async () => {
      await choose();
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { farfar: { registry: "finns inte", status: "skiljer" } },
        checks: [],
        holder: "G9005",
      });
      type("Namn", "Ny");
      await wait(250);
      type("Farfar", "G9009-1111");
      await wait(250);
      pick(WRONG);
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      const box = screen.getByTestId("ask") as HTMLTextAreaElement;
      expect(box.value).toContain("- Farfar:");
      expect(box.value).not.toContain("rätt är finns inte");
    });

    it("lets go of a count once Stamboken agrees with what is typed", async () => {
      await choose();
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { litter_size: { registry: "6", status: "stammer" } },
        checks: [],
      });
      type("Intygsnummer", "P-1");
      type("Individnummer på pappret", "G9001-2411");
      await wait(250);
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]?.registry_kept).toEqual({});
    });

    it("never offers the mail to the holder of the rabbit compared before", async () => {
      await choose();
      vi.mocked(reconcileDocument).mockImplementation(
        () => new Promise(() => undefined),
      );
      type("Individnummer i Stamboken", "G9001-2499");
      await wait(250);
      // the rows are still the last rabbit's answer: choosing again must not reach its holder
      pick(WRONG);
      expect(screen.queryByRole("button", { name: TELL })).toBeNull();
      expect(screen.queryByTestId("ask")).toBeNull();
    });

    it("takes a row out of the letter when it is no longer wrong", async () => {
      vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
      await shownWith({ askBreeder: ask });
      vi.mocked(reconcileDocument).mockImplementation(async (...args) => {
        const typed = args[2] as Record<string, string>;
        return {
          rows: {
            ...(await answerFor(args[0], args[1], typed)).rows,
            name: {
              registry: "Elsa",
              status: typed.name === "Elsa" ? "stammer" : "skiljer",
            },
          },
          checks: [],
          holder: "G9005",
        };
      });
      type("Namn", "Elsie");
      await wait(250);
      pick(WRONG, "Namn");
      pick(WRONG, "Antal födda");
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      const box = () => screen.queryByTestId("ask") as HTMLTextAreaElement;
      expect(box().value).toContain("Namn");
      type("Namn", "Elsa");
      await wait(250);
      expect(box().value).not.toContain("Namn");
      expect(box().value).toContain("Antal födda");
    });

    it("names no number as right that Stamboken does not link to", async () => {
      await choose();
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { farfar: { registry: "G9003-1111", status: "skiljer" } }, // voided: no link
        checks: [],
        holder: "G9005",
      });
      type("Namn", "Ny");
      await wait(250);
      type("Farfar", "G9009-1111");
      await wait(250);
      pick(WRONG);
      fireEvent.click(screen.getByRole("button", { name: TELL }));
      const box = screen.getByTestId("ask") as HTMLTextAreaElement;
      expect(box.value).toContain("- Farfar:");
      expect(box.value).not.toContain("rätt är G9003-1111");
    });

    it("shows the number's year under the birth date", async () => {
      const TIP = "Numret börjar med 22, så kaninen är född 2022.";
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: { birth_date: { registry: null, status: "ingen", tip: TIP } },
        checks: [],
      });
      show(doc({ proposal: FOUND }));
      await wait(250);
      expect(screen.getByText(TIP)).toBeInTheDocument();
    });
  });

  describe("#762: what the save adds, shown before everything is answered", () => {
    const ADDS = "Klofärgen läggs till: brun.";
    const respond = async (): Promise<Reconciliation> => ({
      rows: {
        name: { registry: "Elsa", status: "skiljer", may_change: true },
      },
      checks: [
        { ok: null, text: "G9001-2411 finns i Stamboken." },
        { ok: true, text: ADDS, adds: true },
      ],
    });
    const plan = () => screen.queryByRole("region", { name: "När du sparar" });
    const open = async () => {
      vi.mocked(reconcileDocument).mockImplementation(respond);
      vi.mocked(trySave).mockResolvedValue({ plan: [ADDS], refused: false });
      show(doc({ proposal: FOUND }));
      type("Individnummer i Stamboken", "G9001-2411");
      type("Namn", "Elsie");
      await wait(250);
    };

    it("says first what to answer, then what is added", async () => {
      await open();
      const lines = within(plan()!)
        .getAllByRole("listitem")
        .map((li) => li.textContent);
      expect(lines).toEqual([
        "Svara först på vad som gäller för namnet.",
        ADDS,
      ]);
      expect(trySave).not.toHaveBeenCalled();
    });

    it("says nothing is left once the name is answered, and keeps the same words", async () => {
      await open();
      pick(MISREAD);
      type("Intygsnummer", "P-1");
      type("Individnummer på pappret", "G9001-2411");
      await wait(250);
      await wait(250); // the answer first, then the trial
      expect(plan()).toHaveTextContent(ADDS);
      expect(plan()).not.toHaveTextContent("Svara först");
    });

    it("shows no list when nothing is added and nothing differs", async () => {
      vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
      show(doc({ proposal: FOUND }));
      await wait(250);
      expect(plan()).toBeNull();
    });
  });

  describe("#729: eye colour, claw colour and belly colour", () => {
    // Stamboken has Blå eyes and no claw colour; the other rows are as the test says
    const answer =
      (may: boolean, more: Reconciliation["rows"] = {}) =>
      async (
        _item: number,
        _doc: number,
        values: Record<string, string>,
      ): Promise<Reconciliation> => ({
        rows: {
          eye_color: {
            registry: "Blå",
            status: values.eye_color === "Brun" ? "skiljer" : "ingen",
            may_change: may,
            rabbit: 5,
          },
          claw_color: { registry: null, status: "ingen" },
          ...more,
        },
        checks: [],
      });
    const typed = async (
      respond: ReturnType<typeof answer>,
      values: Record<string, string>,
    ) => {
      vi.mocked(reconcileDocument).mockImplementation(respond);
      vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
      show(doc({ proposal: FOUND }));
      type("Individnummer i Stamboken", "G9001-2411");
      for (const [label, value] of Object.entries(values)) type(label, value);
      await wait(250);
    };

    it("changes the value with the save once chosen, and can be taken back", async () => {
      await typed(answer(true), { Ögonfärg: "Brun" });
      expect(values("Ögonfärg")).toEqual([
        "På intyget står: Brun",
        "I Stamboken står: Blå",
      ]);
      pick(CHANGE);
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_changed: { eye_color: "Blå", rabbit: 5 },
        compared: { eye_color: "Brun" },
        registry_kept: {},
      });
      pick(MISREAD);
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_kept: { eye_color: "Blå" },
      });
      expect(vi.mocked(trySave).mock.lastCall?.[2]).not.toHaveProperty(
        "registry_changed",
      );
    });

    it("keeps the choice and the rabbit when the next comparison has changed", async () => {
      vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
      await typed(answer(true), { Ögonfärg: "Brun" });
      pick(MISREAD);
      // since then: the eye colour cleared, and the number now another rabbit's
      vi.mocked(reconcileDocument).mockResolvedValue({
        rows: {
          eye_color: {
            registry: null,
            status: "ingen",
            may_change: true,
            rabbit: 6,
          },
        },
        checks: [],
      });
      type("Klofärg", "Ljus");
      await wait(250);
      fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
      await wait(0);
      expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
        registry_kept: { eye_color: "Blå" },
        compared_rabbit: 5,
      });
    });

    it("says which rabbit the free texts were compared with", async () => {
      vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
      await typed(answer(true), { Ögonfärg: "Grön" });
      fireEvent.click(screen.getByRole("button", { name: "Spara och nästa" }));
      await wait(0);
      expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
        compared_rabbit: 5,
      });
    });

    it("keeps them when the reading is filled in afterwards", async () => {
      const view = show(doc({ interpretation_status: "vantar" }));
      type("Ögonfärg", "Brun");
      view.rerender(form(doc({ proposal: FOUND })));
      fireEvent.click(
        screen.getByRole("button", { name: "Fyll i det inlästa" }),
      );
      expect(input("Ögonfärg")).toHaveValue("Brun");
    });

    it("changes the name and the value, each with its answer", async () => {
      await typed(
        answer(true, {
          name: {
            registry: "Elsa",
            status: "skiljer",
            may_change: true,
            rabbit: 5,
          },
        }),
        { Ögonfärg: "Brun", Namn: "Elsie" },
      );
      pick(CHANGE, "Namn");
      pick(CHANGE, "Ögonfärg");
      await wait(250);
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
        registry_changed: { name: "Elsa", eye_color: "Blå", rabbit: 5 },
      });
    });

    it("changes a colour note too, alone and with the name", async () => {
      const row = { status: "skiljer" as const, may_change: true, rabbit: 5 };
      await typed(
        answer(true, { color_note: { registry: "ljus nos", ...row } }),
        { Färganteckning: "vit fläck" },
      );
      expect(radio(CHANGE, "Färganteckning")).toBeInTheDocument();
      cleanup();
      await typed(
        answer(true, {
          color_note: { registry: "ljus nos", ...row },
          name: { registry: "Elsa", ...row },
        }),
        { Färganteckning: "vit fläck", Namn: "Elsie" },
      );
      expect(radio(CHANGE, "Färganteckning")).toBeInTheDocument();
      expect(radio(CHANGE, "Namn")).toBeInTheDocument();
    });

    it("offers the change also while a row that cannot be changed from here differs (#809)", async () => {
      await typed(
        answer(true, { litter_size: { registry: "5", status: "skiljer" } }),
        { Ögonfärg: "Brun" },
      );
      expect(radio(CHANGE, "Ögonfärg")).toBeInTheDocument();
      expect(radio(CHANGE, "Antal födda")).toBeNull();
    });

    it("tells one who may not change it", async () => {
      await typed(answer(false), { Ögonfärg: "Brun" });
      expect(radio(CHANGE)).toBeNull();
      expect(
        screen.getByText(/Du får inte ändra det här i Stamboken/),
      ).toBeInTheDocument();
    });

    it("gives an empty row no status and does not count it", async () => {
      await typed(answer(true), {});
      expect(rowOf("Klofärg")).not.toHaveTextContent("inget att jämföra");
      expect(screen.getByText(/· 0 utan jämförelse/)).toBeInTheDocument();
      expect(input("Klofärg")).not.toBeRequired();
    });
  });

  it("opens the question to the breeder with the rows that differ", async () => {
    const ask = vi.fn(letterStub);
    await shownWith({ askBreeder: ask });
    askNow();
    expect(screen.getByTestId("ask").textContent).toBe(
      "Hej! Vi lägger in pappersintyget för G9001-2411 i Stamboken. Intyget och Stamboken skiljer sig åt:\n" +
        "- Antal födda: på intyget 6, i Stamboken 5\n" +
        "Vilket är rätt? Kontrollera hela intyget. Är det fel: rätta samma papper och svara på det här mejlet med ett nytt foto. Är Stamboken fel: skriv vad som är rätt.",
    );
    expect(spara()).toBeDisabled(); // asking unlocks nothing
  });

  it("offers no question to the breeder to one who may not ask", async () => {
    await shownWith();
    expect(radio(UNSURE)).toBeNull();
    pick("Vet inte");
    expect(screen.queryByRole("button", { name: /uppfödaren/ })).toBeNull();
  });

  it("shows the table in Köpt kanin and holds back the request", async () => {
    await shownWith({
      doc: doc({
        proposal: FOUND,
        held_elsewhere: {
          id: 7,
          number: "G9002-2501",
          name: "Kanel",
          herd: "G9002",
          waiting: null,
        },
      }),
      buyer: "G9001",
    });
    expect(input("Antal födda")).toBeInTheDocument();
    fireEvent.change(input("Antal födda"), {
      target: { value: "6" },
    });
    await wait(250);
    expect(values("Antal födda")).toEqual(LOCK);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-06-01" },
      },
    );
    expect(
      screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Kvar att fylla i: vad som gäller för antal födda."),
    ).toBeInTheDocument();
  });

  const held = {
    id: 7,
    number: "G9002-2501",
    name: "Kanel",
    herd: "G9002",
    waiting: null,
  };
  const buying = () =>
    shownWith(
      { doc: doc({ proposal: FOUND, held_elsewhere: held }), buyer: "G9001" },
      false,
    );

  it("keeps the box and the question mounted while the next answer is awaited, and saves nothing meanwhile", async () => {
    const ask = vi.fn(letterStub);
    await shownWith({ askBreeder: ask });
    askNow();
    const box = screen.getByTestId("ask");
    fireEvent.change(box, { target: { value: "min text" } });
    let later: (answer: Reconciliation) => void = () => undefined;
    vi.mocked(reconcileDocument).mockImplementation(
      () => new Promise((r) => (later = r)),
    );
    type("Namn", "Elsa");
    await wait(250);
    expect(screen.getByTestId("ask")).toBe(box); // not unmounted
    expect(values("Antal födda")).toEqual(LOCK);
    expect(spara()).toBeDisabled();
    await act(async () => later(await answerFor(12, 31, { litter_size: "6" })));
  });

  it("closes the question when the choice is made", async () => {
    const ask = vi.fn(letterStub);
    await shownWith({ askBreeder: ask });
    askNow();
    pick(MISREAD);
    expect(screen.queryByTestId("ask")).toBeNull();
  });

  it("asks the herd of the rabbit compared, as it is typed", async () => {
    const ask = vi.fn(
      (
        text: string | null,
        herd: string | null,
        onDone: () => void,
        blocked: string | boolean,
      ) => (
        <p data-testid="ask" data-blocked={blocked} onClick={onDone}>
          {text && (herd ?? "ingen")}
        </p>
      ),
    );
    await shownWith({ askBreeder: ask });
    askNow();
    expect(screen.getByTestId("ask")).toHaveTextContent("G9001");
    // another rabbit compared: the question about the first is not sent, and gone once the rows are the other's
    // (Codex 2026-12-19); asked again, it goes to its herd
    type("Individnummer i Stamboken", "g9002 2511");
    expect(ask.mock.lastCall?.[3]).toBe(true);
    await wait(250);
    expect(ask.mock.lastCall?.[0]).toBeNull();
    askNow();
    expect(screen.getByTestId("ask")).toHaveTextContent("G9002");
    type("Individnummer i Stamboken", "Elsa");
    await wait(250);
    askNow();
    expect(screen.getByTestId("ask")).toHaveTextContent("ingen");
  });

  it("a choice is for the rabbit it was made for: another with the same difference is asked again", async () => {
    await shownWith({});
    pick(MISREAD);
    expect(radio(MISREAD)).toHaveAttribute("aria-pressed", "true");
    type("Individnummer i Stamboken", "G9002-2511");
    await wait(250);
    expect(radio(MISREAD)).toHaveAttribute("aria-pressed", "false");
  });

  it("in Köpt kanin compares the rabbit the request is for, which cannot be typed over", async () => {
    vi.mocked(createSaleRequest).mockResolvedValue({
      ok: true,
      data: { id: 1, state: "vantar" },
    });
    await buying();
    expect(input("Individnummer i Stamboken")).toHaveAttribute("readonly");
    expect(input("Individnummer i Stamboken")).toHaveValue("G9002-2501");
    type("Antal födda", "6");
    await wait(250);
    pick(MISREAD);
    await wait(250);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-06-01" },
      },
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Ja, registrera försäljningen nu" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    await wait(0);
    const args = vi.mocked(createSaleRequest).mock.lastCall!;
    expect(args[2]).toBe("G9002-2501"); // the number of the request
    expect(args[8]).toEqual({
      compared: expect.objectContaining({ litter_size: "6" }),
      registry_kept: { litter_size: "5" },
      compared_rabbit: 7,
    });
    expect(args[9]).toBe(true); // the seller has signed (#734)
    expect(vi.mocked(reconcileDocument).mock.lastCall![2]).toEqual(
      expect.objectContaining({ individual: "G9002-2501" }), // the same rabbit that was compared
    );
  });

  it("asks the table again when the request is refused, though nothing changed", async () => {
    vi.mocked(createSaleRequest).mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Konflikt", detail: "Ändrat." },
    });
    vi.mocked(findSaleRabbit).mockResolvedValue({
      ok: false,
      problem: { status: 500, title: "Fel", detail: "Nej." },
    });
    await buying();
    pick(MISREAD);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-06-01" },
      },
    );
    await wait(250);
    const before = vi.mocked(reconcileDocument).mock.calls.length;
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Nej eller osäkert, fråga säljaren först",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
    );
    await wait(0);
    expect(createSaleRequest).toHaveBeenCalled();
    await wait(300);
    expect(vi.mocked(reconcileDocument).mock.calls.length).toBeGreaterThan(
      before,
    );
  });
});

describe("CertificateForm: Samma som Stamboken and the genebank's letter (#706, #445)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const rows: Reconciliation["rows"] = {
    name: { registry: "Elsa", status: "osaker", value: "Elsa" },
    sex: { registry: "female", status: "skiljer", value: "female" },
    color: { registry: "blå", status: "ingen", value: "blå" },
    birth_date: {
      registry: "2025-05-10",
      status: "stammer",
      value: "2025-05-10",
    },
    paper_certificate: { registry: "ledigt", status: "ingen" },
    farfar: { registry: "G9003-2011", status: "skiljer", value: "G9003-2011" },
    mother: {
      registry: "G9001-2211 Mira",
      status: "ingen",
      value: "G9001-2211",
    },
  };
  const same = (label: string) => {
    openRow(label);
    return screen.queryByRole("button", {
      name: `Samma som Stamboken: ${label}`,
    });
  };
  const opened = async (
    props: Record<string, unknown> = {},
    d = doc({ proposal: null }),
  ) => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows, checks: [] });
    render(
      <CertificateForm
        itemId={12}
        doc={d}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
        {...props}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    await wait(250);
  };

  it("fills the field with Stamboken's value, in the field's own form", async () => {
    await opened();
    for (const [label, value] of [
      ["Namn", "Elsa"],
      ["Kön", "female"],
      ["Färg", "blå"], // off the genebank's list, still shown
      ["Mor", "G9001-2211"],
    ]) {
      fireEvent.click(same(label)!);
      await wait(250);
      expect(input(label)).toHaveValue(value);
    }
  });

  it("is not offered where the row agrees, has only a word, or has no field", async () => {
    await opened();
    type("Födelsedatum", "2025-05-10");
    await wait(250);
    for (const label of ["Födelsedatum", "Intygsnummer", "Farfar"])
      expect(same(label)).toBeNull();
    for (const row of document.querySelectorAll<HTMLElement>("div[data-row]"))
      expect(within(row).queryAllByRole("button").length).toBeLessThanOrEqual(
        2,
      );
  });

  const letterBox = () =>
    screen.queryByRole("checkbox", { name: /^Börja numren med/ });

  it("#759: an item without a genebank has no box, and takes the letter off the paper's number", async () => {
    await opened();
    expect(letterBox()).toBeNull();
    expect(input("Mor")).toHaveValue("");
    type("Individnummer på pappret", "M1274-2512");
    expect(input("Mor")).toHaveValue("M");
  });

  it("#759: with the box unticked the grandparents are still compared in the genebank", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    render(
      <CertificateForm
        itemId={12}
        doc={doc({
          proposal: {
            fields: {
              farfar: { value: null, source: "avviker", read: "9003 2012" },
            },
            checks: [],
          } as never,
        })}
        colors={["viltgrå"]}
        genebankLetter="M"
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    fireEvent.click(letterBox()!);
    await wait(250);
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({ farfar: "M9003-2012" }),
      "prod",
    );
  });

  it("compares a bare grandparent in the rabbit's genebank, and quotes what was read", async () => {
    const read = { value: null, source: "avviker", read: "9003 2012" };
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: { farfar: { registry: "M9003-2011", status: "skiljer" } },
      checks: [],
    });
    render(
      <CertificateForm
        itemId={12}
        doc={doc({
          proposal: { fields: { farfar: read }, checks: [] } as never,
        })}
        colors={["viltgrå"]}
        genebankLetter="G"
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    type("Individnummer i Stamboken", "M9001-2411");
    await wait(250);
    expect(reconcileDocument).toHaveBeenLastCalledWith(
      12,
      31,
      expect.objectContaining({ farfar: "M9003-2012" }),
      "prod",
    );
    expect(values("Farfar")[0]).toBe("Tolkningen av fotot läste: 9003 2012");
  });

  it("types a name that starts with the genebank's letter once in Mor's search", async () => {
    await opened({ genebankLetter: "G" });
    type("Mor", "GG"); // "G" typed after the shown one
    expect(input("Mor")).toHaveValue("G");
    type("Mor", "Ga");
    expect(input("Mor")).toHaveValue("Ga");
  });

  it("keeps the first letter of a name typed over everything in the field", async () => {
    await opened({ genebankLetter: "G" });
    type("Mor", "Vera");
    type("Mor", "G"); // select all, then the G of "Gamla"
    type("Mor", "Ga");
    expect(input("Mor")).toHaveValue("Ga");
  });

  it("starts the number fields with the genebank's letter, which alone counts as empty", async () => {
    await opened({ genebankLetter: "M" });
    for (const label of [
      "Individnummer i Stamboken",
      "Mor",
      "Far",
      "Individnummer på pappret",
    ])
      expect(input(label)).toHaveValue("M");
    expect(
      screen.getByText(/Kvar att fylla i: individnummer i stamboken/i),
    ).toBeInTheDocument();
    type("Individnummer på pappret", "M1274-2512"); // pasted over the letter
    expect(input("Individnummer på pappret")).toHaveValue("M1274-2512");
    type("Individnummer på pappret", "MM1274-2512"); // pasted after it
    expect(input("Individnummer på pappret")).toHaveValue("M1274-2512");
    type("Individnummer på pappret", "1274-2513");
    expect(input("Individnummer på pappret")).toHaveValue("M1274-2513");
  });

  it.each([
    ["G", "M"],
    ["M", "G"],
  ])(
    "#759: the box (%s) takes away and brings back only the lone letter",
    async (letter, other) => {
      await opened({ genebankLetter: letter });
      const box = letterBox()!;
      expect(box).toHaveAccessibleName(`Börja numren med ${letter}`);
      expect(box).toBeChecked();
      expect(
        screen.queryByRole("button", { name: /(gotlands|melleruds)kanin$/ }),
      ).toBeNull();
      type("Mor", `${other}1274-2401`); // the other genebank's stays (#600)
      type("Individnummer på pappret", "1274-2512");
      fireEvent.click(box);
      expect(box).not.toBeChecked();
      expect(input("Far")).toHaveValue("");
      expect(input("Individnummer i Stamboken")).toHaveValue("");
      expect(input("Mor")).toHaveValue(`${other}1274-2401`);
      expect(input("Individnummer på pappret")).toHaveValue(
        `${letter}1274-2512`,
      );
      type("Far", "1274-2402"); // off: the whole number is the handler's
      expect(input("Far")).toHaveValue("1274-2402");
      fireEvent.click(box);
      expect(input("Far")).toHaveValue("1274-2402");
      expect(input("Individnummer i Stamboken")).toHaveValue(letter);
    },
  );
});

it("fills the three colours and the grandparents from the transcription (#756)", async () => {
  show(
    doc({
      proposal: null,
      interpretation_status: "vantar",
      transcription: {
        ogonfarg: "Brun",
        klofarg: "Mörk",
        bukfarg: "Vit",
        farfar: { genbanksnr: "G9001-2401" },
      },
      transcription_proposal: {
        fields: {
          eye_color: { value: "Brun", source: "läst" },
          claw_color: { value: "Mörk", source: "läst" },
          belly_color: { value: "Vit", source: "läst" },
        },
        checks: [],
      },
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
  );
  expect(input("Ögonfärg")).toHaveValue("Brun");
  expect(input("Klofärg")).toHaveValue("Mörk");
  expect(input("Färg på buken")).toHaveValue("Vit");
  expect(await screen.findByText("G9001-2401")).toBeTruthy();
});

it("keeps the reading's grandparent where the sender wrote none, and names whose the other is (#756)", async () => {
  const api = show(
    doc({
      individual: "G9001-2512",
      proposal: {
        fields: {
          individual: { value: "G9001-2512", source: "läst" },
          farfar: { value: "G9001-2301", source: "läst", read: "G9001-2301" },
          mormor: { value: "G9001-2302", source: "läst", read: "G9001-2302" },
        },
        checks: [],
      },
      transcription: { farfar: { genbanksnr: "G9001-2401" } },
      transcription_proposal: { fields: {}, checks: [] },
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
  );
  expect(await screen.findByText("G9001-2401")).toBeTruthy();
  // grandparents are not compared with the reading, so the two are not called the same
  expect(screen.queryByText(/^Samma i avskriften/)).toBeNull();
  expect(api).toBeTruthy();
  await waitFor(() =>
    expect(
      JSON.stringify(vi.mocked(reconcileDocument).mock.calls.at(-1)),
    ).toContain("G9001-2302"),
  );
});

it("shows a written number the register does not confirm, which the fill leaves empty (#756)", () => {
  show(
    doc({
      proposal: null,
      interpretation_status: "vantar",
      transcription: { far: { genbanksnr: "G9001-2412" } },
      transcription_proposal: {
        fields: {
          father: { value: null, source: "osäker", read: "G9001-2412" },
        },
        checks: [],
      },
    }),
  );
  expect(rowOf("Far")).toHaveTextContent("insändaren skrev G9001-2412");
});

// The server's own proposals, as app/tests/test_inbox_proposal.py (TestTranscriptionReasons) asserts them.
const NOT_COMPARED = [
  "Far: far- och morföräldrarna går inte att jämföra med registrets för G9003-2311.",
  "Mor: far- och morföräldrarna går inte att jämföra med registrets för G9001-2211.",
];
const NOT_TRIED =
  "Individnumret går inte att pröva mot kullen: mor och far är inte bekräftade i Stamboken.";
const written = (
  fields: Proposal["fields"] = {},
  checks: Proposal["checks"] = [],
) => ({
  fields: {
    birth_date: { value: "2025-05-10", source: "läst", read: "250510" },
    father: { value: "G9003-2311", source: "läst", read: "G9003 2311" },
    mother: { value: "G9001-2211", source: "läst", read: "G9001 2211" },
    paper_number: { value: "G9001-2511", source: "läst", read: "G9001 2511" },
    color: { value: "bleighe", source: "läst", read: "bleighe" },
    ...fields,
  } as Proposal["fields"],
  checks: [
    ...checks,
    { ok: true, text: "Intygsnumret är ledigt." },
  ] as Proposal["checks"],
});
// All the member wrote; a test where she wrote less gives its own.
const ALL_WRITTEN = {
  genbanksnr: "G9001",
  ar_kull_individ: "2511",
  intygsnummer: "SYN-501",
  namn: "Nina",
  kon: "Hane",
  fodelsedatum: "250510",
  farg: "bleighe",
  fodda_i_kullen: "6",
  levande_efter_6_veckor: "6",
  far: { genbanksnr: "G9003", ar_kull_individ: "2311" },
  mor: { genbanksnr: "G9001", ar_kull_individ: "2211" },
};
const WROTE = {
  genbanksnr: "G9001",
  ar_kull_individ: "2511",
  fodelsedatum: "250510",
  farg: "bleighe",
  far: ALL_WRITTEN.far,
  mor: ALL_WRITTEN.mor,
};
const transcribed = (
  proposal: Proposal,
  transcription: Record<string, unknown> = WROTE,
  reading: Proposal | null = null,
) =>
  show(
    doc({
      proposal: reading,
      interpretation_status: reading ? "klar" : "vantar",
      transcription,
      transcription_proposal: proposal,
    } as Parameters<typeof doc>[0]),
  );
const toCheck = () =>
  Array.from(
    screen.queryByRole("list", { name: "Det här behöver du kontrollera" })
      ?.children ?? [],
    (li) => li.textContent,
  );
/** What the sender wrote and the form leaves empty says so in its row (#787). */
const leftEmpty = (rows: Record<string, string>) => {
  for (const [label, said] of Object.entries(rows)) {
    expect((input(label) as HTMLInputElement).value).toBe("");
    expect(rowOf(label)).toHaveTextContent(`insändaren skrev ${said}`);
  }
};

it("a right transcription without grandparents is not called wrong (#790)", () => {
  transcribed(
    written(
      {
        father: { value: null, source: "osäker", read: "G9003 2311" },
        mother: { value: null, source: "osäker", read: "G9001 2211" },
        paper_number: { value: null, source: "osäker", read: "G9001 2511" },
      },
      [
        ...NOT_COMPARED.map((text) => ({ ok: false, text })),
        { ok: null, text: NOT_TRIED },
      ],
    ),
  );
  expect(toCheck()).toEqual([...NOT_COMPARED, NOT_TRIED]);
  leftEmpty({
    "Individnummer på pappret": "G9001-2511",
    Far: "G9003-2311",
    Mor: "G9001-2211",
  });
  expect(screen.queryByText(/stämmer inte/)).toBeNull();
});

it("says nothing of grandparents when the litter fills the very parents written (#790)", () => {
  transcribed(
    written(
      {
        father: { value: "G9003-2311", source: "härlett", read: "G9003 2311" },
        mother: { value: "G9001-2211", source: "härlett", read: "G9001 2211" },
      },
      NOT_COMPARED.map((text) => ({ ok: false, text })),
    ),
  );
  expect(screen.queryByText(/går inte att jämföra/)).toBeNull();
  expect(toCheck()).toEqual([]);
});

it("says why a number that does not fit the litter is not filled in (#790)", () => {
  const unfit =
    "Individnumret stämmer inte med kullen. Stamboken ger G9001-2511.";
  transcribed(
    written(
      {
        paper_number: {
          value: null,
          source: "avviker",
          read: "G9001 2521",
          registry: "G9001-2511",
        },
      },
      [{ ok: false, text: unfit }],
    ),
  );
  expect(toCheck()).toEqual([unfit]);
  leftEmpty({
    "Individnummer på pappret": "G9001-2521",
  });
});

it("gives a reason for a date and a colour the server has no check for (#790)", () => {
  transcribed(
    written(
      {
        birth_date: { value: null, source: "osäker", read: "20 maj -25" },
        color: { value: null, source: "osäker", read: "rosa" },
        paper_number: { value: null, source: "osäker", read: "G9001 2511" },
      },
      [{ ok: null, text: NOT_TRIED }],
    ),
  );
  expect(toCheck()).toEqual([
    NOT_TRIED,
    "Födelsedatumet som insändaren skrev går inte att läsa.",
    "Färgen som insändaren skrev finns inte i genbankens lista.",
  ]);
  leftEmpty({
    "Individnummer på pappret": "G9001-2511",
    Födelsedatum: "20 maj -25",
    Färg: "rosa",
  });
});

it("says once that the date cannot be read (#786)", () => {
  const unread =
    "Individnumret går inte att pröva mot kullen: födelsedatumet går inte att läsa.";
  transcribed(
    written(
      {
        birth_date: { value: null, source: "osäker", read: "20 maj -25" },
        paper_number: { value: null, source: "osäker", read: "G9001 2511" },
      },
      [{ ok: null, text: unread }],
    ),
  );
  expect(toCheck()).toEqual([unread]);
});

it("shows the litters listed for parents she did not write, as information (#801)", () => {
  const litter = "Kull i Stamboken: född 2025-05-10, far G9003-2311.";
  transcribed(written({}, [{ ok: null, text: litter }]));
  expect(toCheck()).toEqual([litter]);
});

it("does not call Okänt unreadable, or repeat her own number as Stamboken's (#786)", () => {
  transcribed(
    written({
      sex: { value: null, source: "osäker", read: "Okänt" },
      paper_number: {
        value: null,
        source: "avviker",
        read: "G9001 2511",
        registry: "G9001-2511",
      },
    }),
    { ...WROTE, kon: "Okänt" },
  );
  expect(toCheck()).toEqual(["Insändaren har valt Okänt som kön."]);
  leftEmpty({
    "Individnummer på pappret": "G9001-2511",
    Kön: "Okänt",
  });
});

it("tells two equal counts in the litter apart (#790)", () => {
  const counts = [
    "Födda i kullen: Stamboken har 5, intyget säger 6.",
    "Levande efter 6 veckor: Stamboken har 5, intyget säger 6.",
  ];
  const count = { value: null, source: "avviker", read: "6", registry: 5 };
  transcribed(
    written(
      { litter_size: count, litter_size6w: count } as Proposal["fields"],
      counts.map((text) => ({ ok: false, text })),
    ),
    { ...WROTE, fodda_i_kullen: "6", levande_efter_6_veckor: "6" },
  );
  expect(toCheck()).toEqual(counts);
  leftEmpty({
    "Antal födda": "6",
    "Levande efter 6 veckor": "6",
  });
});

it("another genebank's number, or another rabbit's, is named beside the one filled in (#790)", () => {
  transcribed(
    written(
      {
        father: { value: "G9003-2311", source: "härlett", read: "M9003 2311" },
        mother: { value: "G9001-2211", source: "härlett", read: "G9002 2211" },
      },
      NOT_COMPARED.map((text) => ({ ok: false, text })),
    ),
  );
  expect(toCheck()).toEqual([
    ...NOT_COMPARED,
    "Insändaren skrev M9003 2311 som far, men Stamboken har G9003-2311.",
    "Insändaren skrev G9002 2211 som mor, men Stamboken har G9001-2211.",
  ]);
});

it("names a grandparent that is not the registered rabbit's, which no check says (#790)", () => {
  transcribed(
    written({
      individual: { value: "G9001-2511", source: "läst", read: "G9001 2511" },
      farfar: {
        value: null,
        source: "avviker",
        read: "G9002-2011",
        registry: "G9003-2011",
      },
      farmor: { value: "G9003-2012", source: "läst", read: "G9003 2012" },
    }),
  );
  expect(toCheck()).toEqual([
    "Insändaren skrev G9002-2011 som farfar, men Stamboken har G9003-2011.",
  ]);
});

it("compares and lists only what the member wrote, not what the register added (#790)", () => {
  transcribed(
    written({
      father: { value: null, source: "osäker", read: "G9003 2311" },
      litter_size: { value: 5, source: "härlett" },
    }),
    { fodelsedatum: "250510" },
    {
      fields: {
        birth_date: { value: "2025-05-10", source: "läst", read: "250510" },
      },
      checks: [],
    },
  );
  expect(screen.queryByText("Att avgöra")).toBeNull();
});

it("lists what is left out when the server answers only with the rabbit (#790)", () => {
  const digital = "G9001-2511 finns redan med digitalt intyg.";
  transcribed(
    {
      fields: {
        individual: { value: "G9001-2511", source: "läst", read: "G9001 2511" },
      },
      checks: [{ ok: true, text: digital }],
    },
    ALL_WRITTEN,
  );
  expect(toCheck()).toEqual([digital]);
  leftEmpty({
    Namn: "Nina",
    Kön: "Hane",
    Födelsedatum: "250510",
    Far: "G9003-2311",
  });
});

it("names what else is left out, and links the rabbit holding the certificate number (#790)", () => {
  const held = "Intygsnumret SYN-501 finns redan på G9001-2212.";
  transcribed(
    written(
      {
        paper_certificate: {
          value: null,
          source: "avviker",
          read: "SYN-501",
        },
        sex: {
          value: null,
          source: "avviker",
          read: "Hane",
          registry: "female",
        },
        name: {
          value: null,
          source: "avviker",
          read: "Nina",
          registry: "Mira",
        },
      },
      [{ ok: false, text: held, rabbit: "G9001-2212" }],
    ),
    { ...WROTE, intygsnummer: "SYN-501", namn: "Nina", kon: "Hane" },
  );
  leftEmpty({
    Intygsnummer: "SYN-501",
    Namn: "Nina",
    Kön: "Hane",
  });
  expect(
    screen.getByRole("link", { name: "Öppna G9001-2212 i ny flik" }),
  ).toHaveAttribute("href", "/stamboken/individ/G9001-2212");
});

it('a grandparent from the transcription says so, and offers "Intyget är fel" (#756 with #763)', async () => {
  vi.mocked(reconcileDocument).mockResolvedValue({
    rows: { farfar: { registry: "G9001-2301", status: "skiljer" } },
    checks: [],
  });
  show(
    doc({
      individual: "G9001-2512",
      proposal: {
        fields: { individual: { value: "G9001-2512", source: "läst" } },
        checks: [],
      },
      transcription: { farfar: { genbanksnr: "G9001-2401" } },
      transcription_proposal: { fields: {}, checks: [] },
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Pappersintyg på en kanin som finns",
    }),
  );
  type("Individnummer i Stamboken", "G9001-2512");
  await waitFor(() => expect(question("Farfar")).not.toBeNull());
  expect(values("Farfar")).toEqual([
    "I avskriften står: G9001-2401",
    "I Stamboken står: G9001-2301",
  ]);
  pick(WRONG);
  expect(radio(WRONG)).toHaveAttribute("aria-pressed", "true");
});

describe("#809: an answer for each row, about what the paper says", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const TIP = "Numret börjar med 22, så kaninen är född 2022.";
  const BORN = "2022-06-01";
  // Jonas's case: the paper has the name right and the birth date wrong
  const READ: Proposal = {
    fields: {
      individual: { value: "G9001-2219", source: "läst", read: "G9001 2219" },
      paper_number: { value: "G9001-2219", source: "läst", read: "G9001 2219" },
      paper_certificate: { value: "990030", source: "läst", read: "990030" },
      name: {
        value: null,
        source: "avviker",
        read: "Fårö Runa",
        registry: "Runa",
      },
      birth_date: {
        value: null,
        source: "avviker",
        read: "200101",
        registry: BORN,
      },
      sex: { value: null, source: "osäker", read: "Hona" },
      color: { value: null, source: "osäker", read: "Gulgrön" },
    },
    checks: [],
  };
  const status = (typed: string, theirs: string, read = true) =>
    !typed
      ? read
        ? "osaker"
        : "ingen"
      : typed === theirs
        ? "stammer"
        : "skiljer";
  const respond = async (
    _item: number,
    _doc: number,
    typed: Record<string, string>,
  ): Promise<Reconciliation> => ({
    rows: {
      name: {
        registry: "Runa",
        value: "Runa",
        status: status(typed.name, "Runa"),
        may_change: true,
        rabbit: 5,
      },
      birth_date: {
        registry: BORN,
        value: BORN,
        status: status(typed.birth_date, BORN),
        ...(typed.birth_date && !typed.birth_date.startsWith("2022")
          ? { tip: TIP }
          : {}),
      },
      sex: { registry: "female", value: "female", status: "osaker" },
      color: { registry: "viltgrå", value: "viltgrå", status: "osaker" },
      farfar: {
        registry: "G9003-2011",
        link: "G9003-2011",
        status: status(typed.farfar, "G9003-2011", false),
      },
    },
    checks: [],
    holder: "G9005",
  });
  const letter = vi.fn(letterStub);
  const open = async (
    changes: Partial<InboxDocument> = {},
    extra: Partial<React.ComponentProps<typeof CertificateForm>> = {},
  ) => {
    vi.mocked(reconcileDocument).mockImplementation(respond);
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: READ, ...changes })}
        colors={["viltgrå"]}
        canSave
        askBreeder={letter}
        onSaved={() => undefined}
        onSkip={() => undefined}
        {...extra}
      />,
    );
    await settle();
  };
  const settle = async () => {
    await wait(250); // the comparison, and again with what was read in the boxes
    await wait(250);
    await wait(250); // the trial
  };
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const saved = async () => {
    fireEvent.click(spara());
    await wait(0);
    return vi.mocked(saveCertificate).mock.lastCall?.[2];
  };
  const box = () => screen.queryByTestId("ask") as HTMLTextAreaElement;

  it("asks about what was read, each row with its values, and the year the number carries", async () => {
    await open();
    expect(values("Namn")).toEqual([
      "På intyget står: Fårö Runa",
      "I Stamboken står: Runa",
    ]);
    expect(values("Födelsedatum")).toEqual([
      "På intyget står: 2020-01-01",
      `I Stamboken står: ${BORN}`,
    ]);
    expect(question("Födelsedatum")).toHaveTextContent(TIP);
    expect(question("Namn")).not.toHaveTextContent(TIP);
    expect(input("Födelsedatum")).toHaveValue("2020-01-01");
    // read as Stamboken has it, or as no colour of the list: written off the photo, as before
    expect(question("Kön")).toBeNull();
    expect(question("Färg")).toBeNull();
    expect(input("Kön")).toHaveValue("");
    // the birth date is never changed from here
    expect(radio(CHANGE, "Namn")).toBeInTheDocument();
    expect(radio(CHANGE, "Födelsedatum")).toBeNull();
    expect(spara()).toBeDisabled();
  });

  it("saves the name from the paper and the birth date as wrong on it", async () => {
    await open();
    pick(CHANGE, "Namn");
    await settle();
    expect(spara()).toBeDisabled(); // one row left
    pick(WRONG, "Födelsedatum");
    await settle();
    const body = {
      compared: expect.objectContaining({
        name: "Fårö Runa",
        birth_date: "2020-01-01",
      }),
      registry_changed: { name: "Runa", rabbit: 5 },
      registry_kept: { birth_date: BORN },
      paper_wrong: ["birth_date"],
    };
    expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject(body);
    expect(await saved()).toMatchObject(body);
  });

  it("has a field for a grandparent that was wrong and cannot be read, and saves with it (#870)", async () => {
    for (const farfar of [
      undefined,
      { value: null, source: "osäker" as const, read: "G90?" },
    ]) {
      await open({
        proposal: { ...READ, fields: { ...READ.fields, farfar } } as Proposal,
      });
      expect(screen.queryByLabelText("Farfar")).toBeNull(); // written on the photo, as before
      vi.mocked(reconcileDocument).mockImplementation(
        async (item, id, typed) => ({
          ...(await respond(item, id, typed)),
          wrong_before: ["farfar"],
        }),
      );
      pick(WRONG, "Namn");
      pick(WRONG, "Födelsedatum");
      await settle();
      expect(spara()).toBeDisabled();
      expect(screen.getByText(/Kvar att fylla i/)).toHaveTextContent("farfar");
      type("Farfar", "G9003-2011");
      await settle();
      const body = {
        seen_wrong_before: ["farfar"],
        compared: expect.objectContaining({ farfar: "G9003-2011" }),
      };
      expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject(body);
      expect(await saved()).toMatchObject(body);
      cleanup();
    }
  });

  it("writes no letter about a sold rabbit before it is saved, and takes a corrected copy (#879)", async () => {
    await open();
    pick(WRONG, "Namn");
    pick(WRONG, "Födelsedatum");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: TELL }));
    expect(box()).not.toBeNull();
    vi.mocked(reconcileDocument).mockImplementation(
      async (item, id, typed) => ({
        ...(await respond(item, id, typed)),
        wrong_before: ["farfar"],
        sold: true,
      }),
    );
    type("Namn", "Fårö Runa 2"); // compared again: sold meanwhile
    await settle();
    pick(WRONG, "Namn");
    await settle();
    expect(
      screen.queryByRole("button", { name: /pappret behöver rättas/ }),
    ).toBeNull();
    expect(box()).toBeNull(); // the letter that was open goes too
    expect(screen.getByText(/^Kaninen är såld\. Spara först/)).toBeVisible();
    const gone = () => screen.queryByLabelText(/^Originalet är borta/);
    expect(gone()).toBeNull(); // it is wrong still
    pick(MISREAD, "Namn");
    pick(MISREAD, "Födelsedatum");
    type("Farfar", "G9003-2011");
    fireEvent.click(gone()!);
    await settle();
    expect(await saved()).toMatchObject({ original_gone: true });
  });

  it("uses what the handler reads on the photo, not the misreading", async () => {
    await open();
    pick(WRONG, "Födelsedatum");
    pick(MISREAD, "Namn");
    type("Födelsedatum", "2021-01-01");
    await settle();
    // the answer was about another date
    expect(radio(WRONG, "Födelsedatum")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(radio(MISREAD, "Namn")).toHaveAttribute("aria-pressed", "true");
    expect(values("Födelsedatum")[0]).toBe("På intyget står: 2021-01-01");
    pick(WRONG, "Födelsedatum");
    await settle();
    expect(input("Födelsedatum")).toHaveValue("2021-01-01"); // an answer writes nothing in the box
    fireEvent.click(screen.getByRole("button", { name: TELL }));
    expect(box().value).toBe(
      "Hej! Pappersintyget för G9001-2219 har fel uppgifter och behöver rättas:\n" +
        `- Födelsedatum: på intyget 2021-01-01, rätt är ${BORN}. ${TIP}\n` +
        "Kontrollera hela intyget. Rätta sedan samma papper: stryk eller måla över det som är fel och skriv det rätta. Svara på det här mejlet med ett nytt foto.",
    );
    expect(await saved()).toMatchObject({
      compared: expect.objectContaining({ birth_date: "2021-01-01" }),
      registry_kept: { birth_date: BORN, name: "Runa" },
      paper_wrong: ["birth_date"],
    });
  });

  it("writes to the breeder about the rows with Vet inte only, and stays locked", async () => {
    await open();
    pick(CHANGE, "Namn");
    pick(UNSURE, "Födelsedatum");
    expect(box()).toBeNull(); // the arrow keys pass over the answers: nothing opens by itself
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
    );
    expect(box().dataset.herd).toBe("G9001");
    expect(box().value).toContain(
      `- Födelsedatum: på intyget 2020-01-01, i Stamboken ${BORN}. ${TIP}`,
    );
    expect(box().value).not.toContain("Namn");
    await settle();
    expect(spara()).toBeDisabled();
    // it has an answer: not asked for one again
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent(
      "Du har svarat Vet inte om födelsedatum. Byt svar när du vet vad som gäller.",
    );
    pick(UNSURE, "Namn"); // the letter asks about it too
    expect(box().value).toMatch(/- Namn: .*\n- Födelsedatum: /);
  });

  it("drops the question when the box says what Stamboken has, and leaves an emptied box empty", async () => {
    await open();
    type("Födelsedatum", BORN);
    type("Namn", "");
    await settle();
    expect(question("Födelsedatum")).toBeNull();
    expect(question("Namn")).toBeNull();
    expect(input("Namn")).toHaveValue("");
    expect(spara()).toBeEnabled();
  });

  it("keeps the question and its answer while the next comparison is awaited", async () => {
    await open();
    pick(WRONG, "Födelsedatum");
    let later: () => void = () => undefined;
    vi.mocked(reconcileDocument).mockImplementation(
      (...args) =>
        new Promise(
          (done) =>
            (later = () =>
              void respond(
                args[0],
                args[1],
                args[2] as Record<string, string>,
              ).then(done)),
        ),
    );
    type("Namn", "Runa");
    await wait(250);
    expect(question("Födelsedatum")).not.toBeNull();
    expect(radio(WRONG, "Födelsedatum")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(spara()).toBeDisabled();
    await act(async () => later());
    expect(spara()).toBeEnabled();
  });

  it("has the sender's words in the box once the form is filled with them", async () => {
    await open({
      transcription: { fodelsedatum: "210101" },
      transcription_proposal: {
        fields: {
          birth_date: {
            value: null,
            source: "avviker",
            read: "210101",
            registry: BORN,
          },
        },
        checks: [],
      },
    });
    expect(input("Födelsedatum")).toHaveValue("2020-01-01");
    expect(opened("Födelsedatum")).toHaveTextContent("210101");
    fireEvent.click(
      screen.getByRole("button", { name: "Använd insändarens uppgifter" }),
    );
    await settle();
    expect(input("Födelsedatum")).toHaveValue("2021-01-01");
    expect(input("Namn")).toHaveValue("Fårö Runa"); // she wrote none: the reading's
  });

  it("reads a number without its letter as the genebank's, and asks about none that is no number", async () => {
    const father = async (read: string, theirs: string) => {
      vi.mocked(reconcileDocument).mockImplementation(
        async (_item, _doc, typed) => ({
          rows: {
            father: {
              registry: theirs,
              value: theirs,
              status: status(String(typed.father), theirs) as RowStatus,
            },
          },
          checks: [],
        }),
      );
      render(
        <CertificateForm
          itemId={12}
          doc={doc({
            proposal: {
              ...READ,
              fields: {
                ...READ.fields,
                father: { value: null, source: "osäker", read },
              },
            },
          })}
          colors={["viltgrå"]}
          canSave
          onSaved={() => undefined}
          onSkip={() => undefined}
        />,
      );
      await settle();
    };
    await father("9002 2311", "G9002-2311");
    expect(question("Far")).toBeNull(); // the same rabbit
    cleanup();
    await father("9002 2312", "G9002-2311");
    expect(values("Far")[0]).toBe("På intyget står: G9002-2312");
    cleanup();
    await father("9002 23-1-1", "G9002-2311");
    expect(question("Far")).toBeNull();
    expect(input("Far")).toHaveValue("G"); // only the letter
  });

  it("does not take a year of the last century for one to come", async () => {
    await open({
      proposal: {
        ...READ,
        fields: {
          ...READ.fields,
          birth_date: { value: null, source: "avviker", read: "980501" },
        },
      },
    });
    expect(input("Födelsedatum")).toHaveValue("");
    expect(question("Födelsedatum")).toBeNull();
  });

  it("keeps the rows and their answers while the photo is read again", async () => {
    vi.mocked(reconcileDocument).mockImplementation(respond);
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    const at = (proposal: Proposal | null) => (
      <CertificateForm
        itemId={12}
        doc={doc({ proposal })}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
      />
    );
    const { rerender } = render(at(READ));
    await settle();
    type("Antal födda", "9"); // a touched form is not filled anew
    pick(WRONG, "Födelsedatum");
    for (const proposal of [null, READ]) {
      rerender(at(proposal));
      await settle();
      expect(radio(WRONG, "Födelsedatum")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(question("Namn")).toBeInTheDocument();
      expect(spara()).toBeDisabled();
    }
  });

  it("the letter has its own rows only, as they stand, and does not open again by itself", async () => {
    await open();
    pick(UNSURE, "Namn");
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
    );
    const first = box().value;
    pick(WRONG, "Födelsedatum");
    expect(box().value).toBe(first);
    type("Namn", "Fårö Runan"); // not answered yet
    await settle();
    expect(box()).toBeNull();
    type("Namn", "Fårö Runa");
    await settle();
    expect(radio(UNSURE, "Namn")).toHaveAttribute("aria-pressed", "true");
    expect(box()).toBeNull();
  });

  it("puts no unconfirmed reading in the boxes of a new rabbit or a bought one", async () => {
    await open({}, { buyer: "G9002" });
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    await settle();
    expect(input("Födelsedatum")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Köpt kanin" }));
    await settle();
    expect(input("Födelsedatum")).toHaveValue("");
    expect(question("Födelsedatum")).toBeNull();
  });

  it("takes the handler to the row's box, and a grandparent that differs has one", async () => {
    await open({
      proposal: {
        ...READ,
        fields: {
          ...READ.fields,
          farfar: { value: null, source: "avviker", read: "G9004 2011" },
        },
      },
    });
    expect(values("Farfar")[0]).toBe("På intyget står: G9004-2011");
    fireEvent.click(
      within(question("Farfar")!).getByRole("button", {
        name: "Står det något annat på fotot? Skriv själv",
      }),
    );
    expect(input("Farfar")).toHaveFocus();
    type("Farfar", "G9005-2011");
    await settle();
    expect(values("Farfar")[0]).toBe("På intyget står: G9005-2011");
    pick(WRONG, "Farfar");
    fireEvent.click(screen.getByRole("button", { name: TELL }));
    expect(box().value).toContain(
      "- Farfar: på intyget G9005-2011, rätt är G9003-2011",
    );
    type("Farfar", "9003-2011"); // as Stamboken has it: no question, but the box stays
    await settle();
    expect(question("Farfar")).toBeNull();
    expect(input("Farfar")).toHaveValue("G9003-2011");
  });
});

describe("#809: a new rabbit whose father has another farfar in Stamboken", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const READ: Proposal = {
    fields: {
      // unsure while the parents confirm no litter
      paper_number: { value: null, source: "osäker", read: "G9001 2511" },
      father: { value: null, source: "avviker", read: "G9002 2311" },
      farfar: {
        value: null,
        source: "avviker",
        read: "G9003 1911",
        registry: "G9002-2015",
        name: "Stamfar",
      },
    },
    checks: [],
  };
  const respond = async (
    _item: number,
    _doc: number,
    typed: Record<string, string>,
  ): Promise<Reconciliation> => ({
    rows: {
      father: typed.father
        ? { registry: "G9002-2311 Far", status: "stammer", link: "G9002-2311" }
        : { registry: null, status: "osaker" },
      farfar: typed.father
        ? {
            registry: "G9002-2015 Gustav",
            link: "G9002-2015",
            known: true,
            status: typed.farfar === "G9002-2015" ? "stammer" : "skiljer",
          }
        : { registry: null, status: "ingen" },
      // a misfit number is no question here: it has its own checks
      paper_number: { registry: "Stamboken ger G9001-2512", status: "skiljer" },
      color: { registry: "finns inte", status: "skiljer" },
    },
    checks: [],
  });
  const shownForm = ({
    proposal = READ,
    canSave = true,
    asked = null as number | null,
    ask = letterStub,
    buyer = undefined as string | undefined,
    more = {} as Partial<InboxDocument>,
  }) => (
    <CertificateForm
      itemId={12}
      canBuy={!!buyer}
      buyer={buyer}
      doc={doc({ proposal, new_paper_asked: asked, ...more })}
      colors={["viltgrå"]}
      canSave={canSave}
      lockNote={<p>Klicka på Arbeta vidare</p>}
      askBreeder={ask}
      onSaved={() => undefined}
      onSkip={() => undefined}
    />
  );
  const open = async (proposal = READ, buyer?: string) => {
    vi.mocked(reconcileDocument).mockImplementation(respond);
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
    const view = render(shownForm({ proposal, buyer }));
    await wait(250);
    return view;
  };
  const box = () => screen.getByTestId("ask") as HTMLTextAreaElement;

  it("asks at once, with the paper's rabbit and Stamboken's by name", async () => {
    await open();
    expect(input("Far")).toHaveValue("G9002-2311");
    expect(values("Farfar")).toEqual([
      "På intyget står: G9003-1911 Stamfar",
      "I Stamboken står: G9002-2015 Gustav",
    ]);
    expect(radio(CHANGE)).toBeNull();
    expect(document.querySelectorAll("[data-question]")).toHaveLength(1); // no other row is asked about
  });

  it("asks the breeder of the number on the paper for a corrected certificate", async () => {
    await open();
    // one uncertain reading is a guess: the number is looked at before a mail goes to its herd
    pick(UNSURE);
    fireEvent.click(screen.getByRole("button", { name: "G9001-2511 (fotot)" }));
    await wait(250);
    askNow();
    expect(
      screen.getByRole("region", { name: "När du sparar" }),
    ).toHaveTextContent("Du har svarat Vet inte om farfar.");
    expect(box().dataset.herd).toBe("G9001");
    expect(box().value).toBe(
      "Hej! Vi lägger in pappersintyget för G9001-2511 i Stamboken. Intyget och Stamboken skiljer sig åt:\n" +
        "- Farfar: på intyget G9003-1911 Stamfar, i Stamboken G9002-2015 Gustav\n" +
        "Vilket är rätt? Kontrollera hela intyget. Är det fel: rätta samma papper och svara på det här mejlet med ett nytt foto. Är Stamboken fel: skriv vad som är rätt.",
    );
    // the form is still there to edit, and the question follows it
    type("Farfar", "G9002-2015");
    await wait(250);
    expect(question("Farfar")).toBeNull();
    expect(screen.queryByTestId("ask")).toBeNull();
  });

  const fillNew = async () => {
    type("Individnummer på pappret", "G9001-2511");
    type("Intygsnummer", "P-1");
    type("Mor", "G9001-2211");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await wait(250);
  };
  const spara = () =>
    screen.getByRole("button", { name: /^Spara (och nästa|kaninen och)/ });

  it("is saved without the certificate that is wrong, and the letter comes after (#870)", async () => {
    await open();
    await fillNew();
    pick(WRONG, "Farfar");
    await wait(250);
    const note = screen.getByText(
      "Kaninen registreras. Intyget läggs in när det är rättat.",
    );
    expect(spara().closest("form")).toContainElement(note);
    expect(
      screen.queryByRole("button", { name: /^Skriv till uppfödaren/ }),
    ).toBeNull();
    fireEvent.click(spara());
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      action: "ny_kanin",
      registry_kept: { farfar: "G9002-2015 Gustav" },
      paper_wrong: ["farfar"],
    });
  });

  it("saves a bought rabbit and its sale also from a paper that is wrong (Jonas 2026-12-31)", async () => {
    await open(READ, "G9005");
    await fillNew();
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    pick(WRONG, "Farfar");
    await wait(250);
    expect(
      screen.getByText(/^Kaninen registreras\. Intyget läggs in/),
    ).toHaveTextContent(
      "Försäljningen registreras också. Är köparen eller säljdatumet osäkert: fråga säljaren innan du sparar.",
    );
    expect(spara()).toBeEnabled();
    // written once the rabbit is saved (PaperWaits)
    expect(
      screen.queryByRole("button", { name: /^Skriv till upp/ }),
    ).toBeNull();
    fireEvent.click(spara());
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      action: "ny_kanin",
      paper_wrong: ["farfar"],
      sale: { buyer: "G9005", date: "2026-06-01" },
    });
  });

  describe("#869: what is likeliest, a slip or another father or mother", () => {
    type Kind = "skrivfel" | "foralder" | "oklart";
    // the letter about a wrong paper is written after Spara (#870, PaperWaits)
    const advise = async (
      farfar: Kind,
      morfar?: Kind | "stammer",
      ask = letterStub,
      buyer: string | undefined = "G9005",
      more: Partial<InboxDocument> = {},
    ) => {
      vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
      vi.mocked(reconcileDocument).mockImplementation(
        async (item, id, typed) => {
          const { rows, checks } = await respond(item, id, typed);
          rows.farfar!.advice = {
            kind: farfar,
            text: "Kan vara fel far. G9004-2311 Nils har föräldrarna som står på intyget.",
            ...(farfar === "skrivfel" && { same_as: "morfar" }),
          };
          if (morfar) {
            rows.mother = { registry: "G9001-2211 Mor", status: "stammer" };
            rows.morfar = {
              registry: "G9001-2015 Sten",
              known: true,
              ...(morfar === "stammer"
                ? { status: morfar }
                : {
                    status: "skiljer",
                    advice: { kind: morfar, text: "Råd om morfar." },
                  }),
            };
          }
          return { rows, checks };
        },
      );
      const fields = morfar && {
        mother: { value: null, source: "avviker", read: "G9001 2211" },
        morfar: {
          value: null,
          source: "avviker",
          read: "G9003 1912",
          registry: "G9001-2015",
        },
      };
      render(
        shownForm({
          proposal: { ...READ, fields: { ...READ.fields, ...fields } } as never,
          ask,
          buyer,
          more,
        }),
      );
      await wait(250);
      type("Individnummer på pappret", "G9001-2511");
      await wait(250);
    };
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    const WHO_FATHER =
      "Vem är far till kaninen? Svara på det här mejlet med hans nummer.";
    const OR_CORRECT =
      " Kontrollera hela intyget. Är något fel: rätta samma papper och skicka med ett nytt foto.";

    it("is said on the row, and chooses nothing", async () => {
      await advise("foralder");
      expect(question("Farfar")).toHaveTextContent(
        "Kan vara fel far. G9004-2311 Nils har föräldrarna som står på intyget.",
      );
      for (const answer of [WRONG, MISREAD, UNSURE])
        expect(radio(answer, "Farfar")).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      expect(spara()).toBeDisabled();
    });

    it("leaves out what the checks say of a row once the certificate is said to be wrong there (#870)", async () => {
      await advise("foralder", undefined, letterStub, "");
      vi.mocked(reconcileDocument).mockImplementation(
        async (item, id, typed) => ({
          ...(await respond(item, id, typed)),
          checks: [
            { ok: false, text: "Olika föräldrar.", about: ["farfar"] },
            { ok: true, text: "Intygsnumret är ledigt." },
          ],
        }),
      );
      await fillNew();
      expect(screen.getByText("Olika föräldrar.")).toBeVisible();
      pick(WRONG, "Farfar");
      await wait(250);
      expect(screen.queryByText("Olika föräldrar.")).toBeNull();
      expect(screen.getByText("Intygsnumret är ledigt.")).toBeVisible();
    });

    it("warns at Spara that it may be another father, of a rabbit that is registered (#870)", async () => {
      await advise("foralder", undefined, letterStub, "");
      await fillNew();
      pick(WRONG, "Farfar");
      await wait(250);
      expect(
        screen.getByText(/Kaninen registreras\. Intyget läggs in/),
      ).toHaveTextContent(
        "Kontrollera vem som är far: det kan vara en annan kanin.",
      );
      expect(spara()).toBeEnabled();
    });

    it("asks the breeder who the father is, without naming one that fits", async () => {
      await advise("foralder");
      pick(UNSURE, "Farfar");
      await wait(250);
      click("Skriv frågan till uppfödaren");
      expect(box().value).toBe(
        "Hej! Vi lägger in pappersintyget för G9001-2511 i Stamboken. Intyget och Stamboken skiljer sig åt:\n" +
          "- Farfar: på intyget G9003-1911 Stamfar, i Stamboken G9002-2015 Gustav\n" +
          WHO_FATHER +
          OR_CORRECT,
      );
    });

    it("says in the question that the same rabbit stands in two boxes (#880)", async () => {
      await advise("skrivfel");
      pick(UNSURE, "Farfar");
      await wait(250);
      click("Skriv frågan till uppfödaren");
      expect(box().value).toContain(
        "- Farfar: på intyget står G9003-1911 Stamfar, samma kanin som morfar. I Stamboken är farfar G9002-2015 Gustav. Numret är troligen avskrivet från fel ruta.\n",
      );
    });

    it("says nothing of two boxes while it is open what the other one says (#880)", async () => {
      const morfar = (read: string) => ({
        morfar: { value: null, source: "avviker", read, registry: read },
      });
      await advise("skrivfel", "stammer", letterStub, "G9005", {
        proposal: {
          ...READ,
          fields: { ...READ.fields, ...morfar("G9003-1911") },
        } as never,
        transcription: { morfar: { genbanksnr: "G9003-1912" } } as never,
        transcription_proposal: {
          fields: morfar("G9003-1912"),
          checks: [],
        } as never,
      });
      pick(UNSURE, "Farfar");
      await wait(250);
      click("Skriv frågan till uppfödaren");
      expect(box().value).toContain("- Farfar: på intyget G9003-1911 Stamfar,");
      expect(box().value).not.toContain("samma kanin");
    });

    it("asks for both in one letter when the father may be another and morfar is a slip", async () => {
      await advise("foralder", "skrivfel");
      pick(UNSURE, "Farfar");
      pick(UNSURE, "Morfar");
      await wait(250);
      click("Skriv frågan till uppfödaren");
      expect(box().value).toContain(
        WHO_FATHER +
          "\nVilket är rätt för morfar? Kontrollera hela intyget. Är det fel: rätta samma papper",
      );
    });

    it("asks for the advice again, with the row that was misread", async () => {
      await advise("foralder", "skrivfel");
      const sent = () => vi.mocked(reconcileDocument).mock.lastCall?.[2];
      expect(sent()).toMatchObject({ misread: "" });
      pick(MISREAD, "Morfar");
      await wait(250);
      expect(sent()).toMatchObject({ misread: "morfar", morfar: "G9003-1912" });
      pick(WRONG, "Morfar");
      await wait(250);
      expect(sent()).toMatchObject({ misread: "" });
    });

    it("holds the open letter until the advice counts the row said to be misread", async () => {
      const ask = vi.fn(letterStub);
      await advise("skrivfel", "skrivfel", ask);
      pick(UNSURE, "Farfar");
      await wait(250);
      click("Skriv frågan till uppfödaren");
      const blocked = () => ask.mock.lastCall?.[3];
      expect(blocked()).toBe(false);
      vi.mocked(reconcileDocument).mockResolvedValue(null); // the request fails
      pick(MISREAD, "Morfar");
      expect(blocked()).toBe(true); // before it is even sent
      await wait(250);
      expect(blocked()).toMatch(/\S/); // says why
    });
  });

  it("asks about farfar once the handler has written a father whose number was one character off (#856)", async () => {
    await open({
      ...READ,
      fields: {
        ...READ.fields,
        father: { value: null, source: "osäker", read: "G9012 2311" },
      },
    });
    expect(input("Far")).toHaveValue(""); // never filled in with the rabbit it may be
    expect(question("Farfar")).toBeNull();
    type("Far", "G9002-2311");
    await wait(250);
    expect(values("Farfar")).toEqual([
      "På intyget står: G9003-1911 Stamfar",
      "I Stamboken står: G9002-2015 Gustav",
    ]);
    expect(spara()).toBeDisabled();
  });

  // Codex 2026-12-30: the proposal takes a number one character off for the registry's
  const nearly = (read: string, number?: string): Proposal => ({
    ...READ,
    fields: {
      ...READ.fields,
      father: { value: "G9002-2311", source: "läst", read: "G9002 2311" },
      farfar: { value: "G9002-2015", source: "härlett", read, number },
    },
  });

  it("asks about a farfar one character off, and may be saved when the paper is what is wrong", async () => {
    vi.mocked(reconcileDocument).mockClear();
    await open(nearly("G9012 2015"));
    await fillNew();
    expect(values("Farfar")).toEqual([
      "På intyget står: G9012-2015",
      "I Stamboken står: G9002-2015 Gustav",
    ]);
    expect(spara()).toBeDisabled();
    pick(WRONG, "Farfar");
    await wait(250);
    expect(spara()).toBeEnabled();
    pick(MISREAD, "Farfar");
    await wait(250);
    fireEvent.click(spara());
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      compared: expect.objectContaining({ farfar: "G9012-2015" }),
      registry_kept: { farfar: "G9002-2015 Gustav" },
    });
  });

  it("asks about it also where the number was read with spaces in it", async () => {
    await open(nearly("G9012 20 15", "G9012-2015")); // as handwritten, and as the proposal parsed it
    await fillNew();
    // quoted as it stands, since it has another shape
    expect(values("Farfar")[0]).toBe("Tolkningen av fotot läste: G9012 20 15");
    expect(spara()).toBeDisabled();
    expect(vi.mocked(reconcileDocument).mock.lastCall?.[2]).toMatchObject({
      farfar: "G9012-2015",
    });
  });

  it("asks nothing where a letter was read as a digit or the number is the registry's", async () => {
    for (const read of ["G9OO2 2015", "G9002 2015"]) {
      await open(nearly(read));
      await fillNew();
      expect(question("Farfar")).toBeNull();
      expect(spara()).toBeEnabled();
      cleanup();
    }
  });

  it("compares a rabbit in Stamboken with the registry's number, as before", async () => {
    await open(nearly("G9012 2015"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    await wait(250);
    expect(vi.mocked(reconcileDocument).mock.lastCall?.[2]).toMatchObject({
      mode: "pappersintyg",
      farfar: "G9002-2015",
    });
  });

  it("compares it as it was read where the rabbit's last certificate was wrong (#870)", async () => {
    await open(nearly("G9012 2015"));
    vi.mocked(reconcileDocument).mockImplementation(
      async (item, id, typed) => ({
        ...(await respond(item, id, typed)),
        wrong_before: ["farfar", "father"],
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    type("Individnummer i Stamboken", "G9001-2411");
    await wait(250);
    await wait(250); // asked again with what the first answer told
    expect(vi.mocked(reconcileDocument).mock.lastCall?.[2]).toMatchObject({
      mode: "pappersintyg",
      farfar: "G9012-2015",
    });
  });

  it("offers no click past the question about what was read", async () => {
    await open(nearly("G9012 2015"));
    const fill = { key: "farfar" as const, value: "G9002-2015" };
    vi.mocked(reconcileDocument).mockImplementation(
      async (item, id, typed) => ({
        ...(await respond(item, id, typed)),
        checks: [{ ok: null, text: "Farfar: troligen felläst.", fill }],
      }),
    );
    await fillNew();
    expect(screen.getByText(/troligen felläst/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Skriv G9002-2015" }),
    ).toBeNull();
    type("Farfar", "G9012-2016"); // the handler's own typing may be a slip
    await wait(250);
    expect(
      screen.getByRole("button", { name: "Skriv G9002-2015" }),
    ).toBeInTheDocument();
  });

  it("sends back the letter it has shown with the save and the trial", async () => {
    const { rerender } = await open();
    rerender(shownForm({ asked: 7 }));
    await fillNew();
    pick(MISREAD, "Farfar");
    await wait(250);
    expect(vi.mocked(trySave).mock.lastCall?.[2]).toMatchObject({
      seen_new_paper_asked: 7,
    });
    fireEvent.click(spara());
    await wait(0);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      seen_new_paper_asked: 7,
    });
  });

  it("asks again whether the photo was misread once the breeder is asked to correct the paper", async () => {
    // Codex 2026-12-30: a refused save reloads the page, and the next click saved with the old answer
    const { rerender } = await open();
    await fillNew();
    pick(MISREAD, "Farfar");
    await wait(250);
    vi.mocked(saveCertificate).mockClear();
    fireEvent.click(spara());
    await wait(0);
    rerender(shownForm({ asked: 7 }));
    await wait(250);
    expect(vi.mocked(saveCertificate)).toHaveBeenCalledTimes(1);
    expect(spara()).toBeDisabled();
    expect(radio(MISREAD)).not.toBeChecked();
    pick(MISREAD, "Farfar"); // said about the paper as it is now
    await wait(250);
    fireEvent.click(spara());
    await wait(0);
    expect(vi.mocked(saveCertificate)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(saveCertificate).mock.lastCall?.[2]).toMatchObject({
      seen_new_paper_asked: 7,
    });
  });

  it("is saved when the photo was misread, not the paper wrong", async () => {
    await open();
    await fillNew();
    pick(WRONG, "Farfar");
    await wait(250);
    pick(MISREAD, "Farfar");
    await wait(250);
    expect(screen.queryByText(/^Intyget är fel för/)).toBeNull();
    fireEvent.click(spara());
    await wait(0);
    const sent = vi.mocked(saveCertificate).mock.lastCall?.[2];
    expect(sent).toMatchObject({
      action: "ny_kanin",
      compared: expect.objectContaining({ farfar: "G9003-1911" }),
      registry_kept: { farfar: "G9002-2015 Gustav" },
    });
    expect(sent).not.toHaveProperty("paper_wrong");
  });

  it("leaves a father empty that the reading is unsure of, or that is another rabbit's", async () => {
    for (const father of [
      { value: null, source: "osäker", read: "G9002 2311" },
      {
        value: null,
        source: "avviker",
        read: "G9002 2311",
        registry: "G9002-2312",
      },
    ] as const) {
      await open({ ...READ, fields: { ...READ.fields, father } });
      expect(input("Far")).toHaveValue("");
      expect(question("Farfar")).toBeNull();
      cleanup();
    }
  });
});

describe("#809: the question, the letter and the save read the same row (Codex 2026-12-29)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(askBreeder).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const REGISTRY = "G9002-2015";
  const READ: Proposal = {
    fields: {
      paper_number: {
        value: null,
        source: "osäker",
        read: "G9001 2511",
        number: "G9001-2511",
      },
      father: {
        value: null,
        source: "avviker",
        read: "G9002 2311",
        number: "G9002-2311",
      },
      farfar: {
        value: null,
        source: "avviker",
        read: "G9003 1911",
        number: "G9003-1911",
        registry: REGISTRY,
        name: "Stamfar",
      },
    },
    checks: [],
  };
  const farfar = (changes: { read: string; number?: string }): Proposal => ({
    ...READ,
    fields: {
      ...READ.fields,
      farfar: {
        value: null,
        source: "avviker",
        registry: REGISTRY,
        name: "Stamfar",
        ...changes,
      },
    },
  });
  /** As the API: an empty box beside a known difference still differs. */
  const respond = async (
    _item: number,
    _doc: number,
    typed: Record<string, string>,
  ): Promise<Reconciliation> => ({
    rows: {
      father: typed.father
        ? { registry: "G9002-2311 Far", status: "stammer", link: "G9002-2311" }
        : { registry: null, status: "osaker" },
      farfar: typed.father
        ? {
            registry: `${REGISTRY} Gustav`,
            link: REGISTRY,
            known: true,
            status: typed.farfar === REGISTRY ? "stammer" : "skiljer",
          }
        : { registry: null, status: "ingen" },
    },
    checks: [],
  });
  const open = async (
    changes: Partial<InboxDocument> = {},
    props: Partial<React.ComponentProps<typeof CertificateForm>> = {},
  ) => {
    vi.mocked(reconcileDocument).mockImplementation(respond);
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
    const form = (proposal: Partial<InboxDocument>) => (
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: READ, ...proposal })}
        colors={["viltgrå"]}
        canSave
        askBreeder={(text, herd, onDone, blocked, about, onOwn, held) => (
          <AskBreeder
            held={held}
            itemId={12}
            replyTo={null}
            breederHerd={herd}
            managers
            about={about}
            onOwn={onOwn}
            documentId={null}
            crop={null}
            turn={null}
            onFrame={() => undefined}
            draft={text}
            blocked={blocked}
            onClose={onDone}
          />
        )}
        onSaved={() => undefined}
        onSkip={() => undefined}
        {...props}
      />
    );
    const { rerender } = render(form(changes));
    await settle();
    return (later: Partial<InboxDocument>) => rerender(form(later));
  };
  const settle = async () => {
    await wait(250);
    await wait(250);
    await wait(250);
  };
  const button = (name: string | RegExp) =>
    screen.queryByRole("button", { name });
  const letter = () =>
    screen.queryByRole("textbox", {
      name: /Det här blir ett mejl/,
    }) as HTMLTextAreaElement;
  const fillWithSenders = async () => {
    fireEvent.click(button("Använd insändarens uppgifter")!);
    await settle();
  };
  const senders = (raw: object, fields: Proposal["fields"]) => ({
    transcription: raw as InboxDocument["transcription"],
    transcription_proposal: { fields, checks: [] },
  });
  const HER_NUMBER = senders(
    { genbanksnr: "G9007", ar_kull_individ: "2511" },
    {
      paper_number: {
        value: null,
        source: "osäker",
        read: "G9007 2511",
        number: "G9007-2511",
      },
    },
  );

  it("1: sends no letter on a guess when the photo and the sender have different numbers", async () => {
    for (const filled of [false, true]) {
      await open(HER_NUMBER);
      if (filled)
        await fillWithSenders(); // that is a choice: no guess any longer
      else {
        for (const answer of [UNSURE, WRONG]) {
          pick(answer, "Farfar");
          expect(button(/^Skriv (frågan )?till uppfödaren/)).toBeNull();
          expect(button("Skriv frågan till uppfödaren")).toBeNull();
        }
        pick(UNSURE, "Farfar");
        expect(button("G9001-2511 (fotot)")).toBeInTheDocument();
        fireEvent.click(button("G9007-2511 (insändaren)")!);
        await settle();
      }
      expect(input("Individnummer på pappret")).toHaveValue("G9007-2511");
      if (!radioOf(UNSURE)) pick(UNSURE, "Farfar");
      fireEvent.click(button("Skriv frågan till uppfödaren")!);
      expect(letter().value).toContain("pappersintyget för G9007-2511");
      expect(screen.getByDisplayValue("G9007")).toBeInTheDocument();
      cleanup();
    }
  });
  const radioOf = (name: string) =>
    radio(name, "Farfar")?.getAttribute("aria-pressed") === "true";

  it("1: with the same number from both the letter goes to its herd", async () => {
    await open(
      senders(
        { genbanksnr: "9001", ar_kull_individ: "2511" },
        {
          paper_number: {
            value: null,
            source: "osäker",
            read: "9001 2511",
            number: "G9001-2511",
          },
        },
      ),
    );
    await fillWithSenders();
    pick(UNSURE, "Farfar");
    fireEvent.click(button("Skriv frågan till uppfödaren")!);
    fireEvent.click(button("Skicka mejlet")!);
    await wait(0);
    expect(vi.mocked(askBreeder).mock.lastCall?.[5]).toBe("G9001");
  });

  it("2: reads a number with spaces in it as the proposal does", async () => {
    await open({
      proposal: farfar({ read: "G9003 19 11", number: "G9003-1911" }),
    });
    expect(input("Far")).toHaveValue("G9002-2311");
    expect(input("Farfar")).toHaveValue("G9003-1911");
    // compared as that number, and quoted as it was read
    expect(values("Farfar")[0]).toBe(
      "Tolkningen av fotot läste: G9003 19 11 Stamfar",
    );
  });

  it("2: keeps a number that is none in sight, with a box, and the father empty until it is typed", async () => {
    await open({ proposal: farfar({ read: "G9003 1x11" }) });
    expect(input("Far")).toHaveValue("");
    expect(input("Farfar")).toHaveValue("");
    type("Farfar", "G9003-1911");
    await settle();
    expect(input("Far")).toHaveValue("G9002-2311");
    expect(question("Farfar")).toBeInTheDocument();
    // emptied again: still asked about, with what was read, and never as "the paper is wrong"
    type("Farfar", "");
    type("Far", "G9002-2311");
    await settle();
    expect(values("Farfar")[0]).toBe(
      "Tolkningen av fotot läste: G9003 1x11 Stamfar",
    );
    expect(radio(WRONG, "Farfar")).toBeNull();
    expect(radio(MISREAD, "Farfar")).toBeInTheDocument();
  });

  it("3: an answer is for the rabbit whose number is on the paper", async () => {
    await open();
    pick(WRONG, "Farfar");
    type("Individnummer på pappret", "G9001-2511"); // the one it was given for
    await settle();
    expect(radio(WRONG, "Farfar")).toHaveAttribute("aria-pressed", "true");
    type("Individnummer på pappret", "G9001-2512");
    await settle();
    expect(radio(WRONG, "Farfar")).toHaveAttribute("aria-pressed", "false");
  });

  it("4: a name alone does not undo the handler's number", async () => {
    await open(senders({ farfar: { namn: "Stenfar" } }, {}));
    pick(WRONG, "Farfar");
    type("Farfar", "G9008-1911");
    await settle();
    pick(UNSURE, "Farfar");
    await fillWithSenders();
    expect(input("Farfar")).toHaveValue("G9008-1911");
    expect(radio(UNSURE, "Farfar")).toHaveAttribute("aria-pressed", "true");
  });

  it("4: a name alone leaves the father's number too", async () => {
    await open(senders({ far: { namn: "Far" } }, {}));
    type("Far", "G9002-2399");
    await settle();
    await fillWithSenders();
    expect(input("Far")).toHaveValue("G9002-2399");
  });

  it("4: the sender's own number does not replace the handler's either", async () => {
    await open(
      senders(
        { farfar: { genbanksnr: "G9003", ar_kull_individ: "1911" } },
        {
          farfar: {
            value: null,
            source: "avviker",
            read: "G9003 1911",
            number: "G9003-1911",
            registry: REGISTRY,
          },
        },
      ),
    );
    pick(WRONG, "Farfar");
    type("Farfar", "G9008-1911");
    await settle();
    await fillWithSenders();
    expect(input("Farfar")).toHaveValue("G9008-1911");
  });

  const SPELLED = senders(
    {
      farfar: { genbanksnr: "G9003", ar_kull_individ: "1911", namn: "Stenfar" },
    },
    {
      farfar: {
        value: null,
        source: "avviker",
        read: "G9003 1911",
        number: "G9003-1911",
        registry: REGISTRY,
        name: "Stenfar",
      },
    },
  );
  const ask = async () => {
    pick(UNSURE, "Farfar");
    const number = button("G9001-2511 (fotot)");
    if (number) {
      fireEvent.click(number);
      await settle();
    }
    fireEvent.click(button("Skriv frågan till uppfödaren")!);
  };

  it("5: an open letter follows the name and the source shown", async () => {
    await open(SPELLED);
    await ask();
    expect(letter().value).toContain("på intyget G9003-1911 Stamfar");
    await fillWithSenders();
    expect(letter().value).toContain("i avskriften står G9003-1911 Stenfar");
  });

  it("5: what the handler has written is replaced only when asked for, and not sent before that", async () => {
    for (const redo of [true, false]) {
      await open(SPELLED);
      await ask();
      fireEvent.change(letter(), { target: { value: "Min egen text" } });
      pick(UNSURE, "Farfar"); // nothing changed
      expect(button("Gör om mejlet")).toBeNull();
      await fillWithSenders();
      expect(letter().value).toBe("Min egen text");
      expect(button("Skicka mejlet")).toBeDisabled();
      fireEvent.click(button(redo ? "Gör om mejlet" : "Behåll min text")!);
      if (redo) expect(letter().value).toContain("Stenfar");
      else expect(letter().value).toBe("Min egen text");
      expect(button("Skicka mejlet")).toBeEnabled();
      cleanup();
    }
  });

  it("5: a letter with nothing left to ask closes and says why, unless the handler has written in it", async () => {
    await open();
    await ask();
    pick(MISREAD, "Farfar");
    await settle();
    expect(letter()).toBeNull();
    expect(screen.getByText(/Mejlet stängdes/)).toBeInTheDocument();
    await ask();
    expect(screen.queryByText(/Mejlet stängdes/)).toBeNull();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    pick(MISREAD, "Farfar");
    await settle();
    expect(letter().value).toBe("Min egen text");
    expect(button("Skicka mejlet")).toBeDisabled();
    fireEvent.click(button("Stäng mejlet")!);
    expect(letter()).toBeNull();
  });

  it("5: the other letter does not replace a text the handler has written without asking", async () => {
    await toBuying({ askBreeder: realLetter });
    await ask();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    pick(WRONG, "Farfar");
    await settle();
    fireEvent.click(button(TELL)!);
    expect(letter().value).toBe("Min egen text");
    fireEvent.click(button("Gör om mejlet")!);
    expect(letter().value).toContain("har fel uppgifter och behöver rättas");
  });

  // The Opus review of the same day.
  it("one number nobody has confirmed is chosen first, and a guessed letter is never taken for the genebank's", async () => {
    await open({
      proposal: {
        ...READ,
        fields: {
          ...READ.fields,
          paper_number: { value: null, source: "osäker", read: "M9001 2511" },
        },
      },
    });
    pick(UNSURE, "Farfar");
    expect(button("Skriv frågan till uppfödaren")).toBeNull();
    expect(button("M9001-2511 (fotot)")).toBeInTheDocument();
    expect(button("Skriv numret själv")).toBeInTheDocument();
  });

  it("asks about a grandparent with no page to link to", async () => {
    await open();
    vi.mocked(reconcileDocument).mockImplementation(async (item, id, typed) => {
      const answer = await respond(item, id, typed);
      return {
        ...answer,
        rows: {
          ...answer.rows,
          farfar: { ...answer.rows.farfar!, link: undefined },
        },
      };
    });
    type("Namn", "Ny");
    await settle();
    expect(question("Farfar")).toBeInTheDocument();
    expect(button("Spara och nästa")).toBeDisabled();
  });

  it("quotes the one that differs when the photo's is only uncertain", async () => {
    await open({
      proposal: {
        ...READ,
        fields: {
          ...READ.fields,
          farfar: { value: null, source: "osäker", read: REGISTRY },
        },
      },
      ...SPELLED,
    });
    expect(values("Farfar")[0]).toBe("I avskriften står: G9003 1911 Stenfar");
  });

  it("sends no letter with the last rabbit's rows after a failed comparison", async () => {
    await open();
    await ask();
    expect(button("Skicka mejlet")).toBeEnabled();
    vi.mocked(reconcileDocument).mockRejectedValue(new Error("nere"));
    type("Far", "G9002-2312");
    await settle();
    expect(button("Skicka mejlet")).toBeDisabled();
    expect(screen.getByText(/Sedan går mejlet att skicka/)).toBeInTheDocument();
  });

  it("another letter goes to its own recipient", async () => {
    await toBuying({ askBreeder: realLetter });
    await ask();
    pick(WRONG, "Antal födda");
    const to = (name: string) => screen.getByRole("radio", { name });
    fireEvent.click(to("Genbankens andra genbanksansvariga"));
    fireEvent.click(button(TELL)!);
    expect(letter().value).toContain("behöver rättas");
    expect(to("Uppfödaren eller en annan besättning")).toBeChecked();
  });

  it("does not save with an answer given for another father while the table is asked", async () => {
    await open();
    type("Individnummer på pappret", "G9001-2511");
    type("Intygsnummer", "P-1");
    type("Mor", "G9001-2211");
    type("Födelsedatum", "2025-05-10");
    fillPaper();
    await settle();
    pick(MISREAD, "Farfar");
    await settle();
    expect(button("Spara och nästa")).toBeEnabled();
    vi.mocked(reconcileDocument).mockImplementation(
      () => new Promise(() => undefined),
    );
    type("Far", "G9002-2312");
    expect(button("Spara och nästa")).toBeDisabled();
  });

  it("Hoppa över asks before it takes away a letter the handler has written", async () => {
    const onSkip = vi.fn();
    await open({}, { onSkip });
    await ask();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    fireEvent.click(button("Hoppa över")!);
    expect(onSkip).not.toHaveBeenCalled();
    expect(screen.getByText(/är inte skickat/)).toBeInTheDocument();
    expect(letter().value).toBe("Min egen text");
    // Spara waits for the letter
    expect(
      screen.getByText(/skicka mejlet du har skrivit, eller klicka avbryt/i),
    ).toBeInTheDocument();
    fireEvent.click(button("Hoppa över ändå")!);
    expect(onSkip).toHaveBeenCalledOnce();
    fireEvent.click(button("Avbryt")!);
    fireEvent.click(button("Hoppa över")!); // nothing written: no question
    expect(onSkip).toHaveBeenCalledTimes(2);
  });

  it("a letter opened while the table is asked closes when nothing is left to ask", async () => {
    await open();
    pick(UNSURE, "Farfar");
    fireEvent.click(button("G9001-2511 (fotot)")!);
    await settle();
    vi.mocked(reconcileDocument).mockImplementation(async (item, id, typed) => {
      const answer = await respond(item, id, typed);
      return {
        ...answer,
        rows: {
          ...answer.rows,
          farfar: { ...answer.rows.farfar!, status: "stammer" },
        },
      };
    });
    type("Far", "G9002-2312");
    fireEvent.click(button("Skriv frågan till uppfödaren")!);
    await settle();
    expect(letter()).toBeNull();
    expect(screen.getByText(/Mejlet stängdes/)).toBeInTheDocument();
  });

  // Codex, the second round.
  const other = async (number = "G9007-2511") => {
    type("Individnummer på pappret", number);
    await settle();
    pick(UNSURE, "Farfar");
  };
  const herdBox = () =>
    screen.getByLabelText("Besättningen som ska få frågan") as HTMLInputElement;
  const sentTo = async () => {
    fireEvent.click(button("Skicka mejlet")!);
    await wait(0);
    return vi.mocked(askBreeder).mock.lastCall?.[5];
  };

  it("a text that is kept goes to the herd of the rabbit it is about now", async () => {
    await open();
    await ask();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    await other();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Besättningen är nu G9007.",
    );
    expect(button("Skicka mejlet")).toBeDisabled();
    fireEvent.click(button("Behåll min text")!);
    expect(letter().value).toBe("Min egen text");
    expect(herdBox().value).toBe("G9007");
    expect(await sentTo()).toBe("G9007");
  });

  it("a herd the handler has typed is chosen again, beside the new one", async () => {
    for (const [to, herd] of [
      ["G9007", "G9007"],
      ["G9005", "G9005"],
    ]) {
      await open();
      await ask();
      fireEvent.change(letter(), { target: { value: "Min egen text" } });
      fireEvent.change(herdBox(), { target: { value: "g9005" } });
      await other();
      expect(button("Behåll min text")).toBeNull();
      expect(button("Behåll min text, till G9007")).toBeInTheDocument();
      fireEvent.click(button(`Behåll min text, till ${to}`)!);
      expect(letter().value).toBe("Min egen text");
      expect(await sentTo()).toBe(herd);
      cleanup();
    }
  });

  it("a recipient chosen beside an untouched text is chosen again too", () => {
    const form = (herd: string) => (
      <AskBreeder
        itemId={12}
        replyTo={null}
        breederHerd={herd}
        managers
        documentId={null}
        crop={null}
        turn={null}
        onFrame={() => undefined}
        draft={`Om ${herd}`}
      />
    );
    const managers = "genbankens andra genbanksansvariga";
    for (const [to, herd] of [
      [managers, null],
      ["G9007", "G9007"],
    ] as const) {
      const { rerender } = render(form("G9001"));
      fireEvent.click(screen.getByLabelText(/^Genbankens andra/));
      rerender(form("G9007"));
      expect(button("Skicka mejlet")).toBeDisabled();
      expect(button("Behåll min text")).toBeNull(); // nothing of the handler's to keep
      expect(button(`Gör om mejlet, till ${managers}`)).toBeInTheDocument();
      fireEvent.click(button(`Gör om mejlet, till ${to}`)!);
      expect(screen.getByDisplayValue("Om G9007")).toBeInTheDocument();
      expect(button("Skicka mejlet")).toBeEnabled();
      expect(screen.queryByLabelText("Besättningen som ska få frågan")).toEqual(
        herd ? herdBox() : null,
      );
      cleanup();
    }
  });

  it("a framed part of the photo is framed again for another herd", () => {
    const onFrame = vi.fn();
    const part = { x: 0, y: 0, w: 1, h: 0.5 };
    const form = (herd: string) => (
      <AskBreeder
        itemId={12}
        replyTo={null}
        breederHerd={herd}
        managers={false}
        documentId={31}
        crop={part}
        turn={{ rotation: 0, straighten: 0 }}
        onFrame={onFrame}
        draft={`Om ${herd}`}
      />
    );
    const { rerender } = render(form("G9001"));
    rerender(form("G9007"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Delen av fotot tas bort.",
    );
    expect(button("Skicka mejlet")).toBeDisabled();
    expect(onFrame).not.toHaveBeenCalled();
    expect(button("Behåll min text")).toBeNull(); // the text is not the handler's, and about the other rabbit
    fireEvent.click(button("Gör om mejlet")!);
    expect(onFrame).toHaveBeenLastCalledWith(false);
    expect(screen.getByDisplayValue("Om G9007")).toBeInTheDocument();
  });

  it("sends nothing on a comparison made before the photo was read again", async () => {
    for (const next of [
      () => new Promise<never>(() => {}),
      () => Promise.reject(new Error("nere")),
    ]) {
      const readAgain = await open();
      await ask();
      expect(button("Skicka mejlet")).toBeEnabled();
      vi.mocked(reconcileDocument).mockImplementation(next);
      readAgain({
        proposal: farfar({ read: "G9003 1912", number: "G9003-1912" }),
      });
      expect(button("Skicka mejlet")).toBeDisabled();
      await settle();
      expect(button("Skicka mejlet")).toBeDisabled();
      cleanup();
    }
  });

  it("sends nothing on the comparison a refused save was made with", async () => {
    // a rabbit in Stamboken: a new one is not saved while its letter is written (#832)
    await open({ proposal: DIFFERENT });
    vi.mocked(reconcileDocument).mockImplementation(twoRows);
    fireEvent.click(button("Pappersintyg på en kanin som finns")!);
    type("Individnummer i Stamboken", "G9001-2511");
    type("Individnummer på pappret", "G9001-2511");
    type("Intygsnummer", "50501");
    await settle();
    for (const row of ["Antal födda", "Farfar"]) pick(WRONG, row);
    await settle();
    fireEvent.click(
      button("Skriv till den som har kaninen att pappret behöver rättas")!,
    );
    expect(button("Skicka mejlet")).toBeEnabled();
    vi.mocked(reconcileDocument).mockRejectedValue(new Error("nere"));
    fireEvent.click(button("Spara och nästa")!);
    await wait(0);
    expect(saveCertificate).toHaveBeenCalled();
    expect(button("Skicka mejlet")).toBeDisabled();
    await settle();
    expect(button("Skicka mejlet")).toBeDisabled();
  });

  it("compares anew when only what the API reads has changed", async () => {
    const readAgain = await open();
    await ask();
    vi.mocked(reconcileDocument).mockReturnValue(new Promise(() => {}));
    // the same numbers in the boxes, another reading beside them
    readAgain({
      proposal: { ...READ, checks: [{ ok: false, text: "ny" }] } as never,
    });
    expect(button("Skicka mejlet")).toBeDisabled();
  });

  it("Hoppa över does not ask when it leads nowhere", async () => {
    const onSkip = vi.fn();
    await open({}, { onSkip, leavesOnSkip: false });
    await ask();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    fireEvent.click(button("Hoppa över")!);
    expect(onSkip).toHaveBeenCalledOnce();
    expect(screen.queryByText(/är inte skickat/)).toBeNull();
  });

  it("Köpt kanin leaves a grandparent as the base does: empty unless read as it stands", async () => {
    await open(
      { proposal: farfar({ read: "G9003 19 11", number: "G9003-1911" }) },
      { buyer: "G9001", canBuy: true },
    );
    const sent = () => vi.mocked(reconcileDocument).mock.lastCall?.[2];
    expect(sent()?.farfar).toBe("G9003-1911");
    type("Farfar", "G9003-1912"); // Köpt kanin has no field to see it in
    fireEvent.click(button("Köpt kanin")!);
    await settle();
    expect(sent()).toMatchObject({ buying: "true", farfar: "" });
    fireEvent.click(button("Ny kanin")!);
    await settle();
    expect(sent()?.farfar).toBe("G9003-1912");
  });

  // #812
  const bought = {
    id: 7,
    number: "G9002-2501",
    name: "Kanel",
    herd: "G9002",
    waiting: null,
  };
  const buys = async (proposal: Proposal | null) => {
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal, held_elsewhere: bought })}
        colors={["viltgrå"]}
        canSave
        canAsk
        canBuy
        buyer="G9001"
        onSaved={() => undefined}
        onSkip={() => undefined}
      />,
    );
    await settle();
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(screen.getByLabelText(/^Nej eller osäkert/));
  };
  const send = () => button("Skicka försäljningsbegäran");
  // every mandatory row is filled in, so a first answer makes the form compare once more by itself
  const FILLED: Proposal = {
    ...FOUND,
    fields: {
      ...FOUND.fields,
      individual: { value: "G9002-2501", source: "läst", read: "G9002 2501" },
    },
  };

  it("Köpt kanin says that the comparison failed, and compares again when asked", async () => {
    vi.mocked(reconcileDocument).mockRejectedValue(new Error("nere"));
    await buys(FILLED);
    expect(send()).toBeDisabled();
    expect(
      screen.getByText("Jämförelsen med Stamboken misslyckades."),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Kvar att fylla i:/)).toHaveTextContent(
      "Försök igen",
    );
    // failing once more says so again, and the button is still there to click
    const again = button("Försök igen")!;
    again.focus();
    fireEvent.click(again);
    expect(button("Jämför igen …")).toHaveFocus();
    await settle();
    expect(button("Försök igen")).toHaveFocus();
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    fireEvent.click(button("Försök igen")!);
    await settle();
    await settle();
    expect(send()).toBeEnabled();
    expect(button("Försök igen")).toBeNull();
    expect(screen.getByText("Jämförelsen är gjord.")).toHaveFocus();
    // nothing is said to be done while the next comparison runs, nor after it
    fireEvent.click(button("Ny kanin")!);
    expect(screen.queryByText("Jämförelsen är gjord.")).toBeNull();
    await settle();
    expect(screen.queryByText("Jämförelsen är gjord.")).toBeNull();
  });

  it("a comparison that still holds is not lost when the next one fails", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: { name: { registry: "Kanel", status: "skiljer" } },
      checks: [],
    });
    await buys(FILLED);
    type("Namn", "Annat");
    await settle();
    vi.mocked(reconcileDocument).mockRejectedValue(new Error("nere"));
    pick(MISREAD, "Namn"); // asks again, about the same values
    await settle();
    expect(send()).toBeEnabled();
    expect(button("Försök igen")).toBeNull();
    // in the other views the trial save failed with it, and trying again keeps the answers
    fireEvent.click(button("Pappersintyg på en kanin som finns")!);
    await settle();
    fireEvent.click(button("Försök igen")!);
    await settle();
    expect(button("Försök igen")).toBeInTheDocument();
  });

  // #813, Codex 2026-12-29: a row filled from the reading, or a grandparent, answered before the handler changed view
  const DIFFERENT: Proposal = {
    ...FILLED,
    fields: {
      ...FILLED.fields,
      litter_size: { value: null, source: "avviker", read: "7" },
      // with a space too many: not taken for sure in Köpt kanin, which has no box for it
      farfar: {
        value: null,
        source: "avviker",
        read: "G9003 19 11",
        number: "G9003-1911",
      },
    },
  };
  /** As the API: the row differs only while something is compared, and gives Stamboken's value either way. */
  const twoRows = async (
    _item: number,
    _doc: number,
    typed: Record<string, string>,
  ): Promise<Reconciliation> => {
    const row = (key: string, registry: string) => ({
      registry,
      value: registry,
      status: (!typed[key]
        ? "ingen"
        : typed[key] === registry
          ? "stammer"
          : "skiljer") as "ingen",
    });
    return {
      rows: {
        litter_size: row("litter_size", "5"),
        farfar: row("farfar", "G9003-2011"),
      },
      checks: [],
      holder: "G9002",
    };
  };
  const realLetter = (
    ...[text, herd, onDone, blocked, about, onOwn, held]: Parameters<
      NonNullable<React.ComponentProps<typeof CertificateForm>["askBreeder"]>
    >
  ) => (
    <AskBreeder
      itemId={12}
      replyTo={null}
      breederHerd={herd}
      held={held}
      managers
      about={about}
      onOwn={onOwn}
      documentId={null}
      crop={null}
      turn={null}
      onFrame={() => undefined}
      draft={text}
      blocked={blocked}
      onClose={onDone}
    />
  );
  const toBuying = async (props = {}) => {
    vi.mocked(reconcileDocument).mockImplementation(twoRows);
    vi.mocked(createSaleRequest).mockResolvedValue({
      ok: true,
      data: { id: 5, state: "vantar" },
    });
    render(
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: DIFFERENT, held_elsewhere: bought })}
        colors={["viltgrå"]}
        canSave
        canAsk
        canBuy
        buyer="G9001"
        onSaved={() => undefined}
        onSkip={() => undefined}
        {...props}
      />,
    );
    fireEvent.click(button("Pappersintyg på en kanin som finns")!);
    await settle();
    expect(input("Antal födda")).toHaveValue(7);
  };

  it("an answer about what was read goes along to Köpt kanin, and one not answered does not", async () => {
    for (const answered of [true, false]) {
      await toBuying();
      if (answered)
        for (const row of ["Antal födda", "Farfar"]) pick(MISREAD, row);
      fireEvent.click(button("Köpt kanin")!);
      await settle();
      for (const row of ["Antal födda", "Farfar"])
        if (answered)
          expect(radio(MISREAD, row)).toHaveAttribute("aria-pressed", "true");
        else expect(question(row)).toBeNull();
      expect(screen.queryByLabelText("Farfar")).toBeNull(); // still no box for it there
      fireEvent.change(
        screen.getByLabelText(/Säljdatum/, { selector: "input" }),
        { target: { value: "2026-06-01" } },
      );
      fireEvent.click(screen.getByLabelText(/^Nej eller osäkert/));
      fireEvent.click(send()!);
      await wait(0);
      const sent = vi.mocked(createSaleRequest).mock.lastCall?.[8];
      expect(Object.keys(sent?.registry_kept ?? {})).toEqual(
        answered ? expect.arrayContaining(["litter_size", "farfar"]) : [],
      );
      if (answered)
        expect(sent?.compared).toMatchObject({
          litter_size: "7",
          farfar: "G9003-1911",
        });
      cleanup();
    }
  });

  it("why Spara is locked stands beside it, and what is typed is there after the click (#827)", async () => {
    vi.mocked(reconcileDocument).mockImplementation(twoRows);
    const form = (canSave: boolean) => (
      <CertificateForm
        itemId={12}
        doc={doc({ proposal: DIFFERENT, held_elsewhere: null })}
        colors={["viltgrå"]}
        canSave={canSave}
        lockNote={<button type="button">Arbeta vidare</button>}
        buyer="G9001"
        canBuy
        onSaved={vi.fn()}
        onSkip={vi.fn()}
      />
    );
    const { rerender } = render(form(false));
    await settle();
    fireEvent.click(button("Pappersintyg på en kanin som finns")!);
    await settle();
    const name = () => screen.getByLabelText<HTMLInputElement>("Namn");
    fireEvent.change(name(), { target: { value: "Ändrat" } });
    await settle();
    const save = button("Spara och nästa")!;
    expect(save).toBeDisabled();
    expect(save.closest("form")).toContainElement(button("Arbeta vidare")!);
    rerender(form(true));
    await settle();
    expect(button("Arbeta vidare")).toBeNull();
    expect(name().value).toBe("Ändrat");
    // Köpt kanin has it too, where the sale cannot be asked for
    rerender(form(false));
    fireEvent.click(button("Köpt kanin")!);
    await settle();
    expect(button("Arbeta vidare")).toBeInTheDocument();
  });

  it("a letter refused because the rabbit has moved says so, and the rows are compared again", async () => {
    // the rabbit is in Stamboken, so the letter is to who has it: asked for as such, unless another herd is typed
    const HELD = "Mejlet är inte skickat. Kaninen står nu i besättning G9005.";
    const compare =
      (holder?: string): typeof reconcileDocument =>
      async (...args) => {
        const answer = await twoRows(
          args[0],
          args[1],
          args[2] as Record<string, string>,
        );
        return {
          ...answer,
          rows: {
            ...answer.rows,
            eye_color: { registry: null, status: "ingen", rabbit: 7 },
          },
          holder,
        };
      };
    for (const [own, holder] of [
      [false, "G9005"],
      [true, "G9005"],
      [false, undefined], // sold outside the genebank: no one to write to
    ] as const) {
      await open({ proposal: DIFFERENT, held_elsewhere: null });
      vi.mocked(reconcileDocument).mockImplementation(compare("G9002"));
      fireEvent.click(button("Pappersintyg på en kanin som finns")!);
      await settle();
      pick(WRONG, "Antal födda");
      fireEvent.click(button(TELL)!);
      if (own)
        fireEvent.change(letter(), { target: { value: "Min egen text" } });
      vi.mocked(askBreeder).mockResolvedValueOnce({
        ok: false,
        problem: { status: 409, title: "Konflikt", detail: HELD },
      });
      vi.mocked(reconcileDocument).mockImplementation(compare(holder));
      fireEvent.click(button("Skicka mejlet")!);
      await wait(0);
      expect(vi.mocked(askBreeder).mock.lastCall?.slice(5)).toEqual([
        "G9002",
        7,
        null,
      ]);
      await settle();
      expect(screen.getByText(HELD)).toBeInTheDocument();
      if (own) {
        expect(letter().value).toBe("Min egen text");
        fireEvent.click(button("Behåll min text")!);
      }
      if (!holder) expect(letter()).toBeNull();
      else {
        fireEvent.click(button("Skicka mejlet")!);
        await wait(0);
        expect(vi.mocked(askBreeder).mock.lastCall?.slice(5)).toEqual([
          "G9005",
          7,
          null,
        ]);
        expect(screen.queryByText(HELD)).toBeNull();
      }
      cleanup();
    }
  });

  it("a letter to another herd than the one that has the rabbit says nothing of who has it", async () => {
    await toBuying({ askBreeder: realLetter });
    pick(WRONG, "Antal födda");
    fireEvent.click(button(TELL)!);
    fireEvent.change(screen.getByLabelText("Besättningen som ska få frågan"), {
      target: { value: "G9008" },
    });
    fireEvent.click(button("Skicka mejlet")!);
    await wait(0);
    expect(vi.mocked(askBreeder).mock.lastCall?.[5]).toBe("G9008");
    expect(vi.mocked(askBreeder).mock.lastCall?.[6] ?? null).toBeNull();
  });

  it("the answers are locked while the sale waits for one", async () => {
    await toBuying();
    pick(WRONG, "Antal födda");
    fireEvent.click(button("Köpt kanin")!);
    await settle();
    expect(radio(WRONG, "Antal födda")).toBeEnabled();
    const waiting = { id: 5, herd: "G9002", from_item: true };
    vi.mocked(findSaleRabbit).mockResolvedValue({
      ok: true,
      data: { ...bought, waiting },
    });
    fireEvent.click(button("Sök")!);
    await settle();
    expect(radio(WRONG, "Antal födda")).toHaveAttribute("aria-pressed", "true");
    const choices = within(question("Antal födda")!).getAllByRole("button", {
      name: /^(Intyget|Fotot|Insändaren|Vet inte)/,
    });
    expect(choices).toHaveLength(3);
    for (const choice of choices) expect(choice).toBeDisabled();
    expect(
      screen.getByText(/Svaren går inte att ändra medan begäran väntar/),
    ).toBeInTheDocument();
  });

  it("the letter waiting on a failed comparison goes after Försök igen", async () => {
    await open();
    await ask();
    vi.mocked(reconcileDocument).mockRejectedValue(new Error("nere"));
    type("Namn", "Annan");
    await settle();
    expect(button("Skicka mejlet")).toBeDisabled();
    vi.mocked(reconcileDocument).mockImplementation(respond);
    fireEvent.click(button("Försök igen")!);
    await settle();
    expect(button("Skicka mejlet")).toBeEnabled();
  });

  it("the focus goes on to the letter from the question about a changed one", async () => {
    for (const name of ["Gör om mejlet", "Behåll min text"]) {
      await open();
      await ask();
      fireEvent.change(letter(), { target: { value: "Min egen text" } });
      await other();
      button(name)!.focus();
      fireEvent.click(button(name)!);
      expect(letter()).toHaveFocus();
      cleanup();
    }
  });

  it("the focus goes to the line saying that the letter was closed", async () => {
    await open();
    await ask();
    fireEvent.change(letter(), { target: { value: "Min egen text" } });
    pick(MISREAD, "Farfar");
    await settle();
    button("Stäng mejlet")!.focus();
    fireEvent.click(button("Stäng mejlet")!);
    expect(letter()).toBeNull();
    expect(screen.getByText(/^Mejlet stängdes/)).toHaveFocus();
  });
});

it("says a differing grandparent once (#808)", () => {
  const sentence =
    "Farfar skiljer sig. Insändaren skrev G9003-2012. I Stamboken har far G9003-2311 fadern G9003-2011.";
  transcribed(
    written(
      {
        farfar: {
          value: null,
          source: "avviker",
          read: "G9003 2012",
          registry: "G9003-2011",
        },
      },
      [{ ok: false, text: sentence }],
    ),
    { ...WROTE, farfar: { genbanksnr: "G9003", ar_kull_individ: "2012" } },
  );
  expect(toCheck()).toEqual([sentence]);
});

it("does not list again the litter the facts above tell of (#808)", () => {
  const above = [{ ok: false, explains: true, litters: [7], text: "Fakta." }];
  const line = (litter?: number) => ({ ok: null, litter, text: "Kull" });
  expect(litterTold(line(7), above)).toBe(true);
  expect(litterTold(line(8), above)).toBe(false); // another litter born that day
  expect(litterTold(line(), above)).toBe(false);
});

it("keeps the photo's explanation beside a transcription that does not say it (#808)", () => {
  const explain = (text: string) => ({ ok: false, text, explains: true });
  const photo = explain("Har kull 1. Intyget säger G9001-2514.");
  const list = { name: "Bildtolkningen, kontrollera mot fotot" };
  const shown = (checks: ReturnType<typeof explain>[]) =>
    show(
      doc({
        proposal: { ...PROPOSAL, checks: [photo] },
        transcription: { namn: "Bus" },
        transcription_proposal: { fields: {}, checks },
      }),
    );
  const first = shown([]);
  expect(screen.getByRole("list", list)).toHaveTextContent(photo.text);
  first.unmount();
  shown([explain("Har kull 1. Insändaren skrev G9001-2514.")]);
  expect(screen.queryByRole("list", list)).toBeNull();
});

describe("CertificateForm's rows that differ (#787)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const field = (value: string) => ({ value, source: "läst", read: value });
  const proposal = (certificate: string, name: string) =>
    ({
      fields: {
        paper_number: field("G9001-2511"),
        paper_certificate: field(certificate),
        name: field(name),
        sex: field("female"),
        birth_date: field("2025-05-10"),
        color: field("viltgrå"),
        litter_size: field("5"),
        litter_size6w: field("4"),
        father: field("G9002-2311"),
        mother: field("G9001-2211"),
      },
      checks: [],
    }) as Proposal;
  const sent = {
    transcription: { intygsnummer: "990024", namn: "Elsa" },
    transcription_proposal: {
      fields: {
        paper_certificate: field("990024"),
        name: field("Elsa"),
      },
      checks: [],
    } as Proposal,
  };
  const differing = (certificate = "990074", name = "Elza") =>
    doc({ proposal: proposal(certificate, name), ...sent });
  const settle = () => wait(250);
  const open = async (d = differing()) => {
    vi.mocked(reconcileDocument).mockResolvedValue({ rows: {}, checks: [] });
    const view = show(d);
    await settle();
    return view;
  };
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const click = (name: RegExp | string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  it("takes a source with one click, and Spara waits until every row has one", async () => {
    await open();
    expect(spara()).toBeDisabled();
    expect(
      screen.getByText("Kvar att fylla i: intygsnummer, namn."),
    ).toBeInTheDocument();
    click(/^Insändaren\s*990024/);
    click(/^Bildtolkningen\s*Elza/);
    await settle();
    expect(spara()).toBeEnabled();
    expect(screen.getByText("Från insändaren.")).toBeInTheDocument();
    expect(screen.getByText("Från bildtolkningen.")).toBeInTheDocument();
  });

  it("goes to the next row after a choice, then to the heading, never on an answer", async () => {
    await open();
    click(/^Insändaren\s*990024/);
    const next = screen.getByRole("region", { name: "Att avgöra: Namn" });
    expect(next).toHaveFocus();
    await settle();
    expect(next).toHaveFocus();
    click(/^Insändaren\s*Elsa/);
    expect(
      screen.getByRole("heading", { name: "Alla rader är avgjorda" }),
    ).toHaveFocus();
  });

  it.each([
    ["Använd insändarens uppgifter", "990024"],
    ["Fyll i det inlästa", "990074"],
  ])("%s chooses all rows of one source at once", async (button, expected) => {
    await open();
    expect(screen.getAllByRole("button", { name: button })).toHaveLength(1);
    click(button);
    await settle();
    expect(spara()).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Ändra Intygsnummer" }),
    ).toBeInTheDocument();
    expect(rowOf("Intygsnummer")).toHaveTextContent(expected);
  });

  it("asks again for a reading that arrives later", async () => {
    const view = await open();
    click("Använd insändarens uppgifter");
    await settle();
    expect(spara()).toBeEnabled();
    view.rerender(form(differing("990075", "Elzi")));
    await settle();
    expect(spara()).toBeDisabled();
    expect(opened("Intygsnummer")).toHaveTextContent("990075");
  });

  it("Enter in a row's field closes the row and never saves", async () => {
    await open();
    click("Ingen stämmer, skriv själv");
    type("Intygsnummer", "990099");
    expect(input("Intygsnummer")).toBeInTheDocument();
    expect(fireEvent.keyDown(input("Intygsnummer"), { key: "Enter" })).toBe(
      false, // the form is not submitted
    );
    expect(screen.getByText("Du skrev det.")).toBeInTheDocument();
    expect(saveCertificate).not.toHaveBeenCalled();
  });

  it("does not move a row typed in below until the focus has left it", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: (typed as Record<string, string>).color_note
        ? { color_note: { registry: "Vit fläck", status: "skiljer" } }
        : {},
      checks: [],
    }));
    show(doc({ proposal: proposal("990024", "Elsa") }));
    await settle();
    const note = input("Färganteckning");
    act(() => note.focus());
    fireEvent.change(note, { target: { value: "Grå" } });
    await settle();
    expect(screen.queryByText("Att avgöra")).toBeNull();
    expect(input("Färganteckning")).toBe(note);
    act(() => note.blur());
    expect(screen.getByText("Att avgöra")).toBeInTheDocument();
  });

  it("stays on a row whose source is chosen while its question is unanswered", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        name: {
          registry: "Elin",
          status: "skiljer",
          may_change: true,
          rabbit: 5,
        },
      },
      checks: [],
    });
    show(differing("990024", "Elza"));
    await settle();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    type("Individnummer i Stamboken", "G9001-2511");
    await settle();
    click(/^Insändaren\s*Elsa/);
    await settle();
    const row = screen.getByRole("region", { name: "Att avgöra: Namn" });
    expect(row).toHaveFocus();
    expect(within(row).getByText("Vad gäller?")).toBeInTheDocument();
  });

  it("does not say that Stamboken has nothing before a rabbit is chosen", async () => {
    await open(differing("990024", "Elza"));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    await settle();
    openRow("Namn");
    expect(rowOf("Namn")).toHaveTextContent("Stambokeningen kanin vald");
    type("Individnummer i Stamboken", "G9001-2511");
    await settle();
    openRow("Namn");
    expect(rowOf("Namn")).toHaveTextContent("Stambokenhar inget");
  });

  it("#829: a voided grandparent with the paper's number is not asked about", async () => {
    vi.mocked(reconcileDocument).mockResolvedValue({
      rows: {
        father: { registry: "G9002-2311", status: "stammer" },
        farfar: {
          registry: "G9003-2011",
          status: "skiljer",
          note: "makulerat i Stamboken",
          known: true,
        },
      },
      checks: [],
    });
    const read = proposal("990024", "Elsa");
    read.fields.farfar = {
      value: null,
      source: "avviker",
      read: "G9003 2011",
    };
    show(doc({ proposal: read }));
    await settle();
    expect(question("Farfar")).toBeNull();
    expect(opened("Farfar")).toHaveTextContent("makulerat i Stamboken");
  });
});

describe("CertificateForm's rows that differ: what is filled in and what waits (#787)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const settle = () => wait(300);
  const f = (value: string) => ({
    value,
    source: "läst" as const,
    read: value,
  });
  const full = (over: Proposal["fields"] = {}): Proposal => ({
    fields: {
      paper_number: f("G9001-2511"),
      paper_certificate: f("990024"),
      name: f("Elsa"),
      sex: { value: "female", source: "läst", read: "Hona" },
      birth_date: f("2025-05-10"),
      color: f("viltgrå"),
      litter_size: f("5"),
      litter_size6w: f("4"),
      father: f("G9002-2311"),
      mother: f("G9001-2211"),
      ...over,
    },
    checks: [],
  });
  const sent = (raw: object, fields: Proposal["fields"]) => ({
    transcription: raw as InboxDocument["transcription"],
    transcription_proposal: { fields, checks: [] } as Proposal,
  });
  const answers = (rows: Reconciliation["rows"]) =>
    vi.mocked(reconcileDocument).mockResolvedValue({ rows, checks: [] });
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const field = (label: string) => screen.getByLabelText(label);
  const inRows = () => [
    ...document.querySelectorAll("[data-row]:not([class*='cell'])"),
  ];
  /** The sender wrote 990024 and Elsa, the reading has another certificate number, and perhaps another name. */
  const two = (number = "990074", name = "Elza") =>
    doc({
      proposal: full({ paper_certificate: f(number), name: f(name) }),
      ...sent(
        { intygsnummer: "990024", namn: "Elsa" },
        { paper_certificate: f("990024"), name: f("Elsa") },
      ),
    });
  beforeEach(() => answers({}));

  it("fills in the reading's for the rows not chosen, and keeps what was typed", async () => {
    show(two());
    await settle();
    type("Far", "G9009-2311");
    type("Kön", "male");
    click("Fyll i det inlästa");
    await settle();
    expect(field("Far")).toHaveValue("G9009-2311");
    expect(field("Kön")).toHaveValue("male");
    expect(rowOf("Intygsnummer")).toHaveTextContent("990074");
    expect(rowOf("Namn")).toHaveTextContent("Elza");
    expect(spara()).toBeEnabled();
  });

  it("fills in the number the button says, with what was read beside it", async () => {
    show(
      doc({
        proposal: full({
          father: {
            value: "G1274-2211",
            source: "härlett",
            read: "G1374 2211",
          },
        }),
        ...sent(
          { far: { genbanksnr: "G1375", ar_kull_individ: "2211" } },
          { father: { value: null, source: "avviker", read: "G1375 2211" } },
        ),
      }),
    );
    await settle();
    click("Bildtolkningen G1274-2211, läste G1374 2211");
    await settle();
    expect(rowOf("Far")).toHaveTextContent("G1274-2211");
  });

  it("waits for the choice also while the photo is read again, and when that fails", async () => {
    const d = two("990074", "Elsa");
    const { rerender } = show(d);
    await settle();
    expect(spara()).toBeDisabled();
    for (const interpretation_status of ["vantar", "misslyckad"] as const) {
      rerender(form({ ...d, interpretation_status, proposal: null }));
      await settle();
      expect(spara()).toBeDisabled();
    }
  });

  it("asks again about a row chosen by itself when a new reading has another value", async () => {
    const { rerender } = show(two("990074", "Elsa"));
    await settle();
    click("Bildtolkningen 990074");
    await settle();
    expect(spara()).toBeEnabled();
    rerender(form(two("990099", "Elsa")));
    await settle();
    expect(spara()).toBeDisabled();
    // what is typed by hand is not asked about again
    click("Ingen stämmer, skriv själv");
    type("Intygsnummer", "990050");
    click("Klar");
    rerender(form(two("990098", "Elsa")));
    await settle();
    expect(spara()).toBeEnabled();
  });

  it("does not call the registry's count the reading's", async () => {
    show(
      doc({
        proposal: full({ litter_size: { value: "6", source: "härlett" } }),
        ...sent(
          { fodda_i_kullen: "5" },
          { litter_size: { value: null, source: "avviker", read: "5" } },
        ),
      }),
    );
    await settle();
    expect(inRows()).toEqual([]);
    expect(rowOf("Antal födda")).not.toHaveTextContent("bildtolkningen");
    expect(spara()).toBeEnabled();
  });

  it("does not ask when both say the same in different words", async () => {
    show(
      doc({
        proposal: full({
          litter_size: { value: "5", source: "läst", read: "5 st" },
          mother: {
            value: "G9001-2211",
            source: "härlett",
            read: "G9OO1 2211",
          },
        }),
        ...sent(
          {
            fodda_i_kullen: "5",
            mor: { genbanksnr: "G9001", ar_kull_individ: "2211" },
          },
          { litter_size: f("5"), mother: f("G9001-2211") },
        ),
      }),
    );
    await settle();
    expect(inRows()).toEqual([]);
    expect(spara()).toBeEnabled();
  });

  it("does not open a grandparent there is nothing to do about", async () => {
    answers({ farfar: { registry: "G9003-2011", status: "osaker" } });
    show(
      doc({
        proposal: full({
          farfar: { value: null, source: "osäker", read: "G9?03 2011" },
        }),
      }),
    );
    await settle();
    expect(inRows()).toEqual([]);
  });

  it("takes Klar as the choice when the field is already right", async () => {
    show(two("990074", "Elsa"));
    await settle();
    click("Ingen stämmer, skriv själv");
    click("Klar");
    await settle();
    expect(rowOf("Intygsnummer")).toHaveTextContent("990074");
    expect(screen.queryByLabelText("Intygsnummer")).toBeNull();
    expect(spara()).toBeEnabled();
  });

  it("closes a row the registry has a remark on, with the remark", async () => {
    answers({
      paper_certificate: {
        registry: "digitalt intyg",
        status: "skiljer",
        note: "ersätter det digitala",
      },
    });
    show(doc({ proposal: full() }));
    await settle();
    type("Intygsnummer", "990025");
    await settle();
    click("Klar");
    await settle();
    expect(screen.queryByLabelText("Intygsnummer")).toBeNull();
    expect(rowOf("Intygsnummer")).toHaveTextContent(
      "Du skrev det. Ersätter det digitala.",
    );
  });

  it("keeps an emptied mandatory row open", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: (typed as { paper_number?: string }).paper_number
        ? {
            paper_number: {
              registry: "G9001-2511",
              status: "skiljer",
              note: "finns redan",
            },
          }
        : {},
      checks: [],
    }));
    show(doc({ interpretation_status: "misslyckad", proposal: null }));
    type("Individnummer på pappret", "G9001-2511");
    await settle();
    type("Individnummer på pappret", "");
    await settle();
    const done = screen.queryByRole("button", { name: "Klar" });
    if (done) fireEvent.click(done);
    await settle();
    expect(field("Individnummer på pappret")).toBeInTheDocument();
    expect(screen.queryByText("Alla rader är avgjorda")).toBeNull();
  });

  it("says what was typed in a row left without Klar", async () => {
    show(two());
    await settle();
    click("Ingen stämmer, skriv själv");
    type("Intygsnummer", "990099");
    fireEvent.click(rowOf("Namn"));
    expect(rowOf("Intygsnummer")).toHaveTextContent("Du har skrivit 990099");
  });

  it("goes to the rabbit whose number is chosen", async () => {
    const read = full();
    read.fields.individual = f("G9001-2511");
    show(
      doc({
        proposal: read,
        ...sent(
          { genbanksnr: "G9001", ar_kull_individ: "2517" },
          { individual: f("G9001-2517"), paper_number: f("G9001-2517") },
        ),
      }),
    );
    await settle();
    click("Insändaren G9001-2517");
    await settle();
    expect(field("Individnummer i Stamboken")).toHaveValue("G9001-2517");
  });

  it("fills in the sender's number with the genebank's letter", async () => {
    show(
      doc({
        proposal: full({ father: { value: null, source: "osäker" } }),
        ...sent(
          { far: { genbanksnr: "9002", ar_kull_individ: "2311" } },
          {
            father: {
              value: null,
              source: "osäker",
              read: "9002 2311",
              number: "G9002-2311",
            },
          },
        ),
      }),
    );
    await settle();
    click("Ta insändarens: Far");
    expect(field("Far")).toHaveValue("G9002-2311");
  });

  it("goes on to the next row with the focus when the answer closes one", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => {
      const row = (key: "name" | "sex", theirs: string): ReconciledRow => ({
        registry: theirs,
        value: theirs,
        status:
          (typed as Record<string, unknown>)[key] === theirs
            ? "stammer"
            : "skiljer",
      });
      return {
        rows: { name: row("name", "Elin"), sex: row("sex", "male") },
        checks: [],
      };
    });
    const read = full();
    read.fields.individual = f("G9001-2511");
    show(doc({ proposal: read }));
    await settle();
    expect(rowOf("Kön")).toHaveTextContent("Stamboken Hane"); // not "male"
    click("Samma som Stamboken: Namn");
    await settle();
    expect(
      screen.getByRole("region", { name: "Att avgöra: Kön" }),
    ).toHaveFocus();
    expect(rowOf("Namn")).toHaveTextContent("Samma som i Stamboken.");
  });

  it("starts over when the view changes", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows:
        (typed as { mode?: string }).mode === "pappersintyg"
          ? { name: { registry: "Elin", status: "skiljer" } }
          : {},
      checks: [],
    }));
    const read = full();
    read.fields.individual = f("G9001-2511");
    show(doc({ proposal: read }));
    await settle();
    expect(inRows()).toHaveLength(1);
    click("Ny kanin");
    await settle();
    expect(inRows()).toEqual([]);
  });

  it("only shows the sender's words in Köpt kanin", async () => {
    show(
      doc({
        held_elsewhere: { id: 5, number: "G9001-2511", herd: "G9001" } as never,
        proposal: full({ name: { value: null, source: "osäker" } }),
        ...sent({ namn: "Rosa" }, { name: f("Rosa") }),
      }),
    );
    await settle();
    expect(rowOf("Namn")).toHaveTextContent("insändaren skrev Rosa");
    expect(
      screen.queryByRole("button", { name: "Ta insändarens: Namn" }),
    ).toBeNull();
  });

  const payload = async () => {
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Nej", detail: "Nej" },
    });
    fireEvent.click(spara());
    await settle();
    return vi.mocked(saveCertificate).mock.lastCall![2] as Record<
      string,
      unknown
    >;
  };

  it("uses the sender's for the rows not chosen, and her words where the form is empty", async () => {
    const d = two();
    d.transcription = {
      ...d.transcription,
      ogonfarg: "Brun",
      fodda_i_kullen: "6",
    } as never;
    d.transcription_proposal!.fields.litter_size = f("6");
    show(d);
    await settle();
    click("Bildtolkningen 990074");
    click("Använd insändarens uppgifter");
    await settle();
    expect(rowOf("Intygsnummer")).toHaveTextContent("990074");
    expect(rowOf("Namn")).toHaveTextContent("Elsa");
    expect(rowOf("Antal födda")).toHaveTextContent("6");
    expect(field("Ögonfärg")).toHaveValue("Brun");
    expect(await payload()).toMatchObject({
      paper_certificate: "990074",
      name: "Elsa",
      litter_size: 6,
    });
  });

  it("chooses the sender's also where Stamboken has another", async () => {
    const d = two();
    for (const key of ["paper_certificate", "name"])
      Object.assign(d.transcription_proposal!.fields[key]!, {
        value: null,
        source: "avviker",
      });
    show(d);
    await settle();
    click("Använd insändarens uppgifter");
    await settle();
    expect(rowOf("Intygsnummer")).toHaveTextContent("990024");
    expect(spara()).toBeEnabled();
  });

  it("leaves an unsure reading to a click of its own", async () => {
    const d = two();
    d.proposal!.fields.name = { value: null, source: "osäker", read: "Elza" };
    show(d);
    await settle();
    click("Fyll i det inlästa");
    await settle();
    expect(rowOf("Intygsnummer")).toHaveTextContent("Från bildtolkningen.");
    expect(rowOf("Namn")).not.toHaveTextContent("Från bildtolkningen.");
    expect(spara()).toBeDisabled();
  });

  it("does not take up a choice again when an old reading comes back", async () => {
    const { rerender } = show(two("990074", "Elsa"));
    await settle();
    click("Bildtolkningen 990074");
    rerender(form(two("990099", "Elsa")));
    await settle();
    click("Bildtolkningen 990099");
    await settle();
    expect(spara()).toBeEnabled();
    rerender(form(two("990074", "Elsa")));
    await settle();
    expect(spara()).toBeDisabled();
  });

  it("asks about the sender's value taken before the photo was read", async () => {
    const d = two("990074", "Elsa");
    const { rerender } = show({
      ...d,
      interpretation_status: "vantar",
      proposal: null,
    });
    await settle();
    click("Ta insändarens: Intygsnummer");
    act(() => field("Intygsnummer").blur()); // it does not move while it has the focus
    rerender(form(d));
    await settle();
    expect(opened("Intygsnummer")).toHaveTextContent(
      "Klicka på det som står på fotot",
    );
    expect(screen.queryByLabelText("Intygsnummer")).toBeNull();
  });

  it("says a refusal again when the same comes back", async () => {
    show(two());
    await settle();
    click("Använd insändarens uppgifter");
    await settle();
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "Nej",
        detail: "Intygsnumret 990024 används redan.",
        extensions: { field: "paper_certificate" },
      },
    });
    fireEvent.click(spara());
    await settle();
    const said = () => rowOf("Intygsnummer").textContent;
    expect(said()).toContain("används redan");
    fireEvent.click(
      within(rowOf("Intygsnummer")).getByRole("button", { name: "Klar" }),
    );
    expect(said()).not.toContain("används redan");
    await settle();
    fireEvent.click(spara());
    await settle();
    expect(saveCertificate).toHaveBeenCalledTimes(2);
    expect(said()).toContain("används redan");
  });

  const kin = (registry: string, status: "stammer" | "skiljer") => ({
    father: { registry: "G9002-2311", status: "stammer" as const },
    farfar: { registry, status, known: true, note: "skiljer sig" },
  });
  const farfar = () =>
    doc({
      proposal: full({ farfar: { ...f("G9003-2011"), read: "G9003 2011" } }),
      ...sent({ farfar: { genbanksnr: "G9003", ar_kull_individ: "2017" } }, {}),
    });

  it("asks about the same number where Stamboken's rabbit is not voided", async () => {
    answers(kin("G9003-2011", "skiljer"));
    show(farfar());
    await settle();
    expect(question("Farfar")).not.toBeNull();
  });

  it("has a grandparent chosen where the two differ and one is Stamboken's", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: kin(
        "G9003-2011",
        (typed as { farfar?: string }).farfar === "G9003-2011"
          ? "stammer"
          : "skiljer",
      ),
      checks: [],
    }));
    show(farfar());
    await settle();
    expect(spara()).toBeDisabled();
    expect(screen.getByText("Kvar att fylla i: farfar.")).toBeInTheDocument();
    click("Insändaren G9003-2017");
    await settle();
    expect(question("Farfar")).not.toBeNull(); // the paper has another than Stamboken
    expect(spara()).toBeDisabled();
  });

  it("does not take another genebank's number for the same", async () => {
    show(
      doc({
        proposal: full({
          father: {
            value: null,
            source: "avviker",
            read: "9002 2311",
            number: "G9002-2311",
          },
        }),
        ...sent(
          { far: { genbanksnr: "M9002", ar_kull_individ: "2311" } },
          {
            father: {
              value: null,
              source: "avviker",
              read: "M9002 2311",
              number: "M9002-2311",
            },
          },
        ),
      }),
    );
    await settle();
    expect(opened("Far")).toHaveTextContent("Klicka på det som står på fotot");
  });

  it("takes the certificate number as the server read it", async () => {
    const d = two("990074", "Elsa");
    d.proposal!.fields.paper_certificate!.read = "990 074";
    show(d);
    await settle();
    click(/^Bildtolkningen 990/);
    await settle();
    expect(await payload()).toMatchObject({ paper_certificate: "990074" });
  });

  it("has no answer to give, and no letter, before the source is chosen", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => {
      const { name } = typed as { name: string };
      return {
        rows: {
          name: {
            registry: "Elsa",
            value: "Elsa",
            status: name === "Elsa" ? "stammer" : "skiljer",
          },
        },
        checks: [],
      };
    });
    const d = two("990024", "Elza");
    d.proposal!.fields.individual = f("G9001-2511");
    show(d);
    await settle();
    expect(opened("Namn")).toHaveTextContent("Klicka på det som står på fotot");
    expect(screen.queryByRole("button", { name: WRONG })).toBeNull();
    click("Insändaren Elsa"); // what Stamboken has: the row closes, and the focus is not lost
    await settle();
    expect(
      screen.getByRole("heading", { name: "Alla rader är avgjorda" }),
    ).toHaveFocus();
  });

  it("keeps the rabbit when a number that is neither's is kept with Klar", async () => {
    const at = (read: string) => {
      const p = full({ paper_number: f(read) });
      p.fields.individual = f(read);
      return doc({
        proposal: p,
        ...sent(
          { genbanksnr: "G9001", ar_kull_individ: "2517" },
          { individual: f("G9001-2517"), paper_number: f("G9001-2517") },
        ),
      });
    };
    const { rerender } = show(at("G9001-2511"));
    await settle();
    click("Bildtolkningen G9001-2511");
    rerender(form(at("G9001-2513")));
    await settle();
    click("Ingen stämmer, skriv själv");
    click("Klar");
    await settle();
    expect(field("Individnummer i Stamboken")).toHaveValue("G9001-2511");
  });

  it("reads out the value of an unsure reading's button", async () => {
    answers({ name: { registry: null, status: "osaker" } });
    show(
      doc({
        proposal: full({
          name: { value: null, source: "osäker", read: "Elza" },
        }),
      }),
    );
    await settle();
    openRow("Namn");
    expect(
      screen.getByRole("button", { name: "Ta inläst: Namn" }),
    ).toHaveAccessibleDescription("Elza");
  });

  it("keeps the choice of one of two rows when the sender's are used for the other", async () => {
    show(two());
    await settle();
    click("Bildtolkningen 990074");
    click("Använd insändarens uppgifter");
    await settle();
    expect(await payload()).toMatchObject({
      paper_certificate: "990074",
      name: "Elsa",
    });
  });

  it("asks again when a new reading agrees with the sender and not with what was chosen", async () => {
    const { rerender } = show(two("990074", "Elsa"));
    await settle();
    click("Bildtolkningen 990074");
    rerender(form(two("990024", "Elsa")));
    await settle();
    expect(spara()).toBeDisabled();
    openRow("Intygsnummer");
    click("Bildtolkningen 990024");
    await settle();
    expect(spara()).toBeEnabled();
    expect(await payload()).toMatchObject({ paper_certificate: "990024" });
  });

  it.each(["awaited", "failed"])(
    "waits with a new rabbit while the grandparents' first comparison is %s",
    async (how) => {
      vi.mocked(reconcileDocument).mockImplementation(() =>
        how === "failed" ? Promise.resolve(null) : new Promise(() => undefined),
      );
      show(farfar());
      await settle();
      expect(spara()).toBeDisabled();
      if (how === "awaited") return;
      click("Bildtolkningen G9003-2011");
      await settle();
      expect(spara()).toBeEnabled(); // not locked for ever
    },
  );

  it("lets the source be kept with Klar while the row is a question", async () => {
    answers({ name: { registry: "Elin", value: "Elin", status: "skiljer" } });
    const at = (name: string) => {
      const d = two("990024", name);
      d.proposal!.fields.individual = f("G9001-2511");
      return d;
    };
    const { rerender } = show(at("Elza"));
    await settle();
    click("Bildtolkningen Elza");
    rerender(form(at("Elca")));
    await settle();
    click("Ingen stämmer, skriv själv");
    click("Klar");
    await settle();
    expect(radio(WRONG, "Namn")).toBeInTheDocument();
  });

  it("goes to the rabbit only the sender has the number of", async () => {
    const d = two();
    delete d.proposal!.fields.paper_number;
    Object.assign(d.transcription!, {
      genbanksnr: "G9001",
      ar_kull_individ: "2517",
    });
    Object.assign(d.transcription_proposal!.fields, {
      individual: f("G9001-2517"),
      paper_number: f("G9001-2517"),
    });
    show(d);
    await settle();
    click("Använd insändarens uppgifter");
    await settle();
    expect(field("Individnummer i Stamboken")).toHaveValue("G9001-2517");
  });

  it("writes no letter before the rabbit's number is chosen", async () => {
    answers(kin("G9003-2099", "skiljer"));
    const d = farfar();
    Object.assign(d.transcription!, {
      genbanksnr: "G9007",
      ar_kull_individ: "2511",
      farfar: undefined,
    });
    d.transcription_proposal!.fields.paper_number = f("G9007-2511");
    render(
      <CertificateForm
        itemId={12}
        doc={d}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
        askBreeder={letterStub}
      />,
    );
    await settle();
    pick(UNSURE, "Farfar");
    await settle();
    expect(
      screen.queryByRole("button", { name: "Skriv frågan till uppfödaren" }),
    ).toBeNull();
    click("G9007-2511 (insändaren)");
    await settle();
    pick(UNSURE, "Farfar"); // an answer is for one rabbit
    click("Skriv frågan till uppfödaren");
    await settle();
    expect(screen.getByTestId("ask")).toHaveAttribute("data-herd", "G9007");
  });

  const MISFIT = {
    paper_number: {
      registry: "Stamboken ger G9001-2519",
      status: "skiljer" as const,
      note: "passar inte kullen",
    },
  };

  it("stays on a grandparent that is not Stamboken's, also while another row is left", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: {
        ...kin(
          "G9003-2011",
          (typed as { farfar?: string }).farfar === "G9003-2011"
            ? "stammer"
            : "skiljer",
        ),
        ...MISFIT,
      },
      checks: [],
    }));
    show(farfar());
    await settle();
    openRow("Farfar");
    click("Insändaren G9003-2017");
    await settle();
    expect(radio(WRONG, "Farfar")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Att avgöra: Farfar" }),
    ).toHaveFocus();
    openRow("Farfar");
    click("Bildtolkningen G9003-2011"); // Stamboken's: nothing more to answer
    await settle();
    expect(
      screen.queryByRole("region", { name: "Att avgöra: Farfar" }),
    ).toBeNull();
  });

  it("says of a closed row what is wrong with it, and Stamboken once", async () => {
    answers({ ...kin("G9003-2017", "skiljer"), ...MISFIT });
    show(farfar());
    await settle();
    openRow("Farfar");
    const number = rowOf("Individnummer på pappret");
    expect(number).toHaveTextContent("passar inte kullen");
    expect(number).toHaveTextContent("Stamboken ger G9001-2519");
    expect(number).not.toHaveTextContent("Stamboken Stamboken");
  });

  it("does not save on Enter in a field of the rest", async () => {
    show(doc({ proposal: full() }));
    await settle();
    expect(fireEvent.keyDown(input("Namn"), { key: "Enter" })).toBe(false);
  });

  // Codex 2026-12-31, on what the handler has touched
  const withNumbers = (sender: string | null, reading: string | null) => {
    const d = two();
    if (reading) d.proposal!.fields.paper_number = f(reading);
    else delete d.proposal!.fields.paper_number;
    if (sender) {
      const [herd, rest] = sender.split("-");
      Object.assign(d.transcription!, {
        genbanksnr: herd,
        ar_kull_individ: rest,
      });
      Object.assign(d.transcription_proposal!.fields, {
        individual: f(sender),
        paper_number: f(sender),
      });
    }
    return d;
  };

  it("keeps the rabbit picked by hand, and asks for the number, when all of the sender's are used", async () => {
    show(withNumbers("G9007-2511", null));
    await settle();
    click("Pappersintyg på en kanin som finns");
    type("Individnummer i Stamboken", "G9005-2511");
    await settle();
    click("Använd insändarens uppgifter");
    await settle();
    expect(field("Individnummer i Stamboken")).toHaveValue("G9005-2511");
    expect(rowOf("Intygsnummer")).toHaveTextContent("990024"); // the rest is used
    expect(field("Individnummer på pappret")).toHaveValue("");
    expect(spara()).toBeDisabled();
    type("Individnummer på pappret", "G9005-2511");
    await settle();
    expect(await payload()).toMatchObject({
      individual: "G9005-2511",
      paper_number: "G9005-2511",
    });
  });

  it("follows a new reading in what no one has touched: the number, and the letter's herd", async () => {
    answers(kin("G9003-2099", "skiljer"));
    const at = (reading: string) => {
      const d = farfar();
      d.transcription = {
        genbanksnr: "G9007",
        ar_kull_individ: "2511",
      } as InboxDocument["transcription"];
      d.transcription_proposal!.fields.paper_number = f("G9007-2511");
      d.proposal!.fields.paper_number = f(reading);
      return d;
    };
    const page = (d: InboxDocument) => (
      <CertificateForm
        itemId={12}
        doc={d}
        colors={["viltgrå"]}
        canSave
        onSaved={() => undefined}
        onSkip={() => undefined}
        askBreeder={letterStub}
      />
    );
    const { rerender } = render(page(at("G9001-2511")));
    await settle();
    type("Namn", "Runa");
    await settle();
    rerender(page({ ...at("G9001-2511"), proposal: null }));
    await settle();
    rerender(page(at("G9007-2511")));
    await settle();
    expect(field("Namn")).toHaveValue("Runa");
    expect(rowOf("Individnummer på pappret")).toHaveTextContent("G9007-2511");
    pick(UNSURE, "Farfar");
    click("Skriv frågan till uppfödaren");
    await settle();
    expect(screen.getByTestId("ask")).toHaveAttribute("data-herd", "G9007");
    pick(MISREAD, "Farfar");
    await settle();
    expect(await payload()).toMatchObject({
      paper_number: "G9007-2511",
      name: "Runa",
    });
  });

  it("keeps 'intyget är fel' for the value it was given for when the photo is read again (#832)", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: kin(
        "G9003-2011",
        (typed as { farfar?: string }).farfar === "G9003-2011"
          ? "stammer"
          : "skiljer",
      ),
      checks: [],
    }));
    const at = (number: string) =>
      doc({
        new_paper_asked: 7,
        proposal: full({ farfar: { ...f(number), source: "avviker" } }),
      });
    const { rerender } = show(at("G9003-2017"));
    await settle();
    pick(WRONG, "Farfar");
    await settle();
    expect(spara()).toBeEnabled();
    rerender(form(at("G9003-2011")));
    await settle();
    expect(rowOf("Farfar")).toHaveTextContent(
      "Intyget är fel: där står G9003-2017",
    );
    expect(spara()).toBeEnabled();
    expect(await payload()).toMatchObject({ paper_wrong: ["farfar"] });
    openRow("Farfar");
    pick(MISREAD, "Farfar"); // the handler's own change
    await settle();
    expect(spara()).toBeEnabled();
    expect(await payload()).not.toHaveProperty("paper_wrong");
  });

  it("asks again, with the paper's value kept, when the new reading also has another number (#832)", async () => {
    vi.mocked(reconcileDocument).mockImplementation(async (_i, _d, typed) => ({
      rows: kin(
        "G9003-2011",
        (typed as { farfar?: string }).farfar === "G9003-2011"
          ? "stammer"
          : "skiljer",
      ),
      checks: [],
    }));
    const at = (paper: string, number: string) =>
      doc({
        proposal: full({
          paper_number: { value: null, source: "osäker", read: paper }, // the box is empty: the letters go by the reading
          farfar: { ...f(number), source: "avviker" },
        }),
      });
    const { rerender } = show(at("G9001-2511", "G9003-2017"));
    await settle();
    pick(WRONG, "Farfar");
    await settle();
    rerender(form(at("G9001-2512", "G9003-2011")));
    await settle();
    expect(rowOf("Farfar")).toHaveTextContent("G9003-2017");
    expect(radio(WRONG, "Farfar")).toHaveAttribute("aria-pressed", "false");
    expect(spara()).toBeDisabled();
  });

  it("does not put back a count the handler has emptied", async () => {
    show(two());
    await settle();
    type("Antal födda", "");
    click("Fyll i det inlästa");
    await settle();
    expect(rowOf("Intygsnummer")).toHaveTextContent("990074");
    expect(field("Antal födda")).toHaveValue(null);
    expect(spara()).toBeDisabled();
    type("Antal födda", "6");
    await settle();
    expect(await payload()).toMatchObject({ litter_size: 6 });
  });

  it("keeps a typed name when the form is filled from the header", async () => {
    show(
      doc({ ...sent({ namn: "Elsa" }, { name: f("Elsa") }), proposal: null }),
    );
    await settle();
    type("Namn", "Runa");
    click("Använd insändarens uppgifter");
    await settle();
    expect(field("Namn")).toHaveValue("Runa");
    cleanup();
    const { rerender } = show(
      doc({ proposal: null, interpretation_status: "vantar" }),
    );
    type("Namn", "Runa");
    rerender(form(doc({ proposal: full() })));
    click("Fyll i det inlästa");
    await settle();
    expect(field("Namn")).toHaveValue("Runa");
    expect(field("Intygsnummer")).toHaveValue("990024");
    expect(await payload()).toMatchObject({ name: "Runa" });
  });

  it("does not save from the number dialog while a row is still to be chosen", async () => {
    const { rerender } = show(two("990024", "Elsa"));
    await settle();
    vi.mocked(saveCertificate).mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "number_conflict",
        detail: "Numret stämmer inte.",
        extensions: {
          check_status: "conflict",
          stamboken_number: "G9001-2512",
          paper_number: "G9001-2511",
          conflicts: [
            { kind: "litter", paper: "2", stamboken: "1", holder: null },
          ],
          choices: ["use_stamboken_number"],
          actions: [],
        },
      },
    });
    fireEvent.click(spara());
    await settle();
    const corrected = screen.getByRole("button", { name: /Pappret rättas/ });
    const before = vi.mocked(saveCertificate).mock.calls.length;
    rerender(form(two("990074", "Elsa")));
    await settle();
    expect(document.querySelector("form button[type=submit]")).toBeDisabled();
    fireEvent.click(corrected);
    await settle();
    expect(vi.mocked(saveCertificate).mock.calls).toHaveLength(before);
  });

  it("begins a closed row with a capital, also when only the photo has it", async () => {
    answers(kin("G9003-2011", "skiljer"));
    const d = two("990074", "Elsa"); // Namn is open first
    d.proposal!.fields.farfar = { ...f("G9003-2017"), source: "avviker" };
    show(d);
    await settle();
    expect(rowOf("Namn").tagName).not.toBe(rowOf("Farfar").tagName);
    expect(rowOf("Farfar")).toHaveTextContent(
      /^FarfarBildtolkningen G9003-2017, Stamboken G9003-2011/,
    );
  });
});

describe("#787: a new rabbit whose paper has another number or count than Stamboken", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const OURS = "G9001-2511";
  const PAPERS = "G9001-2521";
  const PHOTO = `Fotot lästes fel: på intyget står ${OURS}`;
  const PAPER = `Intyget är fel: rätt är ${OURS}`;
  const RIGHT = "Intyget stämmer: visa vad som ska ändras i Stamboken";
  const NUMBER = "Individnummer på pappret";
  const f = (value: string, source: "läst" | "avviker" = "läst") => ({
    value: source === "läst" ? value : null,
    source,
    read: value,
  });
  const read = (
    number = PAPERS,
    born = "5",
    alive = "5",
  ): Partial<InboxDocument> => ({
    proposal: {
      fields: {
        paper_number:
          number === OURS
            ? f(number)
            : { ...f(number, "avviker"), registry: OURS },
        paper_certificate: f("990024"),
        sex: f("female"),
        birth_date: f("2025-05-20"),
        color: f("viltgrå"),
        litter_size:
          born === "5" ? f(born) : { ...f(born, "avviker"), registry: 5 },
        litter_size6w:
          alive === "5" ? f(alive) : { ...f(alive, "avviker"), registry: 5 },
        father: f("G9001-2311"),
        mother: f("G9001-2211"),
      },
      checks: [],
    },
  });
  const count = (typed: string): ReconciledRow => ({
    registry: 5,
    value: 5,
    status: typed === "5" ? "stammer" : typed ? "skiljer" : "ingen",
  });
  const respond = async (
    _item: number,
    _doc: number,
    typed: Record<string, string>,
  ): Promise<Reconciliation> => ({
    rows: {
      paper_number:
        typed.paper_number === OURS
          ? {
              registry: `Stamboken ger ${OURS}`,
              status: "stammer",
              note: "passar kullen",
            }
          : {
              registry: `Stamboken ger ${OURS}`,
              status: "skiljer",
              note: "passar inte kullen",
              ...([PAPERS, "G9001-25021"].includes(typed.paper_number) && {
                typed: typed.paper_number,
                conflict: {
                  stamboken_number: OURS,
                  paper_number: PAPERS,
                  status: "conflict",
                  conflicts: [
                    {
                      kind: "litter",
                      paper: "2",
                      stamboken: "1",
                      holder: null,
                    },
                  ],
                  choices: ["use_stamboken_number", "paper_is_right"],
                  actions: [
                    {
                      kind: "litter",
                      text: "Byt kullens nummer.",
                      self_service: null,
                      manager_message: "Pappersintyget säger något annat.",
                    },
                  ],
                },
              }),
            },
      litter_size: count(typed.litter_size),
      litter_size6w: count(typed.litter_size6w),
    },
    checks: [],
  });
  const page = (
    more: Partial<InboxDocument>,
    canAsk = true,
    props: Partial<React.ComponentProps<typeof CertificateForm>> = {},
  ) => (
    <CertificateForm
      itemId={12}
      doc={doc(more)}
      colors={["viltgrå"]}
      canSave
      askBreeder={canAsk ? letterStub : undefined}
      onSaved={() => undefined}
      onSkip={() => undefined}
      {...props}
    />
  );
  const open = async (
    more = read(),
    canAsk = true,
    props: Parameters<typeof page>[2] = {},
  ) => {
    vi.mocked(reconcileDocument).mockImplementation(respond);
    vi.mocked(trySave).mockResolvedValue({ plan: [], refused: false });
    vi.mocked(saveCertificate).mockResolvedValue({ ok: false } as never);
    const view = render(page(more, canAsk, props));
    await wait(600);
    await wait(600);
    return view;
  };
  const spara = () => screen.getByRole("button", { name: "Spara och nästa" });
  const say = async (row: string, name: string | RegExp) => {
    openRow(row);
    fireEvent.click(within(rowOf(row)).getByRole("button", { name }));
    await wait(600);
  };
  const sent = async () => {
    fireEvent.click(spara());
    await wait(0);
    return vi.mocked(saveCertificate).mock.lastCall?.[2];
  };
  const tried = () => vi.mocked(trySave).mock.lastCall?.[2];

  it("a number that fits, and counts that agree, are not asked about", async () => {
    await open(read(OURS));
    expect(document.querySelectorAll("[data-question]")).toHaveLength(0);
    expect(spara()).toBeEnabled();
    expect(await sent()).not.toHaveProperty("resolution.choice");
  });

  it("asks about the number read, before Spara", async () => {
    await open();
    const row = rowOf(NUMBER);
    for (const name of [PHOTO, PAPER, RIGHT, UNSURE])
      expect(within(row).getByRole("button", { name })).toBeVisible();
    expect(spara()).toBeDisabled();
    expect(
      screen.getByText("Kvar att fylla i: vad som gäller för individnummer."),
    ).toBeInTheDocument();
  });

  it("a misread number becomes Stamboken's, and the certificate is saved", async () => {
    await open();
    await say(NUMBER, PHOTO);
    expect(rowOf(NUMBER)).toHaveTextContent(`${OURS}Numret som Stamboken ger.`);
    const body = await sent();
    expect(body).toMatchObject({ paper_number: OURS });
    expect(body).not.toHaveProperty("resolution.choice");
    // the same misreading typed back is asked about again, also when it was answered before
    openRow(NUMBER);
    type(NUMBER, PAPERS);
    await wait(600);
    expect(spara()).toBeDisabled();
  });

  it("a number said to be right after all takes the answer before it away", async () => {
    await open();
    await say(NUMBER, PAPER);
    expect(spara()).toBeEnabled();
    await say(NUMBER, RIGHT);
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    await wait(600);
    expect(spara()).toBeDisabled();
  });

  it("a number written with a zero is asked about too, and saved as it is written", async () => {
    await open(read("G9001-25021"));
    expect(spara()).toBeDisabled();
    await say(NUMBER, PAPER);
    expect(await sent()).toMatchObject({
      paper_number: "G9001-25021",
      resolution: { expected_number: OURS },
    });
  });

  it("Spara waits until the number and the counts have been compared", async () => {
    let answers: (() => void)[] = [];
    vi.mocked(reconcileDocument).mockImplementation(
      (...args) =>
        new Promise((done) => {
          const [item, document_, typed] = args;
          answers.push(() => done(respond(item, document_, typed)));
        }),
    );
    const answerAll = async () => {
      answers.forEach((a) => a());
      answers = [];
      await wait(600);
    };
    render(page(read(OURS)));
    await wait(600);
    expect(spara()).toBeDisabled();
    await answerAll();
    await answerAll();
    expect(spara()).toBeEnabled();
    type("Färg", "viltgrå"); // nothing the answers are about
    expect(spara()).toBeEnabled();
    openRow("Antal födda");
    type("Antal födda", "6");
    expect(spara()).toBeDisabled();
    await wait(600);
    await answerAll();
    expect(spara()).toBeDisabled(); // now it is a question
  });

  it("the sale date of the rabbit read is not for another one read later", async () => {
    const props = { buyer: "G1" };
    const { rerender } = await open(read(), true, props);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2025-08-01" } },
    );
    rerender(page({ ...read(), proposal: null }, true, props));
    await wait(600);
    rerender(page(read("G9001-2512"), true, props));
    await wait(600);
    await wait(600);
    openRow(NUMBER);
    expect(input(NUMBER)).toHaveValue("");
  });

  it("an item without a genebank has the colours of the number shown", async () => {
    await open(read(), true, {
      colors: [],
      colorsByLetter: { G: ["viltgrå"], M: ["blå"] },
    });
    await say(NUMBER, PAPER);
    expect(spara()).toBeEnabled();
    expect(await sent()).toMatchObject({ color: "viltgrå" });
  });

  it("a letter waits until the number is settled", async () => {
    await open(read(PAPERS, "4"));
    await say("Antal födda", UNSURE);
    const write = () =>
      screen.queryByRole("button", { name: "Skriv frågan till uppfödaren" });
    expect(write()).toBeNull();
    expect(
      screen.getByText(/Svara på individnumret först/),
    ).toBeInTheDocument();
    await say(NUMBER, PAPER);
    fireEvent.click(write()!);
    await wait(600);
    const { value } = screen.getByTestId("ask") as HTMLTextAreaElement;
    expect(value).toContain(`pappersintyget för ${OURS} i Stamboken`);
    expect(value).toContain(
      `- Individnummer: på intyget ${PAPERS}, rätt är ${OURS}\n- Antal födda: på intyget 4, i Stamboken 5\nVilket är rätt för antal födda?`,
    );
  });

  it("a wrong count born says nothing of how many were alive", async () => {
    vi.mocked(reconcileDocument).mockReset();
    const { rerender } = await open(read(OURS));
    const preliminary = async (
      ...args: Parameters<typeof respond>
    ): Promise<Reconciliation> => {
      const [item, document_, typed] = args;
      const { rows } = await respond(item, document_, typed);
      return {
        rows: { ...rows, litter_size6w: { registry: null, status: "ingen" } },
        checks: [],
      };
    };
    vi.mocked(reconcileDocument).mockImplementation(preliminary);
    const more = read(OURS, "6");
    more.proposal!.fields.litter_size6w = f("6");
    rerender(page({ ...more, proposal: null }));
    await wait(600);
    rerender(page(more));
    await wait(600);
    await wait(600);
    await say("Antal födda", WRONG);
    expect(spara()).toBeEnabled();
    expect(spara().closest("form")!.checkValidity()).toBe(true);
    expect(await sent()).toMatchObject({
      litter_size: 6,
      litter_size6w: 6,
      paper_wrong: ["litter_size"],
    });
  });

  it("an answer for a count goes along when Stamboken no longer has the count, and is refused", async () => {
    await open(read(OURS, "5", "4"));
    await say("Levande efter 6 veckor", WRONG);
    vi.mocked(reconcileDocument).mockImplementation(async (...args) => {
      const [item, document_, typed] = args;
      const { rows } = await respond(item, document_, typed);
      return {
        rows: { ...rows, litter_size6w: { registry: null, status: "ingen" } },
        checks: [],
      };
    });
    type("Intygsnummer", "990025"); // compared once more
    await wait(600);
    await wait(600);
    expect(spara()).toBeDisabled(); // the count is asked for
    openRow("Levande efter 6 veckor");
    type("Levande efter 6 veckor", "4");
    await wait(600);
    await wait(600);
    expect(await sent()).toMatchObject({
      litter_size6w: 4,
      registry_kept: { litter_size6w: "5" }, // 409 from the API
    });
  });

  const withRows = (rows: Reconciliation["rows"]) =>
    vi.mocked(reconcileDocument).mockImplementation(async (...args) => {
      const [item, document_, typed] = args;
      const as = await respond(item, document_, typed);
      return { ...as, rows: { ...as.rows, ...rows } };
    });

  it("which kit is dead is no longer asked once the paper's count is said to be wrong (#931)", async () => {
    const rows = [3, 4].map((n) => ({
      id: 70 + n,
      name: `Unge ${n}`,
      text: `Unge ${n}: hona`,
    }));
    const offer = { litter: 5, count: 1, alive: 4, rows, text: "Välj unge." };
    await open(read(OURS, "4", "4"));
    // as the API: a paper with the wrong count born confirms no count alive, so no kit is too many
    vi.mocked(trySave).mockImplementation(async (_item, _doc, body) =>
      body.paper_wrong
        ? { plan: ["Kaninen registreras."], refused: false }
        : { plan: ["Välj unge."], refused: true, mark_dead: offer },
    );
    withRows({ litter_size6w: { registry: null, status: "ingen" } });
    const asked = () =>
      screen.queryByRole("group", { name: "Vilken unge är död?" });
    await say("Antal födda", MISREAD);
    openRow("Levande efter 6 veckor");
    type("Levande efter 6 veckor", "4");
    await wait(600);
    expect(asked()).toBeVisible();
    expect(spara()).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Unge 3: hona" }));
    await wait(600);
    openRow("Antal födda");
    fireEvent.click(
      within(rowOf("Antal födda")).getByRole("button", { name: WRONG }),
    );
    expect(asked()).toBeNull(); // at once, not after the next trial
    await wait(600);
    expect(asked()).toBeNull();
    expect(await sent()).not.toHaveProperty("mark_dead");
  });

  it("an answer for a count holds for another number, and for no other litter", async () => {
    await open(read(PAPERS, "5", "4"));
    await say("Levande efter 6 veckor", WRONG);
    await say(NUMBER, PHOTO);
    expect(spara()).toBeEnabled();
    expect(await sent()).toMatchObject({
      registry_kept: { litter_size6w: "5" },
      paper_wrong: ["litter_size6w"],
    });
    type("Födelsedatum", "2025-08-20"); // another litter with as many
    await wait(600);
    await wait(600);
    expect(spara()).toBeDisabled();
  });

  it("a count that has become preliminary is not confirmed when the number is corrected", async () => {
    await open(read(PAPERS, "5", "4"));
    openRow("Levande efter 6 veckor");
    type("Levande efter 6 veckor", "3");
    type("Levande efter 6 veckor", "4");
    await wait(600);
    await say("Levande efter 6 veckor", WRONG);
    withRows({ litter_size6w: { registry: null, status: "ingen" } });
    await say(NUMBER, PHOTO);
    await wait(600);
    expect(await sent()).toMatchObject({
      litter_size6w: 4,
      registry_kept: { litter_size6w: "5" }, // 409 from the API
    });
  });

  it("the question keeps what it says while the values are compared, so that its buttons stay in place", async () => {
    await open();
    expect(rowOf(NUMBER)).toHaveTextContent("passar inte kullen");
    vi.mocked(reconcileDocument).mockImplementation(
      () => new Promise(() => undefined),
    );
    type("Intygsnummer", "990025");
    await wait(600);
    expect(screen.getByText("Jämför med registret …")).toBeInTheDocument();
    expect(rowOf(NUMBER)).toHaveTextContent("passar inte kullen");
  });

  it("the plan is for the answer on the row, also when the mode is changed and back", async () => {
    await open();
    await say(NUMBER, PAPER);
    vi.mocked(trySave).mockClear();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    await wait(600);
    await wait(600);
    vi.mocked(trySave).mockResolvedValueOnce({
      plan: ["När du sparar öppnas rutan där du väljer."],
    } as never);
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    await wait(600);
    expect(
      screen.queryByText("När du sparar öppnas rutan där du väljer."),
    ).toBeNull();
    await wait(600);
    expect(vi.mocked(trySave).mock.lastCall![2]).toMatchObject({
      resolution: { expected_number: OURS },
    });
  });

  it("a count that is asked about is listed once as left to do", async () => {
    await open(read(OURS));
    openRow("Antal födda");
    type("Antal födda", "3"); // fewer than the 5 alive
    openRow("Levande efter 6 veckor");
    type("Levande efter 6 veckor", "4"); // Stamboken has 5
    await wait(600);
    await wait(600);
    expect(screen.getByText(/^Kvar att fylla i/)).toHaveTextContent(
      "Kvar att fylla i: vad som gäller för antal födda och levande efter 6 veckor.",
    );
  });

  it("a count typed once more is asked about once more", async () => {
    await open(read(OURS, "4"));
    await say("Antal födda", MISREAD);
    expect(spara()).toBeEnabled();
    openRow("Antal födda");
    type("Antal födda", "5");
    await wait(600);
    type("Antal födda", "4");
    await wait(600);
    await wait(600);
    expect(spara()).toBeDisabled();
  });

  it("something more that is wrong with the number is asked about", async () => {
    await open();
    await say(NUMBER, PAPER);
    const { paper_number } = (
      await respond(12, 31, { paper_number: PAPERS } as never)
    ).rows;
    const [first] = paper_number!.conflict!.conflicts;
    withRows({
      paper_number: {
        ...paper_number!,
        conflict: {
          ...paper_number!.conflict!,
          conflicts: [first, { ...first, kind: "number_taken" }],
        },
      },
    });
    type("Intygsnummer", "990025"); // compared once more
    await wait(600);
    await wait(600);
    expect(spara()).toBeDisabled();
  });

  it("an open letter is not sent while the number has no answer", async () => {
    const blocked = vi.fn();
    await open(read(PAPERS, "4"), true, {
      askBreeder: (...args) => {
        blocked(args[3]);
        return letterStub(...args);
      },
    });
    await say(NUMBER, PAPER);
    await say("Antal födda", UNSURE);
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
    );
    await wait(600);
    expect(blocked).toHaveBeenLastCalledWith(false);
    await say(NUMBER, RIGHT);
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    await wait(600);
    expect(blocked).toHaveBeenLastCalledWith(
      "Svara på individnumret först, så att rätt nummer står i mejlet.",
    );
    expect((screen.getByTestId("ask") as HTMLTextAreaElement).value).toContain(
      `pappersintyget för ${OURS}`,
    );
  });

  it("Spara waits for the comparison after another reading and another mode too", async () => {
    const { rerender } = await open(read(OURS));
    openRow("Far");
    type("Far", "G9001-2312");
    await wait(600);
    await wait(600);
    expect(spara()).toBeEnabled();
    vi.mocked(reconcileDocument).mockImplementation(
      () => new Promise(() => undefined),
    );
    const more = read(OURS);
    more.proposal!.fields.father = f("G9001-2313");
    rerender(page(more));
    expect(spara()).toBeDisabled();
  });

  it("a comparison of a rabbit in Stamboken is not one of a new rabbit", async () => {
    await open(read(OURS));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      }),
    );
    await wait(600);
    vi.mocked(reconcileDocument).mockImplementation(
      () => new Promise(() => undefined),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ny kanin" }));
    expect(spara()).toBeDisabled();
  });

  it.each([
    ["G9001-2012 Greta", "G9001-2012", "Intyget är fel: rätt är G9001-2012"],
    ["finns inte", undefined, "Intyget är fel"],
  ])(
    "a mother who is %s in Stamboken: the right number is hers or none",
    async (registry, link, name) => {
      withRows({
        mother: { registry, link, status: "skiljer", value: "G9001-2012" },
      });
      const more = read(OURS);
      more.proposal!.fields.individual = f(OURS);
      render(page(more));
      await wait(600);
      await wait(600);
      openRow("Mor");
      expect(
        within(rowOf("Mor")).getByRole("button", { name }),
      ).toBeInTheDocument();
      expect(rowOf("Mor")).not.toHaveTextContent("står finns inte");
    },
  );

  it("a number said to be wrong stays the new rabbit's when the photo is read as another", async () => {
    const { rerender } = await open();
    await say(NUMBER, PAPER);
    rerender(page({ ...read(), proposal: null }));
    await wait(600);
    const other = read("G9001-2411");
    other.proposal!.fields.paper_number = f("G9001-2411");
    other.proposal!.fields.individual = f("G9001-2411");
    rerender(page(other));
    await wait(600);
    await wait(600);
    expect(screen.getByRole("button", { name: "Ny kanin" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(rowOf(NUMBER)).toHaveTextContent(`där står ${PAPERS}`);
  });

  it("a wrong number is saved as the dialog's Pappret rättas, also when it is tried", async () => {
    await open();
    await say(NUMBER, PAPER);
    expect(rowOf(NUMBER)).toHaveTextContent(
      `Intyget är fel: där står ${PAPERS}.`,
    );
    const resolution = {
      expected_number: OURS,
      choice: "use_stamboken_number",
      kinds: ["litter"],
    };
    expect(tried()).toMatchObject({ paper_number: PAPERS, resolution });
    expect(
      screen.getByText(
        "Kaninen registreras. Intyget läggs in när det är rättat.",
      ),
    ).toBeInTheDocument();
    const body = await sent();
    expect(body).toMatchObject({
      paper_number: PAPERS,
      resolution,
      registry_kept: {},
    });
    expect(body).not.toHaveProperty("paper_wrong");
  });

  it("a number that is right shows what to change in Stamboken, and saves nothing", async () => {
    await open();
    await say(NUMBER, RIGHT);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Byt kullens nummer.");
    expect(
      within(dialog).queryByRole("button", { name: "Pappret rättas" }),
    ).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Stäng" }));
    await wait(600);
    expect(spara()).toBeDisabled();
    expect(saveCertificate).not.toHaveBeenCalled();
  });

  it("the breeder is asked about the number", async () => {
    await open();
    await say(NUMBER, UNSURE);
    expect(spara()).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv frågan till uppfödaren" }),
    );
    await wait(600);
    const letter = screen.getByTestId("ask") as HTMLTextAreaElement;
    expect(letter.dataset.herd).toBe("G9001");
    expect(letter.value).toContain(
      `- Individnummer: på intyget ${PAPERS}, i Stamboken ${OURS}\n`,
    );
  });

  it("another number typed is not answered by the answer given", async () => {
    await open();
    await say(NUMBER, PAPER);
    openRow(NUMBER);
    fireEvent.click(
      within(rowOf(NUMBER)).getByRole("button", { name: /Skriv själv$/ }),
    );
    type(NUMBER, "G9001-2531");
    await wait(600);
    expect((await sent())?.resolution).toBeUndefined();
  });

  it.each([
    ["Antal födda", "litter_size", read(OURS, "4")],
    ["Levande efter 6 veckor", "litter_size6w", read(OURS, "5", "4")],
  ] as const)(
    "%s: a wrong count is answered on its row",
    async (label, key, more) => {
      await open(more);
      expect(spara()).toBeDisabled();
      openRow(label);
      expect(radio(CHANGE, label)).toBeNull();
      expect(rowOf(label)).toHaveTextContent(
        "Är det Stamboken som är fel? Rätta kullen först och öppna sedan ärendet igen.",
      );
      await say(label, WRONG);
      // 4 born on the paper and 5 alive: Stamboken's 5 born holds
      expect(spara()).toBeEnabled();
      expect(spara().closest("form")!.checkValidity()).toBe(true);
      expect(await sent()).toMatchObject({
        [key]: 4,
        registry_kept: { [key]: "5" },
        paper_wrong: [key],
      });
      await say(label, MISREAD);
      const body = await sent();
      expect(body).toMatchObject({ registry_kept: { [key]: "5" } });
      expect(body).not.toHaveProperty("paper_wrong");
    },
  );

  it("stays closed while the photo is read again, and keeps what was said of the paper", async () => {
    const { rerender } = await open();
    const reading = { ...read(), proposal: null };
    rerender(page(reading));
    await wait(600);
    expect(spara()).toBeDisabled(); // not answered
    rerender(page(read()));
    await wait(600);
    expect(spara()).toBeDisabled();
    await say(NUMBER, PAPER);
    expect(spara()).toBeEnabled();
    rerender(page(reading));
    await wait(600);
    rerender(page(read(OURS))); // the new reading has Stamboken's number
    await wait(600);
    await wait(600);
    expect(rowOf(NUMBER)).toHaveTextContent(`där står ${PAPERS}`);
    expect(await sent()).toMatchObject({
      paper_number: PAPERS,
      resolution: { expected_number: OURS },
    });
  });
});
