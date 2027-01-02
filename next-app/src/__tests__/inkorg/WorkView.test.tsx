import "@/i18n";
import { clickInAct } from "../breeding/clickInAct";
import "@testing-library/jest-dom/vitest";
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

const actions = vi.hoisted(() => ({
  changeState: vi.fn(),
  checkReportPhoto: vi.fn(),
  confirmMask: vi.fn(),
  findPaper: vi.fn(),
  reinterpretDocument: vi.fn(),
  removeCopy: vi.fn(),
  takeItem: vi.fn(),
  undoAssignment: vi.fn(),
  undoDocument: vi.fn(),
  updateDocument: vi.fn(),
  waitForParent: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The canvas needs a browser: a stub that shows the rotation and the angle and
// can turn and straighten, and a button per rectangle on the photo that selects
// it (Delete removes it).
// photo.drawn: what the viewer reports once it has fetched the original (onReady)
const photo = vi.hoisted(() => ({
  drawn: true,
  /** "h" on a rectangle begins a drag; this is its next move, whatever is shown by then. */
  drag: () => {},
  /** The same drag was the first finger of a pinch. */
  undo: () => {},
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/PhotoViewer",
  async () => {
    const { useEffect, useEffectEvent } = await import("react");
    return {
      PhotoViewer: ({
        rotation,
        onRotate,
        straighten,
        onStraighten,
        straightenLocked,
        onFindPaper,
        mask,
        mark,
        onReady,
        note,
      }: {
        rotation: number;
        onRotate: (q: number) => void;
        straighten: number;
        onStraighten: (d: number) => void;
        straightenLocked: boolean;
        onFindPaper?: () => void;
        mask?: MaskLayer;
        mark?: { field: string; corners?: unknown } | null;
        onReady?: (photo: { width: number; height: number } | null) => void;
        note?: React.ReactNode;
      }) => {
        // once per answer, as the viewer does: the size of the photo it drew
        const ready = useEffectEvent(() =>
          onReady?.(photo.drawn ? { width: 3000, height: 4000 } : null),
        );
        useEffect(() => ready(), []);
        return (
          <div>
            {note}
            <span data-testid="rotation">{rotation}</span>
            <span data-testid="mark">{mark?.corners ? mark.field : ""}</span>
            <span data-testid="straighten">{straighten}</span>
            <button onClick={() => onRotate(1)}>Vrid</button>
            <button disabled={straightenLocked} onClick={() => onStraighten(4)}>
              Räta
            </button>
            <button disabled={straightenLocked} onClick={() => onStraighten(0)}>
              Nollställ
            </button>
            <input
              aria-label="Vinkel"
              type="number"
              disabled={straightenLocked}
              onChange={(e) => onStraighten(Number(e.target.value))}
            />
            {onFindPaper && (
              <button onClick={onFindPaper}>Hitta pappret</button>
            )}
            {mask?.rects.map((_, i) => (
              <button
                key={i}
                aria-pressed={mask.selected === i}
                onClick={() => mask.onSelect(i)}
                onKeyDown={(e) => {
                  if (e.key === "h") {
                    photo.drag = () => mask.onChange(i, MOVED);
                    photo.undo = mask.onUndo;
                  } else if (e.key === "Delete") mask.onRemove(i);
                  else if (e.key === "m") mask.onChange(i, MOVED);
                }}
              >
                {i === mask.frameAt ? "Ramen" : `Ruta ${i}`}
              </button>
            ))}
          </div>
        );
      },
    };
  },
);
// "m" on a rectangle moves it here: the handler's own frame.
const MOVED = { x: 0.2, y: 0.1, w: 0.6, h: 0.5 };
/** As it is sent of the mocked photo, turned `angle` degrees in all. */
const boxes = (rects: Rect[], angle = 0) =>
  toMaskRects(rects, turnedSize(3000, 4000, angle));
const framed = (rect: Rect, angle = 0) =>
  toMaskFrame(rect, turnedSize(3000, 4000, angle));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/AskBreeder", () => ({
  AskBreeder: ({
    documentId,
    crop,
    turn,
    onFrame,
    breederHerd,
    paperLetter,
  }: {
    breederHerd: string | null;
    paperLetter?: string;
    documentId: number | null;
    crop: unknown;
    turn: { rotation: number; straighten: number } | null;
    onFrame: (on: boolean) => void;
  }) => (
    <div
      data-testid="ask"
      data-herd={breederHerd}
      data-letter={paperLetter ?? "uppfödaren"}
    >
      {turn && (
        <span data-testid="turn">{`${turn.rotation}:${turn.straighten}`}</span>
      )}
      {documentId !== null && (
        <button onClick={() => onFrame(true)}>Bifoga utsnitt</button>
      )}
      {crop ? <span>Utsnittet är ritat</span> : null}
    </div>
  ),
}));
const oneMoreRabbit = vi.hoisted(() => vi.fn((_props: object) => null));
const salePanel = vi.hoisted(() => vi.fn((_props: object) => null));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/SalePanel", () => ({
  SalePanel: salePanel,
  OneMoreRabbit: oneMoreRabbit,
}));
const certificateForm = vi.hoisted(() => vi.fn((_props: object) => null));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/CertificateForm",
  () => ({
    CertificateForm: certificateForm,
  }),
);

vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getReceiptRegistration: vi.fn(async () => ({ needs_reason: false })),
  getCorrectionLitters: vi.fn(async () => [
    { id: 4, birth_date: "2026-03-01" },
  ]),
}));

import { WorkView } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/WorkView";
import { getReceiptRegistration } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import type { MaskLayer } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/PhotoViewer";
import {
  placedAt,
  straightenBox,
  straightenFrame,
  toMaskFrame,
  toMaskRects,
  turnedSize,
  UPPER_TWO_THIRDS,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/image";
import { QueueUndoProvider } from "@/app/(app)/stamboken/(dashboard)/inkorg/QueueUndo";
import { ModeProvider } from "@/lib/mode-context";
import type {
  InboxDetail,
  InboxDocument,
  QueueUser,
  Rect,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const helper: QueueUser = { id: 3, is_admin: false, is_manager: null };
const boss: QueueUser = { id: 2, is_admin: false, is_manager: [1] };
const me = { id: 3, name: "Konto 3" };
const other = { id: 9, name: "Konto 9" };

const doc = (changes: Partial<InboxDocument> = {}): InboxDocument => ({
  id: 31,
  status: "sparad",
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
  interpretation_status: "av",
  proposal: null,
  individual: "G9001-2512",
  has_copy: false,
  ...changes,
});

const item = (changes: Partial<InboxDetail> = {}): InboxDetail => ({
  id: 12,
  kind: "upload",
  state: "tagen",
  genebank_id: 1,
  herd: "G9001",
  received_at: "2026-11-14T08:00:00+00:00",
  state_changed_at: "2026-11-14T08:00:00+00:00",
  closed_at: null,
  sender: null,
  assigned_to: me,
  assigned_at: null,
  duplicate_of: null,
  stalled: false,
  missing_proof: false,
  ref_type: null,
  ref_id: null,
  has_message: false,
  maybe_blurry: false,
  sender_authenticated: null,
  sender_address: null,
  message: null,
  mentioned_individuals: [],
  documents: [doc()],
  documents_done: 0,
  events: [],
  ...changes,
});

const view = (
  i: InboxDetail,
  user: QueueUser = helper,
  noRole = false,
  reportYears: number[] = [],
) => (
  <ModeProvider mode="prod">
    <QueueUndoProvider>
      <WorkView
        item={i}
        user={user}
        noRole={noRole}
        colors={[]}
        herds={[]}
        people={[]}
        reportYears={reportYears}
      />
    </QueueUndoProvider>
  </ModeProvider>
);

const ok = (d: InboxDocument) => ({
  ok: true,
  data: { item: item(), document: d },
});

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  actions.updateDocument.mockResolvedValue(ok(doc()));
  actions.confirmMask.mockResolvedValue(ok(doc({ status: "klar" })));
});
afterEach(cleanup);

describe("WorkView: who has the case, in a Tyck till picture", () => {
  it.each([
    ["hidden", "the sender", other, "dolj"],
    ["shown", "another", null, undefined],
  ])("is %s when the handler is %s", (_, __, sender, mark) => {
    render(
      view(
        item({
          assigned_to: other,
          sender,
          documents: [doc({ status: "ny", individual: null })],
        }),
      ),
    );
    const { lockNote } = certificateForm.mock.lastCall![0] as {
      lockNote: React.ReactNode;
    };
    render(<div data-testid="lock">{lockNote}</div>);
    expect(
      within(screen.getByTestId("lock")).getByText(/^Konto 9 har ärendet/)
        .dataset.tyckTill,
    ).toBe(mark);
  });
});

describe("WorkView: the frame round the row's field (#834)", () => {
  const corners = [
    [0.1, 0.1],
    [0.5, 0.1],
    [0.5, 0.2],
    [0.1, 0.2],
  ] as [number, number][];
  const framed = (changes: Partial<InboxDocument> = {}) =>
    item({
      documents: [
        doc({
          status: "ny",
          individual: null,
          field_frames: { name: corners, color: corners },
          ...changes,
        }),
      ],
    });
  const mark = () => screen.getByTestId("mark").textContent;
  const work = (row: string | null) =>
    act(() =>
      (
        certificateForm.mock.lastCall![0] as {
          onRow(row: string | null): void;
        }
      ).onRow(row),
    );

  it("is where the row is on the paper, and nowhere for a row the paper lacks", () => {
    render(view(framed()));
    expect(mark()).toBe("");
    work("name");
    expect(mark()).toBe("name");
    work("color_note"); // the same box as the colour
    expect(mark()).toBe("color_note");
    work("claw_color");
    expect(mark()).toBe("");
  });

  it.each([
    ["turned", "Vrid", { rotation: 90 }],
    ["straightened", "Räta", { straighten: 4 }],
  ])("waits for the boxes of the photo as it is %s", (_, button, now) => {
    const { rerender } = render(view(framed()));
    work("name");
    fireEvent.click(screen.getByText(button));
    expect(mark()).toBe("");
    rerender(view(framed(now)));
    expect(mark()).toBe("name");
  });
});

describe("WorkView: folded while a certificate is worked on (#787)", () => {
  const written = {
    message: "Här är intyget.",
    note_choices: [{ type: null, label: "Ingen särskild person" }] as never,
    events: [
      { id: 1, kind: "inkommen", at: "2026-11-24T10:00:00Z", user: null },
    ] as never,
  };
  const fold = (name: string) => screen.queryByRole("button", { name });

  it("shows the latest message on one line, and all of them on a click", () => {
    render(view(item({ ...written, documents: [doc({ status: "ny" })] })));
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText(/Här är intyget\./)).toBeInTheDocument();
    fireEvent.click(fold("Visa meddelandena")!);
    expect(screen.getByRole("article")).toHaveTextContent("Här är intyget.");
    fireEvent.click(fold("Dölj meddelandena")!);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("folds and shows the case's details", () => {
    render(view(item({ documents: [doc({ status: "ny" })] })));
    const facts = screen.getByRole("complementary", { name: "Ärendet" });
    expect(facts).toHaveAttribute("data-folded", "true");
    fireEvent.click(fold("Visa uppgifter och åtgärder")!);
    expect(facts).toHaveAttribute("data-folded", "false");
  });

  // the same view, given newer data: a colleague's change, or the reader's own
  it("opens the details when the herd is to be chosen after all", () => {
    const mine = { documents: [doc({ status: "ny" })] };
    const { rerender } = render(view(item(mine)));
    const facts = screen.getByRole("complementary", { name: "Ärendet" });
    expect(facts).toHaveAttribute("data-folded", "true");
    const herd_choices = ["G9001", "G9002"].map((herd) => ({
      herd,
      genebank_id: 1,
      suggested: false,
    }));
    rerender(view(item({ ...mine, herd: null, herd_choices })));
    expect(facts).toHaveAttribute("data-folded", "false");
    expect(fold("Dölj uppgifter och åtgärder")).toBeNull();
  });

  it("opens the messages when an answer is moved in, also after they were folded", () => {
    const mine = { ...written, documents: [doc({ status: "ny" })] };
    const { rerender } = render(view(item(mine)));
    fireEvent.click(fold("Visa meddelandena")!);
    fireEvent.click(fold("Dölj meddelandena")!);
    const moved = {
      id: 2,
      kind: "svar",
      at: "2026-11-25T10:00:00Z",
      user: null,
      detail: { moved_from: 7, text: "Här är baksidan." },
    };
    const events = [...(written.events as object[]), moved] as never;
    rerender(view(item({ ...mine, events })));
    expect(screen.getByText(/Flyttat från/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ångra flytten" }),
    ).toBeInTheDocument();
    fireEvent.click(fold("Dölj meddelandena")!);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("has the messages open when a new paper was asked for (#832)", () => {
    const old = doc({ status: "ny", new_paper_asked: 5 });
    render(view(item({ ...written, documents: [old] })));
    expect(screen.getByRole("article")).toBeInTheDocument();
  });

  it("says on the folded lines what went wrong with the mails", () => {
    const failed = {
      sender_authenticated: false,
      missing_proof: true,
      events: [
        {
          ...(written.events as object[])[0],
          detail: { not_saved: ["baksida.heic"], maybe_item: 7 },
        },
        {
          id: 2,
          kind: "fraga",
          at: "2026-11-25T10:00:00Z",
          user: me,
          detail: { text: "Vilken färg?", to: "avsandaren" },
          mail: { name: "Greta", herd: null, status: "bounced" },
        },
      ] as never,
    };
    render(
      view(item({ ...written, ...failed, documents: [doc({ status: "ny" })] })),
    );
    expect(screen.getByText("Inte skickat")).toBeInTheDocument();
    const warnings = document.querySelectorAll(
      ".foldWarning, [class*=foldWarning]",
    );
    const said = [...warnings].map((w) => w.textContent).join(" ");
    expect(said).toContain("Avsändaren är inte bekräftad");
    expect(said).toContain("Bevis saknas");
    expect(said).toContain("baksida.heic");
    expect(said).toContain("Ärende 7");
  });

  it.each([
    ["another's case", { assigned_to: other }, "ny"],
    ["nobody's case", { assigned_to: null, state: "ny" }, "ny"],
    ["a certificate that is done", {}, "klar"],
    [
      "a message that may answer another case",
      { answer_to: { id: 7, state: "tagen" } },
      "ny",
    ],
  ])("folds nothing in %s", (_, changes, status) => {
    render(
      view(
        item({
          ...written,
          ...(changes as Partial<InboxDetail>),
          documents: [doc({ status: status as InboxDocument["status"] })],
        }),
      ),
    );
    expect(screen.getByRole("article")).toHaveTextContent("Här är intyget.");
    expect(fold("Visa meddelandena")).toBeNull();
    expect(fold("Visa uppgifter och åtgärder")).toBeNull();
  });
});

describe("WorkView: mail", () => {
  it("can undo a takeover started in the registration view", async () => {
    actions.takeItem.mockResolvedValue({
      ok: true,
      data: { undo: "takeover" },
    });
    actions.undoAssignment.mockResolvedValue({
      ok: true,
      data: { restored: [12] },
    });
    const assigned_at = "2026-11-14T08:00:00.123456+00:00";
    render(
      <main>
        <h1>Ärende 12</h1>
        {view(item({ assigned_to: other, assigned_at, documents: [] }))}
      </main>,
    );
    const heading = screen.getByRole("heading", { name: "Ärende 12" });
    expect(heading).toHaveFocus();
    screen.getByRole("button", { name: "Ta över" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Ta över" }));
    expect(
      await screen.findByText("Du har tagit över ärende 12."),
    ).toBeVisible();
    await waitFor(() => expect(heading).toHaveFocus());
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    expect(actions.takeItem).toHaveBeenCalledWith(
      12,
      "prod",
      {
        assigned_to: other.id,
        assigned_at,
        state: item({}).state,
        state_changed_at: item({}).state_changed_at,
      },
      true,
    );
    expect(actions.undoAssignment).toHaveBeenCalledWith("takeover", "prod");
    await screen.findByText("Ändringen har ångrats.");
  });
  it.each([false, true])("shows the message with documents=%s", (hasDoc) => {
    render(
      view(
        item({
          kind: hasDoc ? "mail" : "meddelande",
          state: "ny",
          assigned_to: null,
          sender_address: "inkorg@example.org",
          message: "Här är intyget.",
          events: [
            {
              id: 1,
              kind: "inkommen",
              at: "2026-11-24T10:00:00Z",
              user: null,
              detail: {
                subject: "Intyg",
                not_saved: ["bilaga_till_intyget_20260101.png"],
              },
            },
            {
              id: 2,
              kind: "svar",
              at: "2026-11-24T11:00:00Z",
              user: null,
              detail: { text: "Här är kompletteringen." },
            },
          ],
          documents: hasDoc ? [doc()] : [],
        }),
        boss,
      ),
    );
    const mail = screen.getByRole("region", { name: "Meddelanden" });
    expect(within(mail).getByText(/Intyg$/)).toBeVisible();
    expect(within(mail).getByText("Här är intyget.")).toBeVisible();
    expect(within(mail).getByText("Här är kompletteringen.")).toBeVisible();
    const facts = within(
      screen.getByRole("complementary", { name: "Ärendet" }),
    );
    expect(facts.getByText("inkorg@example.org")).toBeVisible();
    expect(facts.getByText("bilaga_till_intyget_20260101.png")).toBeVisible();
    expect(facts.getByText(/· Svar inkommet$/)).toBeInTheDocument();
    expect(facts.queryByText(/Här är kompletteringen/)).toBeNull();
    for (const name of ["Jag tar den", "Tilldela"]) {
      const button = facts.getByRole("button", { name });
      expect(button).toHaveClass("sb-btn");
      expect(button).not.toHaveClass("sb-btn-sm");
    }
    for (const name of ["Fotot", "Registrering"])
      expect(!!screen.queryByRole("region", { name })).toBe(hasDoc);
    expect(!!facts.queryByRole("heading", { name: "Dokument" })).toBe(hasDoc);
  });
});

describe("WorkView: the item's rabbits and a missing sale (#602)", () => {
  it("links every document's rabbit, also on a closed item", () => {
    render(
      view(
        item({
          state: "klar",
          closed_at: "2026-11-15T08:00:00+00:00",
          documents: [
            doc({ id: 31, status: "klar", individual: "G9001-2512" }),
            doc({ id: 32, status: "klar", individual: "G9002-2501" }),
            doc({ id: 33, status: "avfardad", individual: null }),
          ],
        }),
      ),
    );
    const rabbits = screen.getByText("Kaniner").nextElementSibling!;
    expect(
      within(rabbits as HTMLElement)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual([
      "/stamboken/individ/G9001-2512",
      "/stamboken/individ/G9002-2501",
    ]);
  });

  it("says what the item waits for, under Läge, and offers Klar only without the sale, after a question", async () => {
    render(
      view(
        item({
          documents: [
            doc({ id: 31, status: "klar", individual: "G9002-2501" }),
            doc({ id: 32, status: "klar", individual: "G9001-2512" }),
          ],
          documents_done: 2,
          sale_missing: {
            document: 31,
            number: "G9002-2501",
            herd: "G9002",
            rabbits: [{ document: 31, number: "G9002-2501", herd: "G9002" }],
          },
        }),
      ),
    );
    expect(
      screen.getByText(
        /G9002-2501 står i G9002\. Registrera försäljningen till G9001 innan ärendet blir/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stäng ärendet" })).toBeNull();
    actions.changeState.mockResolvedValue({ ok: true, data: item() });
    fireEvent.click(
      screen.getByRole("button", { name: "Stäng utan försäljning" }),
    );
    expect(actions.changeState).not.toHaveBeenCalled(); // asked first
    expect(
      screen.getByText(
        "G9002-2501 står kvar i G9002. Ärendet blir klart utan att försäljningen till G9001 registreras.",
      ),
    ).toBeInTheDocument();
    const confirm = screen.getAllByRole("button", {
      name: "Stäng utan försäljning",
    });
    fireEvent.click(confirm[confirm.length - 1]);
    await waitFor(() =>
      expect(actions.changeState).toHaveBeenCalledWith(12, "klar", "prod", {
        without_sale: ["G9002-2501"],
      }),
    );
  });

  it("Stäng utan försäljning names every bought rabbit and sends them all", async () => {
    // Codex and Opus 2026-12-18: the second rabbit went unnamed
    render(
      view(
        item({
          documents: [
            doc({ id: 31, status: "klar", individual: "G9002-2501" }),
            doc({ id: 32, status: "klar", individual: "G9003-2502" }),
          ],
          documents_done: 2,
          sale_missing: {
            document: 31,
            number: "G9002-2501",
            herd: "G9002",
            rabbits: [
              { document: 31, number: "G9002-2501", herd: "G9002" },
              { document: 32, number: "G9003-2502", herd: "G9003" },
            ],
          },
        }),
      ),
    );
    actions.changeState.mockResolvedValue({ ok: true, data: item() });
    fireEvent.click(
      screen.getByRole("button", { name: "Stäng utan försäljning" }),
    );
    expect(
      screen.getByText(
        "G9002-2501 i G9002 och G9003-2502 i G9003 står kvar där. Ärendet blir klart utan att försäljningarna till G9001 registreras.",
      ),
    ).toBeInTheDocument();
    const confirm = screen.getAllByRole("button", {
      name: "Stäng utan försäljning",
    });
    fireEvent.click(confirm[confirm.length - 1]);
    await waitFor(() =>
      expect(actions.changeState).toHaveBeenCalledWith(12, "klar", "prod", {
        without_sale: ["G9002-2501", "G9003-2502"],
      }),
    );
  });

  it("lists the rabbit of a document that carries only its sale", () => {
    // Opus 2026-12-18: a digital certificate's approved sale saves no rabbit on the document
    render(
      view(
        item({
          documents: [
            doc({
              id: 31,
              status: "avfardad",
              individual: null,
              sold_individual: "G9002-2501",
            }),
          ],
        }),
      ),
    );
    expect(screen.getByRole("link", { name: "G9002-2501" })).toHaveAttribute(
      "href",
      "/stamboken/individ/G9002-2501",
    );
  });

  it("says that the registration is undone, when and by whom, and offers the form again (#803)", () => {
    render(
      view(
        item({
          documents: [
            doc({
              status: "ny",
              individual: null,
              has_original: true,
              registration_undone: {
                id: 7,
                at: "2026-11-15T08:00:00+00:00",
                by: other,
              },
            }),
          ],
          events: [
            {
              id: 1,
              at: "2026-11-15T08:00:00+00:00",
              kind: "kanin_rattad",
              user: other,
              detail: { individual: 5 },
            },
            {
              id: 2,
              at: "2026-11-15T08:00:00+00:00",
              kind: "registrering_angrad",
              user: other,
              detail: { individual: 5, documents: [31] },
            },
          ],
        }),
      ),
    );
    expect(
      screen.getByText(/^Registreringen ångrades .* av Konto 9\./),
    ).toHaveTextContent("Spara kaninen igen från originalet.");
    expect(screen.getByText(/Registreringen rättad/)).toBeInTheDocument();
    expect(screen.getByText(/Registreringen ångrad ·/)).toBeInTheDocument();
    expect(screen.queryByText(/registrering_angrad|kanin_rattad/)).toBeNull();
  });

  it("claims nothing is saved on an undone registration whose original is erased (#803)", () => {
    render(
      view(
        item({
          state: "klar",
          closed_at: "2026-11-15T08:00:00+00:00",
          documents: [
            doc({
              status: "klar",
              individual: null,
              has_copy: true,
              has_original: false,
              registration_undone: {
                id: 7,
                at: "2026-11-15T08:00:00+00:00",
                by: other,
              },
            }),
          ],
        }),
      ),
    );
    expect(
      screen.getByText(/^Registreringen ångrades .* av Konto 9\./),
    ).toHaveTextContent("Originalet är gallrat");
    expect(
      screen.getByRole("heading", { name: "Registreringen ångrad" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Kaninen är sparad")).toBeNull();
    expect(screen.queryByText(/pappersintyget ligger på kaninen/)).toBeNull();
  });

  it("lets an uncopied document whose original is erased be dismissed after the undo (#803)", () => {
    render(
      view(
        item({
          documents: [
            doc({
              status: "sparad",
              individual: null,
              has_original: false,
              registration_undone: {
                id: 7,
                at: "2026-11-15T08:00:00+00:00",
                by: other,
              },
            }),
          ],
        }),
      ),
    );
    expect(
      screen.getByText(/^Registreringen ångrades .* av Konto 9\./),
    ).toHaveTextContent("Originalet är gallrat");
    expect(screen.getByRole("button", { name: "Avfärda" })).toBeEnabled();
    expect(screen.getByText(/Kvar: avfärda dokumentet/)).toBeInTheDocument();
  });

  it("closed without the sale on purpose: the history says so, and no line asks for it", () => {
    render(
      view(
        item({
          state: "klar",
          closed_at: "2026-11-15T08:00:00+00:00",
          documents: [
            doc({ id: 31, status: "klar", individual: "G9002-2501" }),
          ],
          sale_missing: {
            document: 31,
            number: "G9002-2501",
            herd: "G9002",
            rabbits: [{ document: 31, number: "G9002-2501", herd: "G9002" }],
          },
          events: [
            {
              id: 1,
              at: "2026-11-15T08:00:00+00:00",
              kind: "lage",
              user: me,
              detail: {
                from: "tagen",
                to: "klar",
                without_sale: ["G9002-2501"],
              },
            },
          ],
        }),
        boss,
      ),
    );
    expect(screen.queryByText(/står i G9002/)).toBeNull();
    expect(
      screen.getByText(
        /Nytt läge: Pågår → Klart, utan försäljning av G9002-2501/,
      ),
    ).toBeInTheDocument();
  });

  it("a rabbit the decision did not name still asks for its sale on the closed item", () => {
    // Codex 2026-12-18: closed without G9002-2501's sale, G9003-2502's voided since
    render(
      view(
        item({
          state: "klar",
          closed_at: "2026-11-15T08:00:00+00:00",
          documents: [
            doc({ id: 31, status: "klar", individual: "G9002-2501" }),
            doc({ id: 32, status: "klar", individual: "G9003-2502" }),
          ],
          sale_missing: {
            document: 31,
            number: "G9002-2501",
            herd: "G9002",
            rabbits: [
              { document: 31, number: "G9002-2501", herd: "G9002" },
              { document: 32, number: "G9003-2502", herd: "G9003" },
            ],
          },
          events: [
            {
              id: 1,
              at: "2026-11-15T08:00:00+00:00",
              kind: "lage",
              user: me,
              detail: {
                from: "tagen",
                to: "klar",
                without_sale: ["G9002-2501"],
              },
            },
          ],
        }),
        boss,
      ),
    );
    expect(screen.queryByText(/G9002-2501 står i G9002/)).toBeNull();
    expect(
      screen.getByText(
        /G9003-2502 står i G9003\. Försäljningen till G9001 är inte registrerad/,
      ),
    ).toBeInTheDocument();
  });

  it("on an item closed without the sale, says to open it again; not on Skräp", () => {
    const closed = (state: "klar" | "skrap") =>
      item({
        state,
        closed_at: "2026-11-15T08:00:00+00:00",
        documents: [doc({ id: 31, status: "klar", individual: "G9002-2501" })],
        sale_missing: {
          document: 31,
          number: "G9002-2501",
          herd: "G9002",
          rabbits: [{ document: 31, number: "G9002-2501", herd: "G9002" }],
        },
      });
    render(view(closed("klar"), boss));
    expect(
      screen.getByText(
        /Försäljningen till G9001 är inte registrerad\. Öppna ärendet igen och registrera den\./,
      ),
    ).toBeInTheDocument();
    cleanup();
    render(view(closed("skrap"), boss));
    expect(screen.queryByText(/står i G9002/)).toBeNull();
  });
});

describe("WorkView: masking", () => {
  it("copies a new certificate whole, and masks one whose format is old or not set (Jonas 2026-12-08)", async () => {
    const { unmount } = render(
      view(
        item({
          documents: [
            doc({
              cert_format: "intyg_b",
              seen_correction: 21,
              individual_id: 52,
            }),
          ],
        }),
      ),
    );
    expect(screen.getByText("Kopian på kaninen")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lägg till ram" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ta bort ramen" })).toBeNull();
    const confirm = screen.getByRole("button", {
      name: "Bekräfta kopian och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    // No tick on the handler's behalf: the API copies it whole only if the stored format is new
    expect(actions.confirmMask).toHaveBeenLastCalledWith(
      12,
      31,
      0,
      0,
      [],
      null,
      "prod",
      false,
      false,
      {
        stored: "intyg_b",
        chosen: undefined,
        seenCorrection: 21,
        seenIndividualId: 52,
      },
    );
    unmount();
    for (const cert_format of ["handskrivet", "datorskrivet", null]) {
      const { unmount } = render(
        view(item({ documents: [doc({ cert_format })] })),
      );
      expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
      ).toBeInTheDocument();
      unmount();
    }
  });

  it("makes no copy of a digital certificate's photo: it is dismissed with its format (Jonas 2026-12-08)", async () => {
    for (const cert_format of ["digitalt_v2", "v1_pdf"]) {
      const { unmount } = render(
        view(item({ documents: [doc({ cert_format })] })),
      );
      expect(
        screen.getByText("Foto av ett digitalt intyg"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/blir ingen kopia på kaninen/),
      ).toBeInTheDocument();
      for (const name of [
        "Bekräfta maskningen och nästa",
        "Bekräfta kopian och nästa",
        "Lägg till ruta",
        "Ta bort ramen",
      ])
        expect(screen.queryByRole("button", { name })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Avfärda" }));
      await waitFor(() =>
        expect(actions.updateDocument).toHaveBeenLastCalledWith(
          12,
          31,
          { cert_format, dismissed: true, seen_cert_format: cert_format },
          "prod",
        ),
      );
      unmount();
    }
    // Chosen in the card: the card follows it, and the format goes with the dismissal
    render(view(item({ documents: [doc({ cert_format: "handskrivet" })] })));
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "digitalt_v2" },
    });
    expect(screen.getByText("Foto av ett digitalt intyg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Avfärda" }));
    await waitFor(() =>
      expect(actions.updateDocument).toHaveBeenLastCalledWith(
        12,
        31,
        {
          cert_format: "digitalt_v2",
          dismissed: true,
          seen_cert_format: "handskrivet",
        },
        "prod",
      ),
    );
    expect(actions.confirmMask).not.toHaveBeenCalled();
  });

  it("dismisses a new photo with the format it saw, so that a tab that saw another changes nothing (Codex r6)", async () => {
    const fresh = doc({
      status: "ny",
      individual: null,
      cert_format: "digitalt_v2",
    });
    render(view(item({ documents: [fresh] })));
    fireEvent.click(screen.getByRole("button", { name: "Avfärda" }));
    await waitFor(() =>
      expect(actions.updateDocument).toHaveBeenCalledWith(
        12,
        31,
        { dismissed: true, seen_cert_format: "digitalt_v2" },
        "prod",
      ),
    );
  });

  it.each([
    [null, /Ingen kopia visas nu på kaninens sida\./, null],
    [
      { item_id: 7, document_id: 70 },
      /visar nu en äldre kopia\./,
      "Öppna ärende 7",
    ],
  ])(
    "says what the rabbit's page shows after a copy is taken off: %o (drift#250)",
    async (now_shown, said, link) => {
      const answer = ok(doc({ status: "avfardad" }));
      actions.removeCopy.mockResolvedValue({
        ...answer,
        data: { ...answer.data, now_shown },
      });
      const done = doc({ status: "klar", has_copy: true, mask_rects: [] });
      render(
        view(
          item({ state: "klar", assigned_to: other, documents: [done] }),
          boss,
        ),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Gör om maskningen" }),
      );
      fireEvent.change(screen.getByLabelText("Format"), {
        target: { value: "v1_pdf" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Ta bort kopian" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Ja, ta bort kopian" }),
      );
      expect(await screen.findByText(said)).toBeInTheDocument();
      if (link)
        expect(screen.getByRole("link", { name: link })).toHaveAttribute(
          "href",
          "/stamboken/inkorg/7",
        );
    },
  );

  it("lets a manager take a copy made before off, asked on the page, and tells a helper whom to ask", async () => {
    actions.removeCopy.mockResolvedValue(ok(doc({ status: "avfardad" })));
    const done = doc({ status: "klar", has_copy: true, mask_rects: [] });
    const { unmount } = render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        boss,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "v1_pdf" },
    });
    expect(
      screen.getByText(/Ta bort kopian som redan ligger på kaninen/),
    ).toBeInTheDocument();
    for (const name of ["Avfärda", "Bekräfta maskningen och nästa"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kopian" }));
    expect(actions.removeCopy).not.toHaveBeenCalled(); // asked first, not with a browser dialog
    expect(
      screen.getByText(/Kopian tas bort från kaninsidan/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Behåll kopian" }));
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kopian" }));
    fireEvent.click(screen.getByRole("button", { name: "Ja, ta bort kopian" }));
    await waitFor(() =>
      expect(actions.removeCopy).toHaveBeenCalledWith(
        12,
        31,
        "v1_pdf",
        "prod",
        null,
      ),
    );
    expect(actions.removeCopy).toHaveBeenCalledTimes(1);
    unmount();
    // the handler, a helper, may redo the copy but not take it off
    render(view(item({ documents: [{ ...done, status: "sparad" }] })));
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "digitalt_v2" },
    });
    expect(
      screen.getByText(/Be genbanksansvarig ta bort kopian/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ta bort kopian" })).toBeNull();
  });

  it("keeps the black boxes stored on a new certificate's copy, and draws no frame", async () => {
    const box = { x: 0.1, y: 0.8, w: 0.3, h: 0.1 };
    render(
      view(
        item({
          documents: [
            doc({
              cert_format: "intyg_b",
              mask_rects: [box],
              copy_frame: null,
            }),
          ],
        }),
      ),
    );
    expect(screen.queryByRole("button", { name: "Lägg till ram" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Lägg till ruta" }),
    ).toBeInTheDocument();
    const confirm = screen.getByRole("button", {
      name: "Bekräfta kopian och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenLastCalledWith(
      12,
      31,
      0,
      0,
      boxes([box]),
      null,
      "prod",
      false,
      false,
      { stored: "intyg_b", chosen: undefined },
    );
  });

  it("masks a certificate the card says is old, and sends that format with the copy", async () => {
    render(
      view(
        item({
          documents: [
            doc({ cert_format: "intyg_b", frame_suggestion: UPPER_TWO_THIRDS }),
          ],
        }),
      ),
    );
    expect(screen.getByText("Kopian på kaninen")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "handskrivet" },
    });
    expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ta bort ramen" }),
    ).toBeInTheDocument();
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenLastCalledWith(
      12,
      31,
      0,
      0,
      [],
      framed(UPPER_TWO_THIRDS),
      "prod",
      false,
      false,
      { stored: "intyg_b", chosen: "handskrivet" },
    );
  });

  it("lets a manager redoing a closed item's copy name its format in the card, from the usual frame", async () => {
    // A whole copy is stored with no boxes and no frame
    const done = doc({
      status: "klar",
      has_copy: true,
      cert_format: "intyg_b",
      mask_rects: [],
    });
    render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        boss,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    expect(screen.getByText("Kopian på kaninen")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "" },
    });
    expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ta bort ramen" }),
    ).toBeInTheDocument();
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenLastCalledWith(
      12,
      31,
      0,
      0,
      [],
      framed(UPPER_TWO_THIRDS),
      "prod",
      false,
      false,
      { stored: "intyg_b", chosen: null },
    );
  });

  it("starts each redo without the tick a cancelled one left", () => {
    const done = doc({ status: "klar", has_copy: true, mask_rects: [] });
    render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        boss,
      ),
    );
    const tick = () =>
      screen.getByLabelText("Fotot visar inga säljar- eller köparuppgifter");
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    fireEvent.click(tick());
    expect(tick()).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    expect(tick()).not.toBeChecked();
  });

  it("drops the card's format when another is stored meanwhile", () => {
    const fresh = doc({ cert_format: "handskrivet" });
    const { rerender } = render(view(item({ documents: [fresh] })));
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "intyg_b" },
    });
    expect(screen.getByText("Kopian på kaninen")).toBeInTheDocument();
    rerender(
      view(item({ documents: [{ ...fresh, cert_format: "datorskrivet" }] })),
    );
    expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
    expect(screen.getByLabelText("Format")).toHaveValue("datorskrivet");
  });

  it("sends the rotation of the turned view with its frame and rectangles in one call", async () => {
    const handwritten = doc({
      cert_format: "handskrivet",
      frame_suggestion: UPPER_TWO_THIRDS,
    });
    render(view(item({ documents: [handwritten] })));
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ruta" }));
    fireEvent.click(screen.getByRole("button", { name: "Vrid" }));
    expect(screen.getByTestId("rotation")).toHaveTextContent("90");
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    // The turn is saved first; the button waits for it.
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    // Turned a quarter clockwise with the view: the frame round the top two
    // thirds now holds the right two thirds, and the box turns with it.
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      90,
      0,
      boxes([{ x: 0.45, y: 0.35, w: 0.1, h: 0.3 }], 90),
      framed({ x: 0.3333, y: 0, w: 0.6667, h: 1 }, 90),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  it("lays the frame first on the photo, never as the selected box, and hides 'nothing to hide' while it is there", () => {
    const handwritten = doc({
      cert_format: "handskrivet",
      frame_suggestion: UPPER_TWO_THIRDS,
    });
    render(view(item({ documents: [handwritten] })));
    const nothing = () =>
      screen.queryByLabelText("Fotot visar inga säljar- eller köparuppgifter");
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    const removeBox = screen.getByRole("button", { name: "Ta bort vald ruta" });
    expect(nothing()).toBeNull();
    expect(confirm).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ruta" }));
    expect(screen.getByRole("button", { name: "Ruta 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ramen" }));
    expect(removeBox).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Ruta 1" }));
    fireEvent.click(removeBox);
    expect(screen.queryByRole("button", { name: "Ruta 1" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "Ramen" }), {
      key: "Delete",
    });
    expect(screen.queryByRole("button", { name: "Ramen" })).toBeNull();
    expect(nothing()).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ram" }));
    expect(nothing()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort ramen" }));
    expect(nothing()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ram" }));
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      0,
      0,
      [],
      framed(UPPER_TWO_THIRDS),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  it("starts from the stored rotation again when the handler changes", () => {
    const { rerender } = render(view(item({ assigned_to: other })));
    // Not the handler: the turn is for reading only and is never saved.
    fireEvent.click(screen.getByRole("button", { name: "Vrid" }));
    expect(screen.getByTestId("rotation")).toHaveTextContent("90");
    expect(actions.updateDocument).not.toHaveBeenCalled();
    rerender(view(item({ assigned_to: me })));
    expect(screen.getByTestId("rotation")).toHaveTextContent("0");
  });

  it("offers 'nothing to hide' only through the checkbox", () => {
    actions.confirmMask.mockClear();
    render(view(item({ documents: [doc({ mask_rects: [] })] })));
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText("Fotot visar inga säljar- eller köparuppgifter"),
    );
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      0,
      0,
      [],
      null,
      "prod",
      true,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  it("lets a manager redo the masking of a finished document, from its stored rotation and frame", () => {
    const done = doc({
      status: "klar",
      has_copy: true,
      rotation: 90,
      mask_rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
      copy_frame: { x: 0, y: 0, w: 1, h: 0.5 },
    });
    render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        boss,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    expect(screen.getByTestId("rotation")).toHaveTextContent("90");
    fireEvent.click(
      screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
    );
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      90,
      0,
      boxes([{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }], 90),
      framed({ x: 0, y: 0, w: 1, h: 0.5 }, 90),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  it("requires another comparison if the document refreshes after a correction", () => {
    const saved = doc({ status: "sparad", seen_correction: 21 });
    const { rerender } = render(view(item({ documents: [saved] })));
    const box = screen.getByLabelText(
      "Jag har jämfört intyget med registret och de stämmer",
    );
    fireEvent.click(box);
    expect(box).toBeChecked();
    rerender(view(item({ documents: [{ ...saved, seen_correction: 22 }] })));
    expect(box).not.toBeChecked();
  });

  it("cannot say that a certificate marked as wrong agrees with Stamboken (#775)", () => {
    const saved = doc({ status: "sparad" });
    const { rerender } = render(view(item({ documents: [saved] })));
    const box = () => screen.queryByLabelText(/^Jag har jämfört intyget/);
    fireEvent.click(box()!);
    rerender(view(item({ documents: [{ ...saved, paper_wrong: true }] })));
    expect(box()).toBeNull();
    expect(
      screen.getByText(
        "Intyget är markerat som fel, så det kan inte märkas som kontrollerat.",
      ),
    ).toBeVisible();
  });

  it("a certificate that waits for a corrected one has no masking, and is compared again or dismissed (#870)", async () => {
    const waits = doc({
      ...({
        registration: { individual_id: 7, values: {}, can_correct: false },
      } as object),
      paper_waits: {
        event: 77,
        on_paper: { farfar: "G9004-2011" },
        settled: false,
        rows: { farfar: { registry: "G9003-2011", status: "skiljer" } },
        says: { farfar: "G9004-2011" },
        holder: "G9001",
      },
    });
    render(view(item({ documents: [waits] })));
    expect(screen.getAllByText("Väntar på rättat intyg")).not.toHaveLength(0);
    expect(screen.queryByLabelText(/^Jag har jämfört intyget/)).toBeNull();
    expect(screen.getByRole("button", { name: "Ångra" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Rätta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nästa dokument" })).toBeNull(); // there is no other
    certificateForm.mockClear();
    fireEvent.click(
      screen.getByRole("button", { name: "Jämför intyget igen" }),
    );
    expect(certificateForm.mock.lastCall?.[0]).toMatchObject({
      savedOn: "G9001-2512",
    });
    act(() =>
      (certificateForm.mock.lastCall![0] as { onSkip(): void }).onSkip(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Avfärda fotot" }));
    await waitFor(() =>
      expect(actions.updateDocument).toHaveBeenCalledWith(
        12,
        31,
        { dismissed: true, seen_cert_format: null, seen_wrong: 77 },
        "prod",
      ),
    );
  });

  it("sends the letters about a sold rabbit without any part of the photo (#879)", () => {
    const sold = (waits: object) =>
      doc({
        individual_id: 7,
        paper_waits: {
          event: 77,
          on_paper: {},
          settled: false,
          rows: { farfar: { registry: "G9003-2011", status: "skiljer" } },
          says: { farfar: "G9004-2011" },
          holder: "G9001",
          holder_mail: true,
          ...waits,
        },
      });
    const buyer = { herd: "G9005", outside: false, mail: true };
    // the ordinary question has its own
    const attach = () =>
      screen.getAllByRole("button", { name: "Bifoga utsnitt" }).length - 1;
    const click = (name: string | RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    const { unmount } = render(view(item({ documents: [sold({})] })));
    click(/ett rättat intyg$/);
    expect(attach()).toBe(1);
    unmount();
    render(view(item({ documents: [sold({ sold: buyer })] })));
    click("Fråga uppfödaren vad som är rätt");
    click("Skriv att intyget är fel");
    expect(attach()).toBe(0);
    expect(
      screen
        .getAllByTestId("ask")
        .filter((el) => el.dataset.herd)
        .map(({ dataset }) => [dataset.herd, dataset.letter]),
    ).toEqual([
      ["G9001", "uppfödaren"],
      ["G9005", "vanta"],
    ]);
  });

  it("offers to say that the certificate was right once it is saved so (#879)", () => {
    const holder_told = {
      herd: "G9005",
      letter: "vanta" as const,
      at: "2026-12-20T10:00:00Z",
      mail: true,
    };
    const button = () =>
      screen.queryByRole("button", { name: "Skriv att intyget är rätt" });
    const saved = doc({ status: "sparad", paper_wrong: false });
    const { rerender } = render(
      view(item({ documents: [{ ...saved, holder_told }] })),
    );
    expect(button()).toBeVisible();
    // also when its copy is made, before the case is closed
    rerender(
      view(item({ documents: [{ ...saved, status: "klar", holder_told }] })),
    );
    expect(button()).toBeVisible();
    rerender(view(item({ documents: [saved] })));
    expect(button()).toBeNull();
  });

  it("says that Spara was refused when another has saved the certificate as wrong meanwhile (#870)", () => {
    const wrong = (event: number) =>
      doc({
        paper_waits: {
          event,
          on_paper: {},
          settled: false,
          rows: { farfar: { registry: "G9003-2011", status: "skiljer" } },
          says: { farfar: "G9004-2011" },
          holder: "G9001",
        },
      });
    const props = () =>
      certificateForm.mock.lastCall![0] as {
        onRefused(why: string): void;
        onSaved(saved: InboxDocument): void;
      };
    const compare = () =>
      screen.getByRole("button", { name: "Jämför intyget igen" });
    const REFUSED = /^Det du sparade gick inte igenom/;
    certificateForm.mockClear();
    const { rerender } = render(
      view(item({ documents: [doc({ status: "ny", individual: null })] })),
    );
    act(() => props().onRefused("Ladda om sidan."));
    rerender(view(item({ documents: [wrong(77)] })));
    expect(screen.getByRole("alert")).toHaveTextContent(REFUSED);
    fireEvent.click(compare());
    expect(screen.queryByText(REFUSED)).toBeNull();
    // saved as wrong again by another: the card is back, and the old answers are not sent with the new event
    act(() => props().onRefused("Ladda om sidan."));
    rerender(view(item({ documents: [wrong(78)] })));
    expect(screen.getByRole("alert")).toHaveTextContent(REFUSED);
    // refused once, corrected and saved: nothing went wrong
    fireEvent.click(compare());
    act(() => props().onRefused("Numret är upptaget."));
    act(() => props().onSaved(wrong(79)));
    rerender(view(item({ documents: [wrong(79)] })));
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(compare()).toBeVisible();
  });

  it("clears the comparison when the same document refreshes with another rabbit at the same number", () => {
    const saved = doc({ individual_id: 51 });
    const { rerender } = render(view(item({ documents: [saved] })));
    const box = screen.getByLabelText(
      "Jag har jämfört intyget med registret och de stämmer",
    );
    fireEvent.click(box);
    expect(box).toBeChecked();
    rerender(view(item({ documents: [{ ...saved, individual_id: 52 }] })));
    expect(box).not.toBeChecked();
  });

  it("records the registry check only when the handler ticks it; the reading only proposes it", () => {
    const box = () =>
      screen.getByLabelText(
        "Jag har jämfört intyget med registret och de stämmer",
      );
    const confirm = () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
      );
    const read = (
      fields: NonNullable<InboxDocument["proposal"]>["fields"],
      checks: { ok: boolean | null; text: string }[] = [
        { ok: true, text: "Föräldrarna på intyget stämmer med registret." },
      ],
    ) =>
      doc({
        individual: "G9001-2512",
        interpretation_status: "klar",
        proposal: { fields, checks },
        mask_rects: [{ x: 0, y: 0.6667, w: 1, h: 0.3333 }],
      });
    const own = {
      individual: { value: "G9001-2512", source: "läst" as const },
      paper_certificate: { value: "SYN-1", source: "läst" as const },
    };
    const { unmount } = render(view(item({ documents: [read(own)] })));
    expect(box()).not.toBeChecked();
    expect(screen.getByText(/Förslag: stämmer/)).toBeInTheDocument();
    fireEvent.click(box());
    confirm();
    expect(actions.confirmMask).toHaveBeenLastCalledWith(
      12,
      31,
      0,
      0,
      expect.any(Array),
      null,
      "prod",
      false,
      true,
      expect.objectContaining({ chosen: undefined }),
    );
    unmount();
    // No proposal when the reading names another rabbit, only derives it, or a check failed.
    for (const other of [
      read({ individual: { value: "G9001-2511", source: "läst" } }),
      read({ individual: { value: "G9001-2512", source: "härlett" } }),
      // Read as a rabbit with a digital certificate: no certificate number was compared.
      read({ individual: { value: "G9001-2512", source: "läst" } }),
      read({}, [{ ok: true, text: "Intygsnumret är ledigt." }]),
      read(own, [
        { ok: true, text: "Föräldrarna på intyget stämmer med registret." },
        { ok: false, text: "Namnet skiljer sig." },
      ]),
      // The right number and certificate, but a grandparent that is not the registry's.
      read({
        ...own,
        farfar: {
          value: null,
          source: "avviker" as const,
          read: "G9002 2011",
          registry: "G9003-2011",
        },
      }),
    ]) {
      const { unmount: done } = render(view(item({ documents: [other] })));
      expect(screen.queryByText(/Förslag: stämmer/)).toBeNull();
      done();
    }
  });

  it("asks for the check again when the masking is redone", () => {
    const done = doc({
      status: "klar",
      has_copy: true,
      verified_at: "2026-11-26T10:00:00+00:00",
    });
    render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        boss,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
    expect(
      screen.getByLabelText(
        "Jag har jämfört intyget med registret och de stämmer",
      ),
    ).not.toBeChecked();
  });

  it("offers the redo to a manager of the rabbit's genebank on another genebank's item", () => {
    const done = doc({
      status: "klar",
      has_copy: true,
      individual_genebank_id: 2,
    });
    const mellerud: QueueUser = { id: 4, is_admin: false, is_manager: [2] };
    render(
      view(
        item({ state: "klar", assigned_to: other, documents: [done] }),
        mellerud,
        true,
      ),
    );
    expect(
      screen.getByRole("button", { name: "Gör om maskningen" }),
    ).toBeInTheDocument();
  });

  it("does not offer the redo to a helper once the item is closed", () => {
    const done = doc({ status: "klar", has_copy: true });
    render(
      view(item({ state: "klar", assigned_to: me, documents: [done] }), helper),
    );
    expect(
      screen.queryByRole("button", { name: "Gör om maskningen" }),
    ).toBeNull();
  });
});

describe("WorkView: the line at the form of a waiting item (#758)", () => {
  it("names whom the item waits for, hidden in a Tyck till picture", () => {
    render(
      view(
        item({
          state: "ofullstandig",
          assigned_to: me,
          sender: null,
          sender_address: "greta@example.com",
          documents: [doc({ status: "ny", interpretation_status: "klar" })],
          events: [
            {
              id: 1,
              kind: "lage",
              at: "2026-12-20T10:00:00Z",
              user: me,
              detail: { to: "ofullstandig", note: "Skicka baksidan." },
            },
          ],
          mails: [
            {
              kind: "inlasning.ofullstandig",
              at: "2026-12-20T10:00:00Z",
              status: "sent",
              to: "sender",
              sale: null,
              event: 1,
            },
          ],
        }),
      ),
    );
    const named = screen.getAllByText(/greta@example\.com/);
    expect(named.length).toBeGreaterThan(1); // the messages, and the line at the form
    for (const text of named)
      expect(text.closest('[data-tyck-till="dolj"]')).not.toBeNull();
    expect(screen.getByText(/Klicka på Arbeta vidare/)).toBeInTheDocument();
  });
});

describe("WorkView: why Spara is locked, beside it (#827)", () => {
  const certificate = doc({ status: "ny", interpretation_status: "klar" });
  /** The note as the form got it last, in a form of its own. */
  const beside = (type: "intyg" | "bevis") => {
    const { lockNote } = (type === "bevis" ? salePanel : certificateForm).mock
      .lastCall![0] as { lockNote: React.ReactNode };
    return within(render(<form>{lockNote}</form>).container);
  };

  it.each(["intyg", "bevis"] as const)(
    "says it and has the button for a waiting, another's and an untaken case: %s",
    async (type) => {
      for (const [changes, why, button, over] of [
        [
          { state: "vantar_uppfodare" },
          /Klicka på Arbeta vidare om du vill fortsätta ändå/,
          "Arbeta vidare",
          false,
        ],
        [
          { assigned_to: other },
          /Konto 9 har ärendet\. Ta över det för att spara/,
          "Ta över",
          true,
        ],
        [
          { assigned_to: null, state: "ny" },
          /Ta ärendet för att spara/,
          "Jag tar den",
          false,
        ],
      ] as const) {
        actions.takeItem.mockClear();
        actions.takeItem.mockResolvedValueOnce({
          ok: false,
          problem: { status: 409, title: "Konflikt", detail: "Upptaget." },
        });
        render(
          view(
            item({
              documents: [{ ...certificate, doc_type: type }],
              ...changes,
            }),
          ),
        );
        const form = beside(type);
        expect(form.getByText(why)).toBeInTheDocument();
        await act(async () =>
          fireEvent.click(form.getByRole("button", { name: button })),
        );
        expect(actions.takeItem).toHaveBeenCalledTimes(1);
        expect(actions.takeItem.mock.lastCall![3]).toBe(over);
        // the alert is at the top of the page, far from here
        expect(beside(type).getByText("Upptaget.")).toBeInTheDocument();
        actions.takeItem.mockResolvedValueOnce({
          ok: true,
          data: { undo: null },
        });
        await act(async () =>
          fireEvent.click(form.getByRole("button", { name: button })),
        );
        // the click keeps its place: the focus is on the form, not on the page's heading
        expect(document.activeElement?.tagName).toBe("FORM");
        cleanup();
      }
    },
  );

  it("says nothing there when the case may be saved", () => {
    render(view(item({ documents: [certificate] })));
    expect(
      (certificateForm.mock.lastCall![0] as { lockNote: React.ReactNode })
        .lockNote,
    ).toBeFalsy();
  });
});

describe("WorkView: straightening the photo", () => {
  // The paper with its margin, and tight: 0.015 in from each side.
  const paper = { x: 0.1, y: 0.05, w: 0.8, h: 0.9 };
  const paper_tight = { x: 0.115, y: 0.065, w: 0.77, h: 0.87 };

  it("sends the framed part only with the question it was framed for (#758)", () => {
    render(
      view(
        item({
          documents: [doc({ status: "ny", interpretation_status: "klar" })],
        }),
      ),
    );
    const differs = () =>
      (
        certificateForm.mock.lastCall![0] as {
          askBreeder: (
            text: string,
            herd: null,
            onDone: () => void,
          ) => { props: { crop: unknown; onFrame: (on: boolean) => void } };
        }
      ).askBreeder("Hej!", null, () => {}).props;
    act(() => differs().onFrame(true));
    expect(differs().crop).not.toBeNull();
    expect(screen.queryByText("Utsnittet är ritat")).toBeNull(); // the form in the messages has none
    fireEvent.click(screen.getByRole("button", { name: "Bifoga utsnitt" }));
    expect(screen.getByText("Utsnittet är ritat")).toBeInTheDocument();
    expect(differs().crop).toBeNull();
    act(() => differs().onFrame(false)); // closing the one leaves the other's frame
    expect(screen.getByText("Utsnittet är ritat")).toBeInTheDocument();
  });

  it("keeps an angle unsaved until the handler saves it, with no part of the photo or new reading meanwhile", async () => {
    render(
      view(
        item({
          documents: [doc({ status: "ny", interpretation_status: "klar" })],
        }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Bifoga utsnitt" }));
    expect(screen.getByText("Utsnittet är ritat")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Räta" }));
    expect(screen.getByTestId("straighten")).toHaveTextContent("4");
    // The part framed at the old angle is gone, and none is framed until the angle is saved.
    expect(screen.queryByText("Utsnittet är ritat")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bifoga utsnitt" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tolka igen" })).toBeDisabled();
    expect(screen.getByText(/Vinkeln 4,0° är inte sparad/)).toBeInTheDocument();
    expect(actions.updateDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Spara vinkeln" }));
    expect(actions.updateDocument).toHaveBeenCalledWith(
      12,
      31,
      {
        straighten: 4,
      },
      "prod",
    );
    // read already: the notice by the photo asks for Tolka igen, not this one too (#726)
    expect(await screen.findByText("Vinkeln är sparad.")).toBeInTheDocument();
    expect(screen.queryByText(/Klicka Tolka igen/)).toBeNull();
  });

  it("takes an unsaved angle into the masking and sends it with the masking", () => {
    const { rerender } = render(
      view(item({ documents: [doc({ status: "ny" })] })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Räta" }));
    rerender(view(item({ documents: [doc()] }))); // the rabbit is saved: the masking step
    expect(screen.getByTestId("straighten")).toHaveTextContent("4");
    expect(
      screen.getByText(/Vinkeln 4,0° sparas när du bekräftar maskningen/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ruta" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
    );
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      0,
      4,
      boxes([{ x: 0.35, y: 0.45, w: 0.3, h: 0.1 }], 4),
      framed(UPPER_TWO_THIRDS, 4),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
    rerender(view(item({ assigned_to: other, documents: [doc()] })));
    expect(screen.getByTestId("straighten")).toHaveTextContent("0"); // another handler: the stored angle
  });

  it("'Hitta pappret' in the masking keeps the handler's angle when the photo has no clear tilt, and cuts the frame at the tight paper's two thirds", async () => {
    // The answer without a tilt is 0; asked again at the handler's angle, it is that.
    for (const angle of [0, 2.5])
      actions.findPaper.mockResolvedValueOnce({
        ok: true,
        data: { angle, paper, paper_tight },
      });
    render(view(item({ documents: [doc({ straighten: 2.5 })] })));
    fireEvent.click(screen.getByRole("button", { name: "Lägg till ruta" }));
    fireEvent.click(screen.getByRole("button", { name: "Vrid" }));
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled()); // the turn is saved
    fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
    expect(
      await screen.findByText(
        "Ramen ligger runt pappret utom dess nedre tredjedel.",
      ),
    ).toBeInTheDocument();
    expect(actions.findPaper).toHaveBeenNthCalledWith(1, 12, 31, 90, "prod");
    expect(actions.findPaper).toHaveBeenNthCalledWith(
      2,
      12,
      31,
      90,
      "prod",
      2.5,
    );
    expect(screen.getByTestId("straighten")).toHaveTextContent("2.5");
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    // In the view's turn as the API found it: the margin on three sides, the bottom at two thirds of the tight
    // paper (0.065 + 0.87 × 0.6667), not of the padded one. The box stays.
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      90,
      2.5,
      boxes([{ x: 0.45, y: 0.35, w: 0.1, h: 0.3 }], 92.5),
      framed(
        { x: 0.1, y: 0.05, w: 0.8, h: 0.065 + 0.87 * 0.6667 - 0.05 },
        92.5,
      ),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  describe("straightening in the masking step (#854)", () => {
    const BOX = { x: 0.35, y: 0.45, w: 0.3, h: 0.1 };
    const sent = () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
      );
      const call = actions.confirmMask.mock.calls.at(-1)!;
      return { angle: call[3], rects: call[4], frame: call[5] };
    };
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));

    it("takes the boxes and the frame with it, and back again as they were", async () => {
      render(view(item({ documents: [doc()] })));
      click("Lägg till ruta");
      click("Räta");
      expect(
        screen.getByText(/^Ramen och rutorna följde med\. Kontrollera/),
      ).toBeInTheDocument();
      const turned = sent();
      expect(turned.angle).toBe(4);
      // F grows too (3271 × 4200 px of 3000 × 4000), so the box in px: the upright box round the turned one
      expect(turned.rects[0].w * 3271).toBeGreaterThan(
        900 * Math.cos(Math.PI / 45) + 400 * Math.sin(Math.PI / 45),
      );
      expect(turned.frame).toMatchObject({ y: 0 });
      expect(turned.frame.h * 4200).toBeLessThan(2667 + 100);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
        ).toBeEnabled(),
      );
      click("Nollställ");
      expect(sent()).toEqual({
        angle: 0,
        rects: boxes([BOX]),
        frame: framed(UPPER_TWO_THIRDS),
      });
    });

    it("counts a box changed since from its own angle", async () => {
      render(view(item({ documents: [doc()] })));
      click("Lägg till ruta");
      click("Räta");
      fireEvent.keyDown(screen.getByRole("button", { name: "Ruta 1" }), {
        key: "m",
      });
      click("Nollställ");
      const { rects } = sent();
      expect(rects[0].w).toBeGreaterThan(MOVED.w);
    });

    it("is allowed when the masking is redone, and Avbryt leaves the copy's angle", () => {
      const done = doc({
        status: "klar",
        has_copy: true,
        straighten: 2,
        mask_rects: [BOX],
      });
      render(view(item({ documents: [done] })));
      click("Gör om maskningen");
      click("Räta");
      expect(screen.getByTestId("straighten")).toHaveTextContent("4");
      click("Avbryt");
      expect(screen.getByTestId("straighten")).toHaveTextContent("2");
      expect(actions.confirmMask).not.toHaveBeenCalled();
      expect(actions.updateDocument).not.toHaveBeenCalled();
    });

    it("waits for the photo: its size decides where the boxes go", () => {
      photo.drawn = false;
      try {
        render(view(item({ documents: [doc()] })));
        expect(screen.getByRole("button", { name: "Räta" })).toBeDisabled();
      } finally {
        photo.drawn = true;
      }
    });

    const angle = (value: number) =>
      fireEvent.change(screen.getByLabelText("Vinkel"), { target: { value } });
    const confirm = () =>
      screen.getByRole("button", { name: "Bekräfta maskningen och nästa" });
    /** Sent as it would be with the rectangle drawn at `from` and nothing done since but `to`. */
    const straight = (rect: Rect, from: number, to: number, frame = false) => {
      const now = { rotation: 0, straighten: to };
      const drawn = { rect, rotation: 0, straighten: from };
      return placedAt(
        drawn,
        { width: 3000, height: 4000 },
        now,
        frame ? straightenFrame : straightenBox,
      );
    };

    it("confirms nothing where the frame has no place, and has it back at an angle where it has", () => {
      const low = { x: 0.1, y: 0.3, w: 0.8, h: 0.2 };
      const saved = doc({ mask_rects: [], copy_frame: low });
      render(view(item({ documents: [saved] })));
      for (const steep of [14, 15]) {
        angle(steep);
        expect(screen.getByText(/^Ramen får inte plats/)).toBeInTheDocument();
        expect(screen.queryByText(/följde med/)).toBeNull();
        expect(screen.queryByRole("button", { name: "Ramen" })).toBeNull();
        expect(
          screen.queryByLabelText(/^Fotot visar inga säljar/),
        ).not.toBeInTheDocument();
        expect(confirm()).toBeDisabled();
      }
      angle(2);
      expect(screen.queryByText(/^Ramen får inte plats/)).toBeNull();
      expect(sent().frame).toEqual(framed(straight(low, 0, 2, true)!, 2));
    });

    it("lets a new frame take the place of one that has none", () => {
      const low = { x: 0.1, y: 0.3, w: 0.8, h: 0.2 };
      const saved = doc({ mask_rects: [], copy_frame: low });
      render(view(item({ documents: [saved] })));
      angle(15);
      click("Lägg till ram");
      expect(screen.queryByText(/^Ramen får inte plats/)).toBeNull();
      // where it lands it may show what the old one hid
      expect(screen.getByText(/^Dra ramen så att/)).toBeInTheDocument();
      expect(confirm()).toBeDisabled();
      fireEvent.keyDown(screen.getByRole("button", { name: "Ramen" }), {
        key: "m",
      });
      expect(screen.queryByText(/^Dra ramen så att/)).toBeNull();
      expect(sent()).toMatchObject({ angle: 15, frame: framed(MOVED, 15) });
    });

    it("counts a frame added again from the angle it was added at", () => {
      render(view(item({ documents: [doc()] })));
      for (const a of [7, 0, 10]) angle(a);
      click("Ta bort ramen");
      click("Lägg till ram");
      angle(0);
      expect(sent().frame).toEqual(
        framed(straight(UPPER_TWO_THIRDS, 10, 0, true)!),
      );
    });

    it("keeps the boxes and the frame as they were drawn when a drag turns out to be a pinch", () => {
      render(view(item({ documents: [doc()] })));
      click("Lägg till ruta");
      for (const name of ["Ruta 1", "Ramen"]) {
        angle(10);
        fireEvent.keyDown(screen.getByRole("button", { name }), { key: "h" });
        act(() => photo.drag());
        act(() => photo.undo());
        expect(screen.getByText(/^Ramen och rutorna följde/)).toBeVisible();
        angle(0);
        expect(screen.queryByText(/följde med/)).toBeNull();
      }
      expect(sent()).toEqual({
        angle: 0,
        rects: boxes([BOX]),
        frame: framed(UPPER_TWO_THIRDS),
      });
    });

    it("asks if there is anything to hide under a frame round the whole photo, at every angle", () => {
      const whole = { x: 0, y: 0, w: 1, h: 0.995 };
      const saved = doc({ mask_rects: [], copy_frame: whole });
      render(view(item({ documents: [saved] })));
      for (const a of [0, 1, 5]) {
        angle(a);
        expect(
          screen.getByLabelText(/^Fotot visar inga säljar/),
        ).toBeInTheDocument();
        expect(confirm()).toBeDisabled();
      }
    });

    it("says which masking it started from, also when a newer one has come to the page", async () => {
      const done = doc({
        status: "klar",
        has_copy: true,
        mask_rects: [BOX],
        mask_version: "a",
      });
      const seen = () => {
        fireEvent.click(confirm());
        return actions.confirmMask.mock.calls.at(-1)!.at(-1).seenMask;
      };
      const { rerender } = render(view(item({ documents: [done] })));
      click("Gör om maskningen");
      const newer = { ...done, mask_rects: [BOX, MOVED], mask_version: "b" };
      rerender(view(item({ documents: [newer] })));
      expect(seen()).toBe("a");
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Gör om maskningen" }),
        ).toBeEnabled(),
      );
      click("Gör om maskningen");
      expect(seen()).toBe("b");
    });

    it("goes on from its own turn, which may drop the boxes that were stored", async () => {
      actions.updateDocument.mockResolvedValue({
        ok: true,
        data: { document: doc({ rotation: 90, mask_version: "c" }) },
      });
      render(view(item({ documents: [doc({ mask_version: "a" })] })));
      click("Vrid");
      await waitFor(() => expect(confirm()).toBeEnabled());
      fireEvent.click(confirm());
      expect(actions.confirmMask.mock.calls.at(-1)!.at(-1).seenMask).toBe("c");
    });

    it("takes the frame with it also while the format hides it", () => {
      const saved = doc({ mask_rects: [], copy_frame: MOVED });
      render(view(item({ documents: [saved] })));
      const format = (value: string) =>
        fireEvent.change(
          screen
            .getAllByLabelText("Format")
            .find((el) => !(el as HTMLSelectElement).disabled)!,
          { target: { value } },
        );
      format("intyg_b");
      angle(8);
      expect(screen.queryByText(/^Ramen/)).toBeNull();
      format("handskrivet");
      expect(screen.getByText(/^Ramen följde med/)).toBeInTheDocument();
      expect(sent()).toMatchObject({
        angle: 8,
        frame: framed(straight(MOVED, 0, 8, true)!, 8),
      });
    });

    it("sends no box that is beside the photo, and has it back with the angle", () => {
      const corner = { x: 0.98, y: 0, w: 0.02, h: 0.02 };
      const saved = doc({ straighten: 5, mask_rects: [BOX, corner] });
      render(view(item({ documents: [saved] })));
      angle(0);
      expect(sent().rects).toHaveLength(1);
      cleanup();
      render(view(item({ documents: [saved] })));
      angle(0);
      angle(5);
      expect(sent().rects).toEqual(boxes([BOX, corner], 5));
    });

    it.each(["added", "moved"])(
      "drops the answer of 'Hitta pappret' when a box was %s meanwhile",
      async (what) => {
        let answer!: (found: unknown) => void;
        actions.findPaper.mockReturnValue(new Promise((ok) => (answer = ok)));
        render(view(item({ documents: [doc()] })));
        click("Lägg till ruta");
        click("Hitta pappret");
        if (what === "added") click("Lägg till ruta");
        else
          fireEvent.keyDown(screen.getByRole("button", { name: "Ruta 1" }), {
            key: "m",
          });
        await act(async () =>
          answer({ ok: true, data: { angle: 4, paper, paper_tight } }),
        );
        await waitFor(() => expect(confirm()).toBeEnabled());
        expect(sent()).toEqual({
          angle: 0,
          rects: boxes(what === "added" ? [BOX, BOX] : [MOVED]),
          frame: framed(UPPER_TWO_THIRDS),
        });
      },
    );

    it("counts a drag from the angle it began at, when the angle changes under it", () => {
      render(view(item({ documents: [doc()] })));
      click("Lägg till ruta");
      fireEvent.keyDown(screen.getByRole("button", { name: "Ruta 1" }), {
        key: "h",
      });
      angle(6);
      act(() => photo.drag());
      expect(sent().rects).toEqual(boxes([straight(MOVED, 0, 6)!], 6));
    });

    it("sets the angle 'Hitta pappret' finds, with the boxes", async () => {
      actions.findPaper.mockResolvedValue({
        ok: true,
        data: { angle: 4, paper, paper_tight },
      });
      render(view(item({ documents: [doc()] })));
      click("Lägg till ruta");
      click("Hitta pappret");
      expect(
        await screen.findByText(/^Ramen ligger runt pappret/),
      ).toBeInTheDocument();
      expect(actions.findPaper).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
        ).toBeEnabled(),
      );
      const { angle, rects, frame } = sent();
      expect(angle).toBe(4);
      expect(rects[0].h).toBeGreaterThan(BOX.h);
      expect(frame).toEqual(
        framed({ ...paper, h: 0.065 + 0.87 * 0.6667 - 0.05 }, 4),
      );
    });
  });

  it("'Hitta pappret' refused for a turn not yet saved leaves the frame as it was", async () => {
    actions.findPaper.mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "Conflict",
        detail:
          "Fotot visas inte med den sparade vridningen. Ladda om sidan och sök igen.",
      },
    });
    render(view(item({ documents: [doc()] })));
    fireEvent.keyDown(screen.getByRole("button", { name: "Ramen" }), {
      key: "m",
    });
    fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
    expect(
      await screen.findByText(/inte med den sparade vridningen/),
    ).toBeInTheDocument();
    expect(actions.findPaper).toHaveBeenCalledWith(12, 31, 0, "prod");
    const confirm = screen.getByRole("button", {
      name: "Bekräfta maskningen och nästa",
    });
    await waitFor(() => expect(confirm).toBeEnabled()); // the search is over
    fireEvent.click(confirm);
    expect(actions.confirmMask).toHaveBeenCalledWith(
      12,
      31,
      0,
      0,
      [],
      framed(MOVED),
      "prod",
      false,
      false,
      expect.objectContaining({ chosen: undefined }),
    );
  });

  it("sends the part of the photo with the turn it was drawn in", () => {
    render(
      view(
        item({
          documents: [doc({ status: "ny", rotation: 90, straighten: 2.5 })],
        }),
      ),
    );
    expect(screen.getByTestId("turn")).toHaveTextContent("90:2.5");
  });

  describe("a late answer to 'Hitta pappret'", () => {
    let answer: (value: unknown) => void = () => {};
    const late = () =>
      actions.findPaper.mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      );
    const arrives = (angle: number) =>
      act(async () =>
        answer({ ok: true, data: { angle, paper, paper_tight } }),
      );

    it("is dropped after another document is chosen", async () => {
      late();
      render(
        view(
          item({
            documents: [
              doc({ status: "ny" }),
              doc({ id: 32, status: "ny", straighten: 1.5 }),
            ],
          }),
        ),
      );
      fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
      fireEvent.click(screen.getByRole("button", { name: /^2\. / }));
      await arrives(4);
      expect(screen.getByTestId("straighten")).toHaveTextContent("1.5");
      expect(screen.queryByText(/Fotot lutar/)).toBeNull();
    });

    it("is dropped after the handler moves the frame", async () => {
      late();
      render(view(item({ documents: [doc()] })));
      fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
      fireEvent.keyDown(screen.getByRole("button", { name: "Ramen" }), {
        key: "m",
      });
      await arrives(0);
      expect(screen.queryByText(/Ramen ligger runt pappret/)).toBeNull();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
        ).toBeEnabled(),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
      );
      expect(actions.confirmMask).toHaveBeenCalledWith(
        12,
        31,
        0,
        0,
        [],
        framed(MOVED),
        "prod",
        false,
        false,
        expect.objectContaining({ chosen: undefined }),
      );
    });

    it("is dropped after a turn, outside the masking and in it", async () => {
      late();
      const { unmount } = render(
        view(item({ documents: [doc({ status: "ny" })] })),
      );
      fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
      fireEvent.click(screen.getByRole("button", { name: "Vrid" }));
      await arrives(4);
      expect(screen.getByTestId("straighten")).toHaveTextContent("0");
      unmount();

      late();
      render(view(item({ documents: [doc()] })));
      fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
      fireEvent.click(screen.getByRole("button", { name: "Vrid" }));
      await arrives(0);
      expect(screen.queryByText(/Ramen ligger runt pappret/)).toBeNull();
      const confirm = screen.getByRole("button", {
        name: "Bekräfta maskningen och nästa",
      });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
      // The frame the step started with, turned with the view: not the paper's.
      expect(actions.confirmMask).toHaveBeenCalledWith(
        12,
        31,
        90,
        0,
        [],
        framed({ x: 0.3333, y: 0, w: 0.6667, h: 1 }, 90),
        "prod",
        false,
        false,
        expect.objectContaining({ chosen: undefined }),
      );
    });
  });

  it("'Hitta pappret' without a clear tilt sets 0°, and is only the handler's", async () => {
    actions.findPaper.mockResolvedValue({
      ok: true,
      data: { angle: 0, paper: null },
    });
    const { unmount } = render(
      view(item({ documents: [doc({ status: "ny", straighten: 3 })] })),
    );
    expect(screen.getByTestId("straighten")).toHaveTextContent("3");
    fireEvent.click(screen.getByRole("button", { name: "Hitta pappret" }));
    expect(
      await screen.findByText(
        "Ingen tydlig lutning hittades, så vinkeln är 0°.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("straighten")).toHaveTextContent("0");
    expect(actions.findPaper).toHaveBeenCalledWith(12, 31, 0, "prod"); // outside the masking the tilt is looked for
    unmount();
    render(view(item({ assigned_to: other, documents: [doc()] }), boss));
    expect(screen.queryByRole("button", { name: "Hitta pappret" })).toBeNull();
  });
});

describe("WorkView: an item of a genebank without a role", () => {
  it("says so, and offers no take, state or save buttons", () => {
    render(view(item({ state: "ny", assigned_to: null }), boss, true));
    expect(
      screen.getByText(
        "Du kan läsa det här ärendet men inte spara: du har inte rollen för den här genbanken.",
      ),
    ).toBeInTheDocument();
    for (const name of ["Jag tar den", "Skräp", "Tilldela"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Spara och nästa" }),
    ).toBeNull();
  });
});

describe("WorkView: an annual form", () => {
  const form = doc({ doc_type: "arsblankett", status: "ny", individual: null });

  it("links to the form entry for the round's year, with the item", () => {
    render(view(item({ documents: [form] }), helper, false, [2026]));
    expect(
      screen.getByRole("link", { name: "Mata in årsrapporten" }),
    ).toHaveAttribute("href", "/stamboken/arsrapport/G9001/2026?post=12");
  });

  it("gives a link per year when the form may be for either (#264)", () => {
    render(view(item({ documents: [form] }), helper, false, [2026, 2027]));
    expect(screen.getByText(/Välj året som står på blanketten/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Mata in årsrapporten 2026" }),
    ).toHaveAttribute("href", "/stamboken/arsrapport/G9001/2026?post=12");
    expect(
      screen.getByRole("link", { name: "Mata in årsrapporten 2027" }),
    ).toHaveAttribute("href", "/stamboken/arsrapport/G9001/2027?post=12");
  });

  it("leaves the link out without a round, and for someone who cannot save", () => {
    render(view(item({ documents: [form] })));
    expect(
      screen.queryByRole("link", { name: "Mata in årsrapporten" }),
    ).toBeNull();
    cleanup();
    render(view(item({ documents: [form] }), helper, true, [2026]));
    expect(
      screen.queryByRole("link", { name: "Mata in årsrapporten" }),
    ).toBeNull();
  });
});

// A certificate photo from the yearly report (4b, G5): already registered, so the reading is set beside the
// registration instead of the masking of a saved certificate. An ordinary saved upload keeps its masking.
describe("WorkView on a report photo", () => {
  const registered = {
    paper_number: "G9001-2511",
    paper_certificate: "P-2511",
    name: "Kulla",
    sex: "female",
    birth_date: "2025-05-10",
    color: null,
    mother: "G9001-24001",
    father: "G9001-24002",
    litter_size: 5,
    litter_size6w: 4,
  };
  // As Flask builds it for a photo read after its rabbit was saved (test_arsrapport_add_rabbit.py,
  // test_every_field_beside_the_registered_rabbit): every field, the paper's own text in `read`.
  const reading = {
    fields: {
      sex: { read: "Hona", value: "female", source: "läst" as const },
      name: {
        read: "Bella",
        value: null,
        source: "avviker" as const,
        registry: "Kulla",
      },
      father: {
        read: "G9001 24002",
        value: "G9001-24002",
        source: "läst" as const,
      },
      mother: {
        read: "G9001 24001",
        value: "G9001-24001",
        source: "läst" as const,
      },
      birth_date: {
        read: "250510",
        value: "2025-05-10",
        source: "läst" as const,
      },
      litter_size: { read: "5", value: 5, source: "läst" as const },
      paper_number: {
        read: "G9001 2511",
        value: "G9001-2511",
        source: "läst" as const,
      },
      litter_size6w: { read: "fyra", value: null, source: "osäker" as const },
      paper_certificate: {
        read: "P-2511",
        value: "P-2511",
        source: "läst" as const,
      },
    },
    checks: [
      { ok: null, text: "G9001-2511 finns redan i Stamboken." },
      {
        ok: false,
        text: "Namnet på intyget är inte registrets för G9001-2511 (Kulla).",
      },
      { ok: true, text: "Intygsnumret är kaninens." },
    ],
  };
  const photoItem = (proposal: InboxDocument["proposal"]) =>
    item({
      kind: "kontroll",
      ref_type: "individual",
      ref_id: 51,
      assigned_to: null,
      state: "ny",
      registered,
      documents: [
        doc({
          individual: "G9001-2511",
          interpretation_status: "klar",
          proposal,
        }),
      ],
    });
  const row = (label: string) =>
    Array.from(
      screen
        .getByRole("table", { name: "Tolkningen och registreringen" })
        .querySelectorAll("tr"),
    ).find((tr) => tr.querySelector("th")?.textContent === label)!;

  it("shows every field read beside the registered rabbit, what differs, what is unsure, and the checks", () => {
    render(view(photoItem(reading)));
    expect(row("Namn")).toHaveAttribute("data-differs", "true");
    expect(row("Namn")).toHaveTextContent("BellaKulla Avviker");
    expect(row("Levande i kullen efter 6 veckor")).toHaveTextContent(
      "fyra (osäker)4",
    );
    expect(row("Levande i kullen efter 6 veckor")).not.toHaveAttribute(
      "data-differs",
    );
    for (const [label, text] of [
      ["Individnummer", "G9001-2511G9001-2511"],
      ["Intygsnummer", "P-2511P-2511"],
      ["Kön", "HonaHona"],
      ["Födelsedatum", "2025-05-102025-05-10"],
      ["Mor", "G9001-24001G9001-24001"],
      ["Far", "G9001-24002G9001-24002"],
      ["Antal födda", "55"],
    ]) {
      expect(row(label)).toHaveTextContent(text);
      expect(row(label)).not.toHaveAttribute("data-differs");
    }
    expect(row("Färg")).toHaveTextContent("––");
    // the field names at reading size, a differing row marked, numbers kept whole (14)
    expect(
      screen.getByRole("table", { name: "Tolkningen och registreringen" })
        .className,
    ).toContain("photoCheck");
    for (const cellText of within(row("Mor")).getAllByText("G9001-24001"))
      expect(cellText.className).toContain("number");
    expect(within(row("Namn")).getByText("Kulla").className).not.toContain(
      "number",
    );
    const checks = screen.getByRole("list", { name: "Kontroller" });
    expect(checks).toHaveTextContent(
      "✗ Namnet på intyget är inte registrets för G9001-2511 (Kulla).",
    );
    expect(checks).toHaveTextContent("✓ Intygsnumret är kaninens.");
    // the reading's link, and the item's row Kanin (#602)
    const links = screen.getAllByRole("link", { name: "G9001-2511" });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toBeVisible();
    expect(screen.queryByText("Dölj säljare och köpare")).toBeNull();
  });

  it("a value read before the rabbit was saved is compared with what was registered", () => {
    render(
      view(
        photoItem({
          fields: { name: { value: "Kalla", source: "läst", read: "Kalla" } },
          checks: [],
        }),
      ),
    );
    expect(row("Namn")).toHaveAttribute("data-differs", "true");
    expect(row("Namn")).toHaveTextContent("KallaKulla Avviker");
    expect(screen.queryByRole("list", { name: "Kontroller" })).toBeNull();
  });

  it("confirms a masking only on a photo the viewer has drawn", () => {
    photo.drawn = false; // "Fotot kunde inte hämtas", or still loading
    try {
      render(view(item({ registered: null })));
      expect(
        screen.getByRole("button", { name: "Bekräfta maskningen och nästa" }),
      ).toBeDisabled();
    } finally {
      photo.drawn = true;
    }
  });

  it("an ordinary saved certificate still opens the masking", () => {
    render(view(item({ registered: null })));
    expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: "Tolkningen och registreringen" }),
    ).toBeNull();
  });

  it("once checked it is masked like any certificate, with the check's outcome kept", () => {
    const checked = photoItem({ fields: {}, checks: [] });
    checked.documents[0] = { ...checked.documents[0], checked: "stammer" };
    render(view({ ...checked, state: "tagen", assigned_to: me }));
    expect(screen.getByText("Dölj säljare och köpare")).toBeInTheDocument();
    expect(
      screen.queryByRole("table", { name: "Tolkningen och registreringen" }),
    ).toBeNull();
  });

  it("while not checked it shows the comparison, not the masking", () => {
    render(view(photoItem({ fields: {}, checks: [] })));
    expect(
      screen.getByRole("table", { name: "Tolkningen och registreringen" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Dölj säljare och köpare")).toBeNull();
  });

  it("says that whoever registered the rabbit attested the data, a manager too", () => {
    const attested = photoItem({ fields: {}, checks: [] });
    attested.events = [
      {
        id: 3,
        kind: "sparad",
        at: "2026-12-07T10:00:00Z",
        user: null,
        detail: { individual: "G9001-2511", attested: true },
      },
    ];
    render(view(attested));
    expect(
      screen.getByText(
        /Den som registrerade kaninen intygade att uppgifterna stämmer med intyget/,
      ),
    ).toBeInTheDocument();
  });

  it("says the member attested the rows for a photo from the rabbit's page (#532)", () => {
    const sent = photoItem({ fields: {}, checks: [] });
    sent.events = [
      {
        id: 3,
        kind: "sparad",
        at: "2026-12-17T10:00:00Z",
        user: null,
        detail: {
          individual: "G9001-2511",
          action: "pappersintyg",
          attested: true,
        },
      },
    ];
    render(view(sent));
    expect(
      screen.getByText(
        /Medlemmen intygade att raderna i Stamboken stämmer med intyget/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Den som registrerade kaninen/)).toBeNull();
  });

  it("says which rows the handler let Stamboken stand for (#617), in a save and in a sale request", () => {
    const kept = photoItem({ fields: {}, checks: [] });
    kept.events = [
      {
        id: 3,
        kind: "sparad",
        at: "2026-12-19T10:00:00Z",
        user: null,
        detail: {
          individual: "G9001-2411",
          action: "pappersintyg",
          registry_kept: ["farfar", "color"],
          name_to: "Ängens Elsa",
        },
      },
      {
        id: 4,
        kind: "forsaljning",
        at: "2026-12-19T11:00:00Z",
        user: null,
        detail: {
          seller: "G9002",
          number: "G9002-2501",
          registry_kept: ["farfar"],
        },
      },
    ];
    render(view(kept));
    expect(
      screen.getByText(
        /Sparat: G9001-2411\. Stamboken gäller för farfar och färg\. Namnet ändrades till Ängens Elsa/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/till G9002: G9002-2501\. Stamboken gäller för farfar/),
    ).toBeInTheDocument();
  });

  it("says which rows of the paper are wrong and what it says there (#763)", () => {
    const item = photoItem({ fields: {}, checks: [] });
    item.events = [
      {
        id: 3,
        kind: "sparad",
        at: "2026-12-27T10:00:00Z",
        user: null,
        detail: {
          individual: "G9001-2411",
          action: "pappersintyg",
          registry_kept: ["birth_date", "sex", "color"],
          paper_wrong: { birth_date: "2020-05-01", sex: "male" },
        },
      },
    ];
    render(view(item));
    expect(
      screen.getByText(
        /Stamboken gäller för färg\. Intyget är fel: födelsedatum \(där står 2020-05-01\), kön \(där står hane\)/,
      ),
    ).toBeInTheDocument();
  });
});

// Checking a report photo: its handler compares it (the masking closes it), or has it read again (4b).
describe("ReportPhotoCheck's buttons", () => {
  const photoItem = (changes: Partial<InboxDetail> = {}) =>
    item({
      kind: "kontroll",
      ref_type: "individual",
      ref_id: 51,
      registered: { paper_number: "G9001-2511", name: "Kulla" },
      documents: [doc({ status: "sparad", interpretation_status: "klar" })],
      ...changes,
    });

  beforeEach(() => {
    actions.reinterpretDocument.mockResolvedValue({ ok: true, data: {} });
  });

  it("dismisses a photo whose format is a digital certificate without a check (Codex r5)", async () => {
    const plain = photoItem();
    render(view(plain));
    expect(screen.queryByRole("button", { name: "Avfärda" })).toBeNull();
    cleanup();
    const digital = photoItem();
    digital.documents[0] = { ...digital.documents[0], cert_format: "v1_pdf" };
    render(view(digital));
    expect(
      screen.getByText(/Formatet är ett digitalt intyg/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Avfärda" }));
    await waitFor(() =>
      expect(actions.updateDocument).toHaveBeenCalledWith(
        12,
        31,
        { dismissed: true, seen_cert_format: "v1_pdf" },
        "prod",
      ),
    );
    expect(actions.checkReportPhoto).not.toHaveBeenCalled();
  });

  it("shows what the member wrote does not match beside the comparison (#463)", () => {
    const noted = photoItem();
    noted.documents[0] = {
      ...noted.documents[0],
      transcription: { anteckning: "Farfar står fel på intyget." },
    };
    render(view(noted));
    expect(
      screen.getByText("Uppfödaren skriver att något inte stämmer:"),
    ).toBeInTheDocument();
    expect(screen.getByText("Farfar står fel på intyget.")).toBeInTheDocument();
    cleanup();
    render(view(photoItem()));
    expect(screen.queryByText(/Uppfödaren skriver/)).toBeNull();
  });

  it("names the member, not the breeder, for a photo sent from the rabbit's page (#532)", () => {
    const sent = photoItem();
    sent.registered = { ...sent.registered, existing: true, attested: true };
    sent.documents[0] = {
      ...sent.documents[0],
      transcription: { anteckning: "Färgen ska vara blå." },
    };
    render(view(sent));
    expect(
      screen.getByText(/Medlemmen laddade upp fotot av intyget från sidan för/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Medlemmen har kryssat i att raderna i Stamboken/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Medlemmen skriver att något inte stämmer:"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Uppfödaren/)).toBeNull();
    cleanup();
    const unticked = photoItem();
    unticked.registered = {
      ...unticked.registered,
      existing: true,
      attested: false,
    };
    render(view(unticked));
    expect(screen.queryByText(/Medlemmen har kryssat/)).toBeNull();
  });

  it("the black boxes go with the photo while it is checked again (#854)", () => {
    const checked = photoItem();
    checked.documents[0] = {
      ...checked.documents[0],
      checked: "stammer",
      mask_rects: [MOVED],
    };
    render(view(checked));
    fireEvent.click(screen.getByRole("button", { name: "Kontrollera igen" }));
    fireEvent.click(screen.getByRole("button", { name: "Räta" }));
    expect(screen.getByText(/^Rutorna följde med/)).toBeInTheDocument();
  });

  it("Kontrollera igen in the masking brings the comparison back for a new outcome", async () => {
    const checkReportPhoto = vi.mocked(actions.checkReportPhoto);
    checkReportPhoto.mockResolvedValue({ ok: true, data: {} });
    const checked = photoItem();
    checked.documents[0] = {
      ...checked.documents[0],
      checked: "stammer",
      seen_correction: 73,
    };
    render(view(checked));
    expect(screen.getByText(/Kontrollerat: Stämmer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Kontrollera igen" }));
    expect(
      screen.getByRole("table", { name: "Tolkningen och registreringen" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rättat" }));
    await waitFor(() =>
      expect(checkReportPhoto).toHaveBeenCalledWith(
        12,
        31,
        "rattat",
        "prod",
        73,
        51,
      ),
    );
    expect(
      await screen.findByText("Dölj säljare och köpare"),
    ).toBeInTheDocument();
  });

  it("for the handler: Stämmer and Rättat log the check and bring the masking, Tolka igen reads it again", async () => {
    const checkReportPhoto = vi.mocked(actions.checkReportPhoto);
    checkReportPhoto.mockResolvedValue({ ok: true, data: {} });
    render(view(photoItem()));
    // one at a time: the buttons wait while a call is out
    const press = async (name: string) => {
      const button = screen.getByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    };
    await press("Stämmer");
    await waitFor(() =>
      expect(checkReportPhoto).toHaveBeenCalledWith(
        12,
        31,
        "stammer",
        "prod",
        undefined,
        51,
      ),
    );
    await press("Rättat");
    await waitFor(() =>
      expect(checkReportPhoto).toHaveBeenCalledWith(
        12,
        31,
        "rattat",
        "prod",
        undefined,
        51,
      ),
    );
    await press("Tolka igen");
    await waitFor(() =>
      expect(actions.reinterpretDocument).toHaveBeenCalledWith(12, 31, "prod"),
    );
  });

  it("lets the handler straighten it, and reads it again only once the angle is saved: it has no masking", () => {
    render(view(photoItem()));
    const straighten = screen.getByRole("button", { name: "Räta" });
    expect(straighten).toBeEnabled();
    fireEvent.click(straighten);
    expect(screen.getByRole("button", { name: "Tolka igen" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Spara vinkeln" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/bekräftar maskningen/)).toBeNull();
  });

  it("before it is taken: no closing, and the take button where the note is", () => {
    render(view(photoItem({ assigned_to: null, state: "ny" }), boss));
    expect(screen.queryByRole("button", { name: "Stämmer" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Jag tar den" }).length).toBe(
      2,
    ); // the header and the note
  });

  it("checked or closed: no buttons", () => {
    render(
      view(
        photoItem({
          state: "klar",
          documents: [doc({ status: "klar", interpretation_status: "klar" })],
        }),
      ),
    );
    expect(screen.queryByRole("button", { name: "Stämmer" })).toBeNull();
    expect(screen.getByText("Ärendet är stängt.")).toBeInTheDocument();
  });
});

describe("WorkView: a sale proposal", () => {
  const proposal = item({
    kind: "kontroll",
    state: "ny",
    assigned_to: null,
    ref_type: "sale_proposal",
    ref_id: 7,
    documents: [],
    report_year: 2025,
  });

  it("links to its own round's status view, not the newest round's", () => {
    render(view(proposal, boss, false, [2026])); // 2026 is the newest round the genebank activated
    expect(screen.getByText(/Avgörs i årsrapportens statusvy/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Öppna statusvyn" }),
    ).toHaveAttribute(
      "href",
      "/stamboken/arsrapport/status/2025?genebank_id=1",
    );
  });

  it("keeps the text without a year", () => {
    render(view({ ...proposal, report_year: null }, boss, false, [2026]));
    expect(screen.getByText(/Avgörs i årsrapportens statusvy/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Öppna statusvyn" })).toBeNull();
  });
});

describe("WorkView: a sale request at genbanksansvarig (#374)", () => {
  const escalated = (decides: boolean) =>
    item({
      kind: "kontroll",
      state: "ny",
      assigned_to: null,
      ref_type: "forsaljningsbegaran",
      documents: [],
      sale_request: {
        id: 7,
        number: "G2-2501",
        name: "Kanel",
        sale_date: "2026-06-01",
        state: "vantar",
        reason: null,
        herd: "G9001",
        holder_name: null,
        created_at: "2026-06-02T10:00:00+00:00",
        escalated: true,
        seller: "G9002",
        why: "Säljaren har inte svarat på 14 dagar.",
        decides,
      },
    });

  it("shows the request, and the answer to the buyer genebank's manager only", () => {
    render(view(escalated(true), boss, false, []));
    expect(screen.getByRole("region", { name: "Registrering" })).toBeVisible();
    expect(
      screen.getByText(/G9001 har köpt G2-2501 Kanel av G9002/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Ta / })).toBeNull();
    cleanup();
    render(view(escalated(false), boss, false, []));
    expect(
      screen.queryByRole("button", { name: "Svara i säljarens ställe" }),
    ).toBeNull();
  });
});

describe("WorkView: a saved certificate of a rabbit in another herd (#374)", () => {
  it("offers no sale card for a colleague's item (#701)", () => {
    const held = {
      id: 7,
      number: "G9002-2501",
      name: "Kanel",
      herd: "G9002",
      waiting: null,
    };
    render(
      view(
        item({
          documents: [
            doc({
              status: "sparad",
              held_elsewhere: held,
              from_colleague: true,
            }),
          ],
        }),
      ),
    );
    expect(screen.queryByRole("heading", { name: "Köpt kanin" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /försäljningsbegäran/ }),
    ).toBeNull();
  });

  it("asks whether a colleague's rabbit is bought once its certificate is saved as wrong (#870)", () => {
    // Köpt kanin in the form saves a wrong certificate first: the sale is asked for afterwards
    render(
      view(
        item({
          documents: [
            doc({
              status: "sparad",
              paper_wrong: true,
              from_colleague: true,
              held_elsewhere: {
                id: 7,
                number: "G9002-2501",
                name: "Kanel",
                herd: "G9002",
                waiting: null,
              },
            }),
          ],
        }),
      ),
    );
    expect(screen.queryByRole("heading", { name: "Köpt kanin" })).toBeNull();
    const ask = screen.getByText("Skicka försäljningsbegäran");
    expect(ask).not.toBeVisible(); // nothing bought is assumed (#701)
    fireEvent.click(screen.getByText("Är kaninen köpt?"));
    expect(ask).toBeVisible();
  });

  it("still asks for the sale beside masking and once done", () => {
    const held = {
      id: 7,
      number: "G9002-2501",
      name: "Kanel",
      herd: "G9002",
      waiting: null,
    };
    for (const status of ["sparad", "klar"] as const) {
      render(
        view(item({ documents: [doc({ status, held_elsewhere: held })] })),
      );
      expect(screen.getByRole("heading", { name: "Köpt kanin" })).toBeVisible();
      expect(
        screen.getByText("G9002-2501 Kanel står i besättning G9002."),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
      ).toBeTruthy();
      // the certificate asks for the rabbit it was saved on (Codex 2026-12-06)
      expect(
        screen.queryByLabelText("Individnummer eller intygsnummer"),
      ).toBeNull();
      cleanup();
    }
    render(view(item()));
    expect(screen.queryByRole("heading", { name: "Köpt kanin" })).toBeNull();
  });

  it("asks whether the seller signed a saved paper, its masking confirmed or not (Jonas 2026-12-27)", () => {
    const held = {
      id: 7,
      number: "G9002-2501",
      name: "Kanel",
      herd: "G9002",
      waiting: null,
    };
    for (const [cert_format, asked] of [
      [null, true],
      ["intyg_b", false], // no box for the seller
      ["digitalt_v2", false],
      ["v1_pdf", false],
    ] as const)
      for (const status of ["sparad", "klar"] as const) {
        const saved = doc({ status, held_elsewhere: held, cert_format });
        render(view(item({ documents: [saved] })));
        expect(
          !!screen.queryByRole("group", {
            name: /^Har säljaren, G9002, undertecknat försäljningen till/,
          }),
        ).toBe(asked);
        cleanup();
      }
  });

  it("says a saved certificate's sale is registered, and asks for no other", () => {
    for (const status of ["sparad", "klar"] as const) {
      const sold = doc({ status, sale_ended: "godkand" });
      render(view(item({ documents: [sold] })));
      expect(screen.getByText("Försäljningen är registrerad.")).toBeVisible();
      expect(screen.queryByText("Visar intyget en försäljning?")).toBeNull();
      cleanup();
    }
    // undone since: the item asks for the sale again
    const sold = doc({ status: "klar", sale_ended: "godkand" });
    const rabbits = [{ document: sold.id, number: "G2-2501", herd: "G2" }];
    const sale_missing = { ...rabbits[0], rabbits };
    render(view(item({ documents: [sold], sale_missing })));
    expect(screen.queryByText("Försäljningen är registrerad.")).toBeNull();
  });

  it("says when the breeder gets no mail about the kit marked as dead (#931)", () => {
    const saved = (detail: object) => [
      {
        id: 9,
        at: "2027-01-02T10:00:00Z",
        kind: "sparad",
        user: null,
        detail: { document: 31, individual: "G1-2511", ...detail },
      },
    ];
    const said = () => screen.queryByText(/har ingen e-postadress/);
    const done = doc({ status: "sparad", individual: "G1-2511" });
    const marked = { marked_dead: 1 };
    const unreached = { ...marked, breeder_unreached: "G1" };
    render(view(item({ documents: [done], events: saved(unreached) })));
    expect(said()).toHaveTextContent(
      "1 unge i kullistan är markerad som död, men besättningen G1 har ingen e-postadress i matrikeln.",
    );
    cleanup();
    render(view(item({ documents: [done], events: saved(marked) })));
    expect(said()).toBeNull();
  });

  it("offers Köpt kanin only where the item may ask for a sale", () => {
    const canBuy = () =>
      (certificateForm.mock.lastCall?.[0] as { canBuy?: boolean }).canBuy;
    const certificate = doc({ status: "ny", individual: null });
    render(view(item({ documents: [certificate] })));
    expect(canBuy()).toBe(true);
    cleanup();
    const form = doc({ id: 32, doc_type: "arsblankett", individual: null });
    render(view(item({ documents: [certificate, form] })));
    expect(canBuy()).toBe(false); // the yearly report reads the item's waiting
  });
});

describe("WorkView: the item's sale requests (#450)", () => {
  it("lets the handler ask for the next certificate while the item waits for its requests", () => {
    const canAsk = () =>
      (certificateForm.mock.lastCall?.[0] as { canAsk?: boolean }).canAsk;
    const certificate = doc({ status: "ny", individual: null });
    const waiting = { state: "vantar_uppfodare" as const };
    render(
      view(
        item({ ...waiting, waits_for_sales: true, documents: [certificate] }),
      ),
    );
    expect(canAsk()).toBe(true);
    cleanup();
    render(view(item({ ...waiting, documents: [certificate] })));
    expect(canAsk()).toBe(false); // it waits for a question's answer
  });

  it("says how a document's sale ended, and lists what Stamboken mailed", () => {
    const done = doc({ status: "avfardad", individual: null });
    render(
      view(
        item({
          documents: [{ ...done, sale_ended: "godkand" }],
          mails: [
            {
              kind: "forsaljning.svar",
              at: "2026-12-06T20:55:00+00:00",
              status: "sent",
              to: "buyer",
              sale: "godkand",
            },
          ],
        }),
      ),
    );
    expect(
      screen.getAllByText("Försäljningen registrerad").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Avfärdat")).toBeNull();
    const mails = screen.getByRole("region", { name: "Mejl från Stamboken" });
    expect(
      within(mails).getByText(
        /Kaninen är registrerad i besättningen · till köparen · skickat/,
      ),
    ).toBeVisible();
    // Its sale stays, so it is not reopened (Codex 2026-12-06); a rejected one is.
    expect(screen.queryByRole("button", { name: "Ångra avfärda" })).toBeNull();
    cleanup();
    // nor is a wrong certificate's sale touched, but it may wait for a corrected one again (#870)
    render(
      view(
        item({
          documents: [{ ...done, sale_ended: "godkand", paper_wrong: true }],
        }),
      ),
    );
    expect(
      screen.getByRole("button", { name: "Ångra avfärda" }),
    ).toBeInTheDocument();
    cleanup();
    render(view(item({ documents: [{ ...done, sale_ended: "avvisad" }] })));
    expect(
      screen.getByRole("button", { name: "Ångra avfärda" }),
    ).toBeInTheDocument();
  });
});

it("shows a sex request's case at the top of the working view (#682)", () => {
  const request = item({
    kind: "kontroll",
    state: "ny",
    assigned_to: null,
    ref_type: "kon",
    documents: [],
    sex_change: {
      before: "female",
      after: "male",
      number: "G1-2401",
      decision: null,
      reason: null,
      name: null,
      moved_to: null,
      may_decide: true,
    },
  });
  render(view(request, boss, false, []));
  expect(screen.getByRole("button", { name: "Godkänn" })).toBeInTheDocument();
});

it("shows a sold kit and its buyer in the certificate case", () => {
  const kit = item({
    kind: "upload",
    herd: "G9001",
    documents: [doc({ doc_type: "intyg" })],
    ref_data: {
      vantande_unge: {
        number: "G9001-2511",
        year: 2025,
        answer: "sald",
        buyer_herd: "G9002",
        sold_on: "2025-10-12",
      },
    },
  });
  render(view(kit, boss, false, [2025]));
  expect(
    screen.getByText(
      /G9001-2511 · Årsrapport 2025 · Såld · Köparens besättning: G9002 · Såld den 12 oktober 2025/,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/Köpt av G9001/)).toBeNull();
});

describe("WorkView: a bought rabbit's sent photos (S7)", () => {
  it("shows the purchase beside an ordinary upload, which the queue works on", () => {
    const sent = item({
      kind: "upload",
      state: "ny",
      assigned_to: null,
      herd: "G9001",
      documents: [doc({ doc_type: "intyg", status: "ny" })],
      ref_data: {
        number: "G9002-2511",
        from_herd: "G9002",
        date: "2025-05-14",
      },
    });
    render(view(sent, boss, false, [2026]));
    expect(
      screen.getByText(/G9001 köpte G9002-2511 av G9002 den 14 maj 2025/),
    ).toBeTruthy();
    expect(screen.queryByText(/Ärendet gäller/)).toBeNull();
    expect(screen.queryByText(/Anmält köp/)).toBeNull();
  });
});

describe("WorkView: a purchase notice (4a Task 5)", () => {
  const notice = item({
    kind: "kontroll",
    state: "ny",
    assigned_to: null,
    ref_type: "kopanmalan",
    ref_id: null,
    documents: [],
    rabbit_number: "G9002-2501",
    report_year: null,
    ref_data: {
      number: "G9002-2501",
      from_herd: "G9002",
      date: "2025-05-14",
      individual_id: 70,
    },
  });

  it("shows its fields in the main column, and opens the rabbit's sale filled in", () => {
    render(view(notice, boss, false, [2026]));
    const main = screen.getByRole("region", { name: "Fotot" });
    const facts = within(main)
      .getAllByRole("term")
      .map((dt) => `${dt.textContent}: ${dt.nextElementSibling?.textContent}`);
    expect(facts).toEqual([
      "Kanin: G9002-2501",
      "Säljare: G9002",
      "Köpare: G9001",
      "Datum: 14 maj 2025",
    ]);
    expect(within(main).queryByText("Ärendet har inga dokument.")).toBeNull();
    expect(
      within(main).getByRole("link", { name: "Registrera försäljningen" }),
    ).toHaveAttribute(
      "href",
      "/stamboken/individ/G9002-2501?salj=1&till=G9001&datum=2025-05-14&miljo=prod",
    );
    expect(screen.queryByRole("link", { name: "Öppna statusvyn" })).toBeNull();
  });

  it("offers a helper no sale, which is genbanksansvarig's (#697)", () => {
    for (const report_year of [null, 2025]) {
      render(view({ ...notice, report_year }, helper, false, [2026]));
      expect(screen.getByText(/Genbanksansvarig registrerar/)).toBeTruthy();
      expect(
        screen.queryByRole("link", { name: "Registrera försäljningen" }),
      ).toBeNull();
      expect(
        screen.queryByRole("link", { name: "Öppna statusvyn" }),
      ).toBeNull();
      cleanup();
    }
  });

  it("says a sale registered at once was registered, not a request ended (Jonas 2026-12-08)", () => {
    const at = "2026-12-08T10:00:00Z";
    const events = [
      {
        id: 1,
        at,
        kind: "forsaljning",
        user: null,
        detail: { direct: true, seller: "GX1", number: "G2-2501" },
      },
      {
        id: 2,
        at,
        kind: "forsaljning_slut",
        user: null,
        detail: {
          direct: true,
          state: "godkand",
          note: "Genbanksansvarig registrerade försäljningen direkt.",
        },
      },
      {
        id: 3,
        at,
        kind: "forsaljning_slut",
        user: null,
        detail: {
          state: "avvisad",
          note: "Säljaren har avvisat försäljningen.",
        },
      },
    ];
    render(view(item({ events }), boss));
    expect(
      screen.getByText(
        /· Genbanksansvarig registrerade försäljningen direkt\.$/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Försäljningsbegäran avslutad: Säljaren har avvisat/),
    ).toBeTruthy();
    expect(
      screen.queryByText(/Försäljningsbegäran avslutad: Genbanksansvarig/),
    ).toBeNull();
  });

  it("says in the history that the handler saw the seller's signature (#734)", () => {
    const event = {
      id: 1,
      at: "2026-12-27T10:00:00Z",
      kind: "forsaljning",
      user: null,
      detail: {
        direct: true,
        signed: true,
        seller: "G2",
        number: "G2-2501",
      },
    };
    render(view(item({ events: [event] }), boss));
    expect(
      screen.getByText(
        /direkt från G2: G2-2501\. Handläggaren angav att säljaren har undertecknat försäljningen på intyget/,
      ),
    ).toBeTruthy();
  });

  it("names the link that sent it in the history", () => {
    const event = {
      id: 1,
      at: "2026-01-10T11:00:00+00:00",
      kind: "inkommen",
      user: null,
      detail: { via: "länk G9001/2025" },
    };
    render(view({ ...notice, events: [event] }, boss, false, [2026]));
    expect(screen.getByText(/Inkommet via länk G9001\/2025/)).toBeTruthy();
    // and as its sender: a notice has no sender account
    const sender = screen.getByText("Inskickat av").nextElementSibling;
    expect(sender?.textContent).toBe("länk G9001/2025");
    cleanup();
    const byAccount = {
      ...event,
      user: { id: 9, name: "Ägare Ett" },
      detail: {},
    };
    render(view({ ...notice, events: [byAccount] }, boss, false, [2026]));
    expect(
      screen.getByText("Inskickat av").nextElementSibling?.textContent,
    ).toBe("Ägare Ett");
  });

  it("shows a forwarded mail's original sender, and who forwarded it also in the history", () => {
    const arrival = {
      id: 1,
      at: "2026-01-10T11:00:00+00:00",
      kind: "inkommen",
      user: { id: 7, name: "Handläggare" },
      detail: { forwarded: true },
    };
    const mail = {
      ...notice,
      kind: "mail" as const,
      ref_type: null,
      ref_data: null,
      sender: null,
      sender_address: "medlem@example.org",
      events: [arrival],
    };
    render(view(mail, boss, false, [2026]));
    expect(
      screen.getByText("Inskickat av").nextElementSibling?.textContent,
    ).toBe("medlem@example.orgVidarebefordrat av Handläggare");
    expect(screen.getByText(/Inkommet, vidarebefordrat/)).toBeTruthy();
  });

  it("names the personal link by its herd for a photo that has no sender account", () => {
    render(
      view(
        { ...notice, ref_type: "individual", herd: "M9202", sender: null },
        boss,
        false,
        [2026],
      ),
    );
    expect(
      screen.getByText("Inskickat av").nextElementSibling?.textContent,
    ).toBe("Länken för besättning M9202");
  });

  it("shows a photo sent with it, and nothing to work on from it in the queue", () => {
    render(
      view(
        { ...notice, documents: [doc({ doc_type: "bevis", status: "ny" })] },
        boss,
        false,
        [2026],
      ),
    );
    expect(screen.getByRole("heading", { name: "Anmält köp" })).toBeTruthy();
    expect(screen.queryByText(/Ärendet gäller kopanmalan/)).toBeNull();
    expect(screen.queryByText("Försäljning")).toBeNull(); // the queue's sale panel
  });

  it("lets its handler look at the photo and dismiss it, never retype or read it", () => {
    const photo = doc({
      doc_type: "intyg",
      status: "ny",
      individual: null,
      interpretation_status: "klar",
    });
    const taken = { ...notice, state: "tagen" as const, assigned_to: me };
    render(view({ ...taken, documents: [photo] }, helper, false, [2026]));
    expect(screen.getByRole("button", { name: "Avfärda" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vrid" })).toBeTruthy();
    expect(screen.queryByLabelText("Typ")).toBeNull();
    expect(screen.queryByLabelText("Format")).toBeNull();
    expect(screen.queryByRole("button", { name: "Tolka igen" })).toBeNull();
    cleanup(); // the same photo in an upload offers them
    render(view(item({ documents: [photo] }), helper));
    expect(screen.getByLabelText("Typ")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tolka igen" })).toBeTruthy();
  });

  it("links to the status view when a pending sale matches it", () => {
    render(view({ ...notice, report_year: 2025 }, boss, false, [2026]));
    expect(
      screen.getByRole("link", { name: "Öppna statusvyn" }),
    ).toHaveAttribute(
      "href",
      "/stamboken/arsrapport/status/2025?genebank_id=1",
    );
  });
});

describe("the registration on a finished certificate", () => {
  const registration = {
    individual_id: 7,
    values: {
      number: "G9001-2512",
      position: 2,
      breeding_id: 4,
      bunny_id: 4,
      litter_size: 2,
      litter_size6w: 2,
      name: null,
      sex: "male",
      color: "svart",
      color_note: null,
      eye_color: null,
      claw_color: null,
      belly_color: null,
      hair_notes: null,
      rex: false,
      certificate_type: "paper" as const,
      paper_number: "G9001-2512",
      paper_certificate: "SYN-123",
    },
  };
  const finished = { ...doc({ status: "klar" }), registration };
  it("offers both actions to the assigned handler, including on a closed item", async () => {
    const { rerender } = render(
      view(item({ state: "klar", documents: [finished] })),
    );
    expect(screen.getByRole("button", { name: "Rätta" })).toBeEnabled();
    await clickInAct("Ångra");
    expect(screen.getByRole("dialog")).toHaveTextContent("G9001-2512");
    expect(actions.undoDocument).not.toHaveBeenCalled();
    actions.undoDocument.mockResolvedValue(ok(doc({ status: "ny" })));
    await clickInAct("Ångra");
    rerender(view(item({ documents: [doc({ status: "ny" })] })));
    expect(
      screen.getByText("Registreringen av G9001-2512 är ångrad."),
    ).toBeVisible();
    expect(actions.undoDocument).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        id: 31,
        individual_id: 7,
        number: "G9001-2512",
      }),
      "prod",
    );
  });
  it("asks the manager for the reason as soon as the undo opens", async () => {
    vi.mocked(getReceiptRegistration).mockResolvedValueOnce({
      can_undo: true,
      can_correct: true,
      needs_reason: true,
      blocked: null,
      until: null,
      values: registration.values,
    });
    render(
      view(
        item({ assigned_to: { ...me, id: boss.id }, documents: [finished] }),
        boss,
      ),
    );
    await clickInAct("Ångra");
    expect(getReceiptRegistration).toHaveBeenCalledWith(7, "prod");
    expect(
      within(screen.getByRole("dialog")).getByLabelText(/^Anledning/),
    ).toBeVisible();
    expect(actions.undoDocument).not.toHaveBeenCalled();
  });
  it("does not ask about a rabbit the document left while the status loaded", async () => {
    let answer = (_: Awaited<ReturnType<typeof getReceiptRegistration>>) => {};
    vi.mocked(getReceiptRegistration).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { rerender } = render(view(item({ documents: [finished] })));
    await clickInAct("Ångra");
    const other = {
      ...finished,
      registration: {
        individual_id: 8,
        values: { ...registration.values, number: "G9001-2513" },
      },
    };
    rerender(view(item({ documents: [other] })));
    await act(async () =>
      answer({
        can_undo: true,
        can_correct: true,
        needs_reason: false,
        blocked: null,
        until: null,
        values: registration.values,
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await clickInAct("Ångra");
    expect(screen.getByRole("dialog")).toHaveTextContent("G9001-2513");
  });
  it("says so when the registration cannot be read for an undo", async () => {
    vi.mocked(getReceiptRegistration).mockRejectedValueOnce(new Error("503"));
    render(view(item({ documents: [finished] })));
    await clickInAct("Ångra");
    expect(
      screen.getByText("Registreringen kunde inte hämtas. Försök igen."),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("passes the registration's reason requirement to the manager's correction form", async () => {
    vi.mocked(getReceiptRegistration).mockResolvedValueOnce({
      can_undo: true,
      can_correct: true,
      needs_reason: true,
      blocked: null,
      until: null,
      values: registration.values,
    });
    render(
      view(
        item({ assigned_to: { ...me, id: boss.id }, documents: [finished] }),
        boss,
      ),
    );
    await clickInAct("Rätta");
    expect(getReceiptRegistration).toHaveBeenCalledWith(7, "prod");
    expect(certificateForm).toHaveBeenCalledWith(
      expect.objectContaining({
        correct: expect.objectContaining({ needsReason: true }),
      }),
      undefined,
    );
  });
  it.each(["klar", "sparad"] as const)(
    "opens both registration actions beside the photo of a %s document",
    async (status) => {
      const saved = { ...finished, status };
      render(
        view(
          item({
            state: status === "klar" ? "klar" : "tagen",
            documents: [saved],
          }),
        ),
      );
      expect(screen.getByRole("button", { name: "Ångra" })).toBeEnabled();
      await clickInAct("Rätta");
      expect(certificateForm).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: 12,
          doc: saved,
          correct: expect.objectContaining({
            individualId: 7,
            values: registration.values,
            needsReason: false,
          }),
        }),
        undefined,
      );
      expect(screen.getByTestId("rotation")).toBeVisible();
    },
  );
  it.each([
    item({ assigned_to: other, documents: [finished] }),
    item({ documents: [doc({ status: "klar" })] }),
    item({ documents: [{ ...finished, status: "avfardad" }] }),
  ])(
    "hides both actions without a correctable finished registration held by this handler",
    (i) => {
      render(view(i));
      for (const name of ["Ångra", "Rätta"])
        expect(screen.queryByRole("button", { name })).toBeNull();
    },
  );
});

describe("WorkView: a done proof with one rabbit (#507)", () => {
  const proof = doc({
    doc_type: "bevis",
    status: "klar",
    individual: "G1-2111",
    herd_tracking_id: 5,
    first_sale: { herd: "G2", date: "2026-12-16" },
  });

  it("offers one more rabbit in the done view while the handler may save", () => {
    oneMoreRabbit.mockClear();
    render(view(item({ documents: [proof] })));
    expect(oneMoreRabbit).toHaveBeenCalledWith(
      expect.objectContaining({ doc: proof }),
      undefined,
    );
  });

  it("does not while someone else holds the item", () => {
    oneMoreRabbit.mockClear();
    render(view(item({ assigned_to: other, documents: [proof] })));
    expect(oneMoreRabbit).not.toHaveBeenCalled();
  });
});

describe("WorkView: Flytta till (#506)", () => {
  it("offers the server's moves also to a helper of the other genebank only", () => {
    const move_to = [{ id: 2, name: "mellerud", loses: false }];
    render(
      view(item({ state: "ny", assigned_to: null, move_to }), helper, true),
    );
    expect(
      screen.getByRole("button", { name: "Flytta till mellerud" }),
    ).toBeInTheDocument();
  });
});

describe("WorkView: Fler åtgärder and the tooltips (#599)", () => {
  const more = () =>
    screen.getByText("Fler åtgärder").closest("details") as HTMLElement;

  it("keeps the state actions under Fler åtgärder, each with its explanation", () => {
    render(
      view(
        item({
          documents: [doc({ status: "klar" })],
          genebank_name: "gotlandskanin",
          genebank_managers: ["Per Provberg"],
        }),
      ),
    );
    const group = within(more());
    for (const name of [
      "Lämna till Per Provberg, genbanksansvarig gotlandskanin",
      "Väntar på förälder",
      "Väntar på komplettering",
      "Dubblett",
      "Skräp",
    ]) {
      expect(group.getByRole("button", { name })).toBeInTheDocument();
      expect(
        group.getByRole("button", { name: `Vad gör ${name}?` }),
      ).toBeInTheDocument();
    }
    expect(
      group.getByRole("button", {
        name: "Vad gör Skräp?",
      }),
    ).toHaveAccessibleDescription(
      "Ärendet stängs utan att något sparas, till exempel reklam eller ett tomt mejl. Avsändaren får inget mejl.",
    );
    // Klar stays outside the group
    const klar = screen.getByRole("button", { name: "Stäng ärendet" });
    expect(more().contains(klar)).toBe(false);
  });

  it("keeps the mail form at another photo, and starts it anew when the case has another genebank (#773)", () => {
    const at = (genebank_id: number) =>
      view(item({ genebank_id, documents: [doc(), doc({ id: 32 })] }));
    const { rerender } = render(at(1));
    const form = screen.getByTestId("ask"); // what it sends just now is not lost
    fireEvent.click(screen.getByRole("button", { name: /^2\. / }));
    expect(screen.getByTestId("ask")).toBe(form);
    rerender(at(2)); // its managers are others: AskBreeder looks at its draft again
    expect(screen.getByTestId("ask")).not.toBe(form);
  });

  it("says no mail goes out when the sender cannot be mailed (Codex 2026-12-20)", () => {
    const tip = () =>
      within(more()).getByRole("button", {
        name: "Vad gör Väntar på komplettering?",
      });
    const { unmount } = render(view(item({ reply_to: "Per Provberg" })));
    expect(tip()).toHaveAccessibleDescription(
      "Avsändaren får ett mejl med det du skriver om vad som saknas. Ärendet väntar på svaret.",
    );
    unmount();
    render(view(item({ reply_to: null })));
    expect(tip()).toHaveAccessibleDescription(
      "Ärendet väntar på att avsändaren skickar det som saknas. Inget mejl går ut: avsändaren kan inte nås med mejl.",
    );
  });

  it("hides the sender's name in the state from Tyck till", () => {
    render(
      view(
        item({
          state: "vantar_uppfodare",
          sender: { id: 5, name: "Per Provberg" },
          waiting_on: { to: "avsandaren", herd: null },
        }),
      ),
    );
    expect(
      screen.getByText("Väntar på svar från Per Provberg"),
    ).toHaveAttribute("data-tyck-till", "dolj");
  });

  it("keeps Öppna igen in view, with its explanation", () => {
    render(view(item({ state: "klar" }), boss));
    expect(screen.queryByText("Fler åtgärder")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Vad gör Öppna igen?" }),
    ).toHaveAccessibleDescription(
      "Ärendet öppnas igen och blir ditt. Historiken visar att det öppnades.",
    );
  });
});

describe("WorkView: Stäng ärendet and Klart när (#599)", () => {
  const finish = () => screen.getByRole("button", { name: "Stäng ärendet" });

  it("is disabled with what is left, tied to the button", () => {
    render(view(item({ documents: [doc({ status: "ny" })] })));
    expect(finish()).toBeDisabled();
    expect(finish()).toHaveAccessibleDescription(
      "Kvar: spara kaninen, lägg bilden på kaninens sida.",
    );
    expect(finish()).toHaveClass("sb-btn-secondary");
  });

  it("waits for a sale request's answer, and leaves Stäng utan försäljning unlocked (Codex 2026-12-20)", () => {
    const { unmount } = render(
      view(item({ documents: [doc({ status: "klar" })], sales_waiting: true })),
    );
    expect(finish()).toBeDisabled();
    expect(finish()).toHaveAccessibleDescription(
      "Kvar: svaret på försäljningsbegäran.",
    );
    unmount();
    render(
      view(
        item({
          documents: [doc({ status: "klar" })],
          sale_missing: {
            document: 31,
            number: "G9002-2512",
            herd: "G9002",
            rabbits: [{ document: 31, number: "G9002-2512", herd: "G9002" }],
          },
        }),
      ),
    );
    expect(
      screen.getByRole("button", { name: "Stäng utan försäljning" }),
    ).toBeEnabled();
    expect(screen.queryByText(/^Allt är gjort\./)).toBeNull();
  });

  it("waits for a request before Stäng utan försäljning, when both hold (Codex 2026-12-20)", () => {
    render(
      view(
        item({
          documents: [doc({ status: "klar" })],
          sales_waiting: true,
          sale_missing: {
            document: 31,
            number: "G9002-2512",
            herd: "G9002",
            rabbits: [{ document: 31, number: "G9002-2512", herd: "G9002" }],
          },
        }),
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Stäng utan försäljning" }),
    ).toBeNull();
    expect(finish()).toBeDisabled();
    expect(finish()).toHaveAccessibleDescription(
      "Kvar: svaret på försäljningsbegäran.",
    );
  });

  it("shows one step for a certificate done without a copy", () => {
    render(
      view(item({ documents: [doc({ status: "klar", has_copy: false })] })),
    );
    const list = screen.getByText("Klart när").parentElement as HTMLElement;
    expect(list).toHaveTextContent("✓ Inlagt (gjort)");
    expect(list).not.toHaveTextContent("Bilden ligger på kaninens sida");
  });

  it("numbers the documents and names each step left", () => {
    render(
      view(
        item({
          documents: [
            doc({ id: 31, status: "sparad" }),
            doc({ id: 32, status: "ny", doc_type: "bevis" }),
          ],
        }),
      ),
    );
    expect(finish()).toHaveAccessibleDescription(
      "Kvar: dokument 1: lägg bilden på kaninens sida, dokument 2: lägg in dokumentet.",
    );
  });

  it("is enabled and says all is done when nothing is left", () => {
    render(view(item({ documents: [doc({ status: "klar" })] })));
    expect(finish()).toBeEnabled();
    expect(finish()).toHaveAccessibleDescription(
      "Allt är gjort. När du stänger ärendet får den som skickade in besked, om hen inte redan har fått det.",
    );
    expect(finish()).not.toHaveClass("sb-btn-secondary");
  });

  it("lists the steps of Klart när with done and left for a screen reader", () => {
    const { unmount } = render(
      view(item({ documents: [doc({ status: "sparad" })] })),
    );
    const list = screen.getByText("Klart när").parentElement as HTMLElement;
    expect(list).toHaveTextContent(
      "✓ Kaninen är sparad (gjort)Bilden ligger på kaninens sida (kvar)",
    );
    unmount();
    render(
      view(item({ documents: [doc({ status: "klar", has_copy: true })] })),
    );
    expect(
      screen.getByText("Klart när").parentElement as HTMLElement,
    ).toHaveTextContent(
      "✓ Kaninen är sparad (gjort)✓ Bilden ligger på kaninens sida (gjort)",
    );
  });

  it("says the copy is on the rabbit and what to press, only when nothing else is left", () => {
    const done = doc({ status: "klar", has_copy: true });
    const { unmount } = render(view(item({ documents: [done] })));
    expect(
      screen.getByText(
        /Allt är gjort\. Stäng ärendet med knappen under Klart när\./,
      ),
    ).toBeInTheDocument();
    unmount();
    render(view(item({ documents: [done, doc({ id: 32, status: "ny" })] })));
    expect(screen.queryByText(/med knappen under Klart när/)).toBeNull();
  });

  it("finishes a message a reply brought documents to as any item (Opus 2026-12-20)", () => {
    render(
      view(item({ kind: "meddelande", documents: [doc({ status: "klar" })] })),
    );
    expect(finish()).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Besvarat" })).toBeNull();
  });

  it("is not offered on someone else's item", () => {
    render(
      view(item({ assigned_to: other, documents: [doc({ status: "klar" })] })),
    );
    expect(screen.queryByRole("button", { name: "Stäng ärendet" })).toBeNull();
    expect(screen.queryByText("Klart när")).toBeNull();
  });
});

describe("WorkView: Varför? (#402)", () => {
  const open = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    return screen.getByRole("textbox", { name: "Varför? (frivilligt)" });
  };

  const submit = () =>
    act(async () => {
      fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    });

  it("keeps the typed reason when the server fails, and sends it", async () => {
    actions.changeState.mockResolvedValue({
      ok: false,
      problem: { detail: "Det gick inte att nå servern. Försök igen." },
    });
    render(view(item({})));
    fireEvent.change(open("Lämna till genbanksansvarig"), {
      target: { value: "Vet inte uppfödaren" },
    });
    await submit();
    expect(actions.changeState).toHaveBeenCalledWith(
      expect.anything(),
      "hos_genbanksansvarig",
      expect.anything(),
      { note: "Vet inte uppfödaren" },
    );
    expect(
      screen.getByRole("textbox", { name: "Varför? (frivilligt)" }),
    ).toHaveValue("Vet inte uppfödaren");
  });

  it("may be left empty", async () => {
    actions.changeState.mockResolvedValue({ ok: true, data: {} });
    render(view(item({})));
    open("Skräp");
    await submit();
    expect(actions.changeState).toHaveBeenCalledWith(
      expect.anything(),
      "skrap",
      expect.anything(),
      { note: "" },
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("WorkView: turned after the reading (#726)", () => {
  const NOTICE = /Fotot är vridet efter tolkningen/;
  const read = (changes: Partial<InboxDocument> = {}) =>
    doc({
      status: "ny",
      individual: null,
      interpretation_status: "klar",
      turned_since_reading: true,
      ...changes,
    });
  const buttons = () => screen.queryAllByRole("button", { name: "Tolka igen" });

  it("says so by the photo, with the page's only Tolka igen", async () => {
    actions.reinterpretDocument.mockResolvedValue({ ok: true, data: {} });
    render(view(item({ documents: [read()] })));
    const notice = screen.getByText(NOTICE);
    expect(notice).toHaveTextContent("Det du har fyllt i men inte sparat");
    expect(buttons()).toHaveLength(1);
    expect(notice).toContainElement(buttons()[0]);
    expect(actions.reinterpretDocument).not.toHaveBeenCalled();
    fireEvent.click(buttons()[0]);
    await waitFor(() =>
      expect(actions.reinterpretDocument).toHaveBeenCalledWith(12, 31, "prod"),
    );
  });

  it("is silent about a photo not turned, with Tolka igen where it was", () => {
    render(view(item({ documents: [read({ turned_since_reading: false })] })));
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(buttons()).toHaveLength(1);
  });

  it.each([
    ["a saved certificate", item({ documents: [read({ status: "sparad" })] })],
    [
      "a purchase notice",
      item({ ref_type: "kopanmalan", documents: [read()] }),
    ],
    [
      "an item someone else has",
      item({ assigned_to: other, documents: [read()] }),
    ],
  ])("is silent for %s", (_name, shown) => {
    render(view(shown));
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(buttons()).toHaveLength(0);
  });

  it("says so for a new attachment on a registered report item", () => {
    render(
      view(
        item({
          kind: "kontroll",
          ref_type: "individual",
          ref_id: 51,
          registered: { paper_number: "G9001-2511", name: "Kulla" },
          documents: [read()],
        }),
      ),
    );
    expect(buttons()).toHaveLength(1);
    expect(screen.getByText(NOTICE)).toContainElement(buttons()[0]);
  });

  it("says so for a report photo, without a word on typed fields", () => {
    render(
      view(
        item({
          kind: "kontroll",
          ref_type: "individual",
          ref_id: 51,
          registered: { paper_number: "G9001-2511", name: "Kulla" },
          documents: [read({ status: "sparad" })],
        }),
      ),
    );
    const notice = screen.getByText(NOTICE);
    expect(notice).not.toHaveTextContent("Det du har fyllt i");
    expect(buttons()).toHaveLength(1);
    expect(notice).toContainElement(buttons()[0]);
  });
});

describe("WorkView: the rabbit shows another copy (#859)", () => {
  const otherCase = { item_id: 77, document_id: 88 };
  const done = (shown_copy: InboxDocument["shown_copy"]) =>
    doc({ status: "klar", has_copy: true, mask_rects: [], shown_copy });
  const redo = () =>
    fireEvent.click(screen.getByRole("button", { name: "Gör om maskningen" }));
  const open = (documents: InboxDocument[]) =>
    render(view(item({ state: "klar", assigned_to: other, documents }), boss));

  it("says so with a link, both on the finished document and when redoing it", () => {
    open([done(otherCase)]);
    for (const step of [() => {}, redo]) {
      step();
      expect(screen.getByText(/har en nyare kopia/)).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Öppna ärende 77" }),
      ).toHaveAttribute("href", "/stamboken/inkorg/77");
      expect(screen.queryByText(/pappersintyget ligger på kaninen/)).toBeNull();
      // nothing on the case says this copy is the one on the rabbit
      expect(document.body).not.toHaveTextContent(/Kopian på kaninen/);
      expect(document.body).not.toHaveTextContent(/Bilden ligger på kaninens/);
    }
    expect(
      screen.getByRole("button", { name: "Bekräfta maskningen" }),
    ).toBeInTheDocument();
  });

  it("stays on the document after the confirmation", async () => {
    actions.confirmMask.mockResolvedValue(ok(done(otherCase)));
    open([done(otherCase), doc({ id: 32, status: "ny", individual: null })]);
    fireEvent.click(screen.getByRole("button", { name: /^1\. Intyg/ }));
    redo();
    fireEvent.click(screen.getByRole("checkbox", { name: /Fotot visar inga/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Bekräfta maskningen" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Gör om maskningen" }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/har en nyare kopia/)).toBeInTheDocument();
  });

  it("offers the other document of the same case", () => {
    open(
      [done({ item_id: 12, document_id: 32 }), done(null)].map((d, i) => ({
        ...d,
        id: 31 + i,
      })),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Visa dokumentet med den kopian",
      }),
    );
    expect(screen.queryByText(/har en nyare kopia/)).toBeNull();
    expect(
      screen.getByText(/pappersintyget ligger på kaninen/),
    ).toBeInTheDocument();
  });

  it("keeps the old texts for the copy the rabbit shows", () => {
    open([done(null)]);
    expect(
      screen.getByText(/pappersintyget ligger på kaninen/),
    ).toBeInTheDocument();
    redo();
    expect(screen.getByText(/Kopian på kaninen ersätts/)).toBeInTheDocument();
    expect(screen.queryByText(/har en nyare kopia/)).toBeNull();
  });

  it("claims nothing about the rabbit on the way to removing the copy", async () => {
    const answer = ok(doc({ status: "avfardad" }));
    actions.removeCopy.mockResolvedValue({
      ...answer,
      data: { ...answer.data, now_shown: otherCase },
    });
    open([done(otherCase)]);
    redo();
    fireEvent.change(screen.getByLabelText("Format"), {
      target: { value: "v1_pdf" },
    });
    const claim =
      /ligger på kaninen|från kaninsidan|Kopia lagd på|borttagen från/;
    expect(document.body).not.toHaveTextContent(claim);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kopian" }));
    expect(document.body).not.toHaveTextContent(claim);
    fireEvent.click(screen.getByRole("button", { name: "Ja, ta bort kopian" }));
    expect(await screen.findByText("Kopian är borttagen.")).toBeInTheDocument();
  });

  it("says that confirming a reopened document changes the shown copy", () => {
    open([
      doc({
        has_copy: true,
        mask_rects: [],
        shown_copy: { ...otherCase, replaced_on_confirm: true },
      }),
    ]);
    expect(screen.getByText(/visar nu en annan kopia/)).toBeInTheDocument();
    expect(screen.queryByText(/har en nyare kopia/)).toBeNull();
    expect(
      screen.getByRole("link", { name: "Öppna ärende 77" }),
    ).toBeInTheDocument();
  });

  it("says so also while a report photo is compared again", () => {
    render(
      view(
        item({
          ref_type: "individual",
          kind: "kontroll",
          assigned_to: other,
          registered: { paper_number: "G9001-2511", name: "Kulla" },
          documents: [{ ...done(otherCase), checked: null }],
        }),
        boss,
      ),
    );
    expect(screen.getByText(/har en nyare kopia/)).toBeInTheDocument();
  });
});

describe("WorkView: what the sender wrote of a purchase (#911)", () => {
  const upload = (extra: Partial<InboxDetail>) =>
    item({
      kind: "upload",
      herd: "G9001",
      ref_data: { number: "100533", from_herd: "G9002", date: "2026-05-14" },
      documents: [
        doc({
          proposal: {
            fields: {},
            checks: [],
            sale: {
              buyer_herd: { herd: "G9004", found: true },
              buyer: null,
              date: "2026-06-01",
              seller_herd: null,
              checks: [],
            },
          },
        }),
      ],
      ...extra,
    });

  const rows = () =>
    Array.from(
      screen.getByText("Insändaren skrev:").parentElement!.parentElement!
        .children,
    ).map((row) => row.textContent);
  const holder = (extra = {}) => ({
    number: "G9002-2511",
    herd: "G9003",
    since: "2025-08-22",
    certificate_number: true,
    askable: true,
    ...extra,
  });

  it("puts each source on its own line", () => {
    render(view(upload({ purchase_holder: holder() })));
    expect(rows()).toEqual([
      "Insändaren skrev: G9001 köpte 100533 av G9002 den 14 maj 2026.",
      "Stamboken: G9003 har kaninen sedan 22 augusti 2025. Numret är intygsnumret. Kaninen är G9002-2511.",
      "Intyget: bildtolkningen läste köpare G9004, datum 1 juni 2026. Jämför med fotot.",
      "Nästa steg: G9003 ska bekräfta försäljningen, inte G9002.",
    ]);
  });

  it("says when the paper shows the sale to today's holder, and who decides", () => {
    render(
      view(
        upload({
          purchase_holder: holder({
            herd: "G9004",
            since: "2026-06-01",
            certificate_number: false,
            askable: false,
          }),
        }),
      ),
    );
    expect(rows().slice(1)).toEqual([
      "Stamboken: G9004 har kaninen sedan 1 juni 2026.",
      "Intyget: visar försäljningen till G9004, inte den till G9001.",
      "Nästa steg: genbanksansvarig avgör försäljningen.",
    ]);
  });

  it.each([
    ["2025-08-22", "sedan 22 augusti 2025."],
    [null, "genbanken."],
  ])(
    "says that the rabbit is sold outside the genebank (since %s)",
    (since, end) => {
      render(
        view(
          upload({
            documents: [doc()],
            purchase_holder: holder({
              herd: "GX1",
              since,
              certificate_number: false,
              askable: false,
            }),
          }),
        ),
      );
      expect(rows()[1]).toBe(
        since
          ? `Stamboken: kaninen är såld utanför genbanken ${end}`
          : "Stamboken: kaninen är såld utanför genbanken.",
      );
    },
  );

  it("shows only the sender's line when all agrees", () => {
    render(view(upload({ purchase_holder: null, documents: [doc()] })));
    expect(rows()).toHaveLength(1);
  });

  it.each([
    [false, "Försäljningen till G9001 väntar på svar från G9002."],
    [true, "Försäljningen till G9001 väntar på svar från genbanksansvarig."],
  ])(
    "does not ask for a sale that waits for its answer (escalated: %s)",
    (escalated, said) => {
      render(
        view(
          item({
            herd: "G9001",
            state: "vantar_uppfodare",
            documents: [
              doc({
                id: 31,
                status: "klar",
                individual: "G9002-2501",
                held_elsewhere: {
                  id: 1,
                  number: "G9002-2501",
                  name: null,
                  herd: "G9002",
                  decides: false,
                  waiting: {
                    id: 5,
                    herd: "G9002",
                    escalated,
                    from_item: true,
                    undated: false,
                    request: null,
                    item: null,
                  },
                },
              }),
            ],
            sale_missing: {
              document: 31,
              number: "G9002-2501",
              herd: "G9002",
              rabbits: [{ document: 31, number: "G9002-2501", herd: "G9002" }],
            },
          }),
        ),
      );
      expect(document.body.textContent).toContain(said);
      expect(document.body.textContent).not.toContain(
        "Registrera försäljningen till G9001 innan",
      );
    },
  );
});
