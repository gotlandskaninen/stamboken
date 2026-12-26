import "@testing-library/jest-dom/vitest";
import "@/i18n";
import i18n from "i18next";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeProvider } from "@/lib/mode-context";
import { OtherCases } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/OtherCases";
import {
  MaybeReplies,
  RabbitLinks,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailFacts";
import { RabbitCards } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/RabbitCards";
import { ReconcileTable } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ReconcileTable";
import {
  cardNumbers,
  type InboxDetail,
  type InboxDocument,
  type OtherCases as Cases,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const { rabbitCard, searchRabbits } = vi.hoisted(() => ({
  rabbitCard: vi.fn(),
  searchRabbits: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  rabbitCard,
  searchRabbits,
}));

vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ data: undefined, isFetching: false }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const helper = { id: 1, is_admin: false, is_manager: [] };
const manager = { id: 1, is_admin: false, is_manager: [1] };
const cases: Cases = {
  open: [
    {
      id: 41,
      state: "vantar_uppfodare",
      assigned_to: { id: 2, name: "Test Hjälpare" },
      same: "person",
    },
    { id: 42, state: "ny", assigned_to: null, same: "herd" },
  ],
  open_total: 12,
  closed_total: 5,
  closed: [{ id: 7, state: "klar", assigned_to: null, same: "address" }],
  herd_open: 1,
};
const item = (other_cases: Cases | null) =>
  ({ herd: "G9001", genebank_id: 1, other_cases }) as InboxDetail;

describe("Fler ärenden (#404)", () => {
  it("says what each case shares, its state and handler, in new tabs", () => {
    render(<OtherCases item={item(cases)} user={helper} />);
    expect(
      screen.getByText("Fler ärenden: 12 öppna, 5 stängda"),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", {
      name: "Ärende 41",
      hidden: true,
    });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.closest("li")).toHaveTextContent(
      "Ärende 41 · Väntar på svar · hos Test Hjälpare · samma person",
    );
    expect(screen.getByText("och 10 till")).toBeInTheDocument();
    expect(screen.getByText("och 4 äldre stängda")).toBeInTheDocument();
    expect(
      screen.queryByText("Tilldela alla öppna ärenden i besättningen"),
    ).toBeNull(); // a helper may not assign
  });

  it("gives the manager the way to gather the herd's cases, and shows nothing for none", () => {
    render(<OtherCases item={item(cases)} user={manager} />);
    expect(
      screen.getByText("Tilldela alla öppna ärenden i besättningen"),
    ).toHaveAttribute("href", "/stamboken/inkorg?tilldela=G9001");
    cleanup();
    const { container } = render(
      <OtherCases item={item(null)} user={manager} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("in the queue pane, which translates", () => {
  it("names a taken case without a placeholder", () => {
    const taken: Cases = {
      ...cases,
      open: [{ id: 43, state: "tagen", assigned_to: null, same: "herd" }],
    };
    render(<OtherCases item={item(taken)} user={helper} paneT={i18n.t} />);
    expect(
      screen.getByRole("link", { name: /43/, hidden: true }).closest("li"),
    ).toHaveTextContent("Pågår · ");
    expect(screen.queryByText(/\{\{/)).toBeNull();
  });
});

describe("Kanske ett svar (#406)", () => {
  it("links every reply and says when its sender is unconfirmed", () => {
    render(
      <dl>
        <MaybeReplies
          newTab
          item={
            {
              maybe_replies: [
                { id: 57, state: "ny", unverified: true },
                { id: 58, state: "klar", unverified: false },
              ],
            } as InboxDetail
          }
        />
      </dl>,
    );
    expect(screen.getByText("Kanske ett svar")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ärende 57" }).parentElement,
    ).toHaveTextContent("Ärende 57 · Ny · Avsändaren är inte bekräftad");
    expect(screen.getByRole("link", { name: "Ärende 58" })).toHaveAttribute(
      "target",
      "_blank",
    );
  });
});

const doc = {
  id: 3,
  interpretation_status: "klar",
  proposal: {
    fields: {
      mother: { value: "G9001-2211", source: "läst", read: "G9001 2211" },
      father: { value: null, source: "osäker", read: "G9003-2311" },
      paper_number: {
        value: null,
        source: "avviker",
        registry: "Stamboken ger G9001-2521",
      },
    },
    checks: [{ ok: false, text: "finns redan", rabbit: "G9001-2411" }],
  },
} as unknown as InboxDocument;
const card = (number: string, name: string) => ({
  number,
  name,
  color: "bleighe",
  herd: { herd: "G9001", herd_name: "Testgården" },
  certificate: "50501",
  digital_certificate: null,
  alive: false,
  mother: { number: null, name: null },
  father: { number: "G9003-2311", name: "Max" },
});

describe("Kaniner i Stamboken (#268)", () => {
  it("says what each looked-up number is, and where the photo and Stamboken differ", () => {
    expect(cardNumbers(doc)).toEqual([
      { number: "G9001-2211", label: "Mor" },
      { number: "G9003-2311", label: "Far" },
      { number: "G9001-2411", label: "Har intygsnumret" },
    ]);
    const differing = {
      ...doc,
      proposal: {
        fields: {
          mother: { registry: "G9001-2211", read: "G9001 2212" },
        },
        checks: [],
      },
    } as unknown as InboxDocument;
    expect(cardNumbers(differing)).toEqual([
      { number: "G9001-2212", label: "Mor på fotot" },
      { number: "G9001-2211", label: "Mor i Stamboken" },
    ]);
    const bare = {
      ...doc,
      proposal: {
        fields: {
          mother: { registry: "G9001-2211", read: "9001 2212" },
          father: { read: "9003 2311" },
        },
        checks: [],
      },
    } as unknown as InboxDocument;
    expect(cardNumbers(bare, "G").map((n) => n.number)).toEqual([
      "G9001-2212",
      "G9001-2211",
      "G9003-2311",
    ]);
    const typed = {
      ...differing,
      interpretation_status: "av",
      proposal: null,
      transcription_proposal: differing.proposal,
    } as unknown as InboxDocument;
    expect(cardNumbers(typed)[0].label).toBe("Mor i avskriften");
    expect(cardNumbers(null)).toEqual([]);
  });

  it("looks up when opened, and shows no card for a rabbit not to be seen", async () => {
    rabbitCard.mockImplementation(async (n: string) =>
      n === "G9001-2211" ? card(n, "Mira") : null,
    );
    render(
      <ModeProvider mode="prod">
        <RabbitCards doc={doc} />
      </ModeProvider>,
    );
    expect(rabbitCard).not.toHaveBeenCalled();
    const details = screen.getByText("Kaniner i Stamboken").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    const link = await screen.findByRole("link", { name: "G9001-2211 Mira" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("G9003-2311 Max")).toBeInTheDocument();
    expect(screen.getByText(/· död/)).toBeInTheDocument();
    expect(screen.queryByText(/G9001-2411/)).toBeNull();
  });

  it("keeps the last picked rabbit when an earlier lookup answers late", async () => {
    let late: (r: unknown) => void = () => {};
    rabbitCard.mockImplementation((n: string) =>
      n === "G9001-0001"
        ? new Promise((resolve) => (late = resolve))
        : Promise.resolve(card(n, "Andra")),
    );
    searchRabbits.mockResolvedValue({
      items: [
        { number: "G9001-0001", name: "Första" },
        { number: "G9001-0002", name: "Andra" },
      ],
      total: 30,
    });
    render(
      <ModeProvider mode="prod">
        <RabbitCards doc={null} />
      </ModeProvider>,
    );
    const details = screen.getByText("Kaniner i Stamboken").closest("details")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    const box = await screen.findByLabelText("Sök kanin (nummer eller namn)");
    // Too short to search: never "no rabbit found" for a search that did not run.
    act(() => box.focus());
    fireEvent.change(box, { target: { value: "G1" } });
    expect(screen.queryByText("Ingen kanin hittades.")).toBeNull();
    const pick = async (name: RegExp) => {
      act(() => box.focus());
      fireEvent.change(box, { target: { value: name.source } });
      fireEvent.click(await screen.findByRole("option", { name }));
    };
    await pick(/Första/);
    await pick(/Andra/);
    await screen.findByRole("link", { name: "G9001-0002 Andra" });
    await act(async () => late(card("G9001-0001", "Första")));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Första/ })).toBeNull(),
    );
    expect(screen.getByText(/Många träffar/)).toBeInTheDocument();
  });
});

describe("links in the table and the facts (#268)", () => {
  it("links a named rabbit in a new tab", () => {
    render(
      <ModeProvider mode="prod">
        <ReconcileTable
          mode="ny_kanin"
          values={
            new Proxy({}, { get: () => "" }) as unknown as Parameters<
              typeof ReconcileTable
            >[0]["values"]
          }
          onChange={() => {}}
          proposal={null}
          answer={{
            rows: {
              mother: {
                registry: "G9001-2211 Mira",
                status: "stammer",
                link: "G9001-2211",
              },
            },
            checks: [],
          }}
          waiting={false}
          colors={[]}
          errors={{}}
          onExisting={() => {}}
        />
      </ModeProvider>,
    );
    const link = screen.getByRole("link", { name: "G9001-2211 Mira" });
    expect(link).toHaveAttribute("href", "/stamboken/individ/G9001-2211");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("opens a mentioned rabbit in a new tab only where asked", () => {
    render(<RabbitLinks numbers={["G9001-2211"]} newTab />);
    expect(screen.getByRole("link")).toHaveAttribute("target", "_blank");
    cleanup();
    render(<RabbitLinks numbers={["G9001-2211"]} />);
    expect(screen.getByRole("link")).not.toHaveAttribute("target");
  });
});
