import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";

const createSaleRequest = vi.hoisted(() => vi.fn());
const findSaleRabbit = vi.hoisted(() => vi.fn());
const retractSaleRequest = vi.hoisted(() => vi.fn());
const approveSaleRequest = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  approveSaleRequest,
  rejectSaleRequest: vi.fn(),
  findSaleRabbit: vi.fn(),
  sendSaleRequest: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/forsaljning", () => ({
  createSaleRequest,
  findSaleRabbit,
  retractSaleRequest,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import {
  EscalatedSaleCard,
  OutcomeHeading,
  SaleRequestFromItem,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/SaleRequestFromItem";
import { numberForm } from "@/components/herd/NumberConflictDialog";
import type {
  EscalatedSale,
  HeldElsewhere,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const held = (over: Partial<HeldElsewhere> = {}): HeldElsewhere => ({
  id: 7,
  number: "G2-2501",
  name: "Kanel",
  herd: "G9002",
  waiting: null,
  ...over,
});

const show = (
  h: HeldElsewhere | null,
  canAsk = true,
  buyer: string | null = "G9001",
  read = "",
  search = true,
) =>
  render(
    <SaleRequestFromItem
      itemId={12}
      documentId={31}
      held={h}
      read={read}
      buyer={buyer}
      canAsk={canAsk}
      search={search}
    />,
  );

const dateAndSend = () => {
  const send = screen.getByRole("button", {
    name: "Skicka försäljningsbegäran",
  });
  expect(send).toBeDisabled(); // no date yet
  fireEvent.change(screen.getByLabelText(/Säljdatum/, { selector: "input" }), {
    target: { value: "2026-06-01" },
  });
  fireEvent.click(send);
};

describe("SaleRequestFromItem, Köpt kanin (#374)", () => {
  it("shows the rabbit the reading found at once, and the handler sends the request", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 5, state: "vantar" },
    });
    show(held());
    expect(
      screen.getByLabelText("Individnummer eller intygsnummer"),
    ).toHaveValue("G2-2501");
    expect(
      screen.getByText("G2-2501 Kanel står i besättning G9002."),
    ).toBeInTheDocument();
    expect(screen.getByText(/försäljningen till G9001/)).toBeInTheDocument();
    dateAndSend();
    await waitFor(() =>
      expect(createSaleRequest).toHaveBeenCalledWith(
        12,
        31,
        "G2-2501",
        "G9002",
        "G9001",
        "2026-06-01",
        "prod",
        false,
        { compared_rabbit: 7 },
        false,
      ),
    );
    expect(
      await screen.findByText(/begäran till G9002 väntar på svar/),
    ).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("sends no answer given for another rabbit than the one found", async () => {
    const onRefused = vi.fn();
    findSaleRabbit.mockResolvedValue({ ok: true, data: held() });
    render(
      <SaleRequestFromItem
        itemId={12}
        documentId={31}
        held={held()} // rabbit 7
        read=""
        buyer="G9001"
        canAsk
        extra={{ compared: {}, registry_kept: {}, compared_rabbit: 5 }}
        onRefused={onRefused}
      />,
    );
    dateAndSend();
    expect(
      await screen.findByText(/Numret har gått till en annan kanin/),
    ).toBeInTheDocument();
    expect(createSaleRequest).not.toHaveBeenCalled();
    expect(onRefused).toHaveBeenCalledOnce();
  });

  it.each([
    ["M9001", "MXXXX-XXXX eller XXXXXX"],
    ["G9001", "GXXXX-XXXX eller XXXXXX"],
  ])(
    "shows the form of the numbers for the buyer %s, never an example (#444)",
    (buyer, form) => {
      show(null, true, buyer);
      expect(
        screen.getByLabelText("Individnummer eller intygsnummer"),
      ).toHaveAttribute("placeholder", form);
      expect(numberForm()).toBe("G/MXXXX-XXXX"); // no herd known
    },
  );

  it("finds a rabbit the reading did not, by the number the handler types", async () => {
    findSaleRabbit.mockResolvedValue({ ok: true, data: held() });
    createSaleRequest.mockResolvedValue({ ok: true, data: { id: 5 } });
    show(null, true, "G9001", "G2 2501");
    const query = screen.getByLabelText("Individnummer eller intygsnummer");
    expect(query).toHaveValue("G2 2501"); // what the reading saw
    expect(
      screen.queryByLabelText(/Säljdatum/, { selector: "input" }),
    ).not.toBeInTheDocument();
    fireEvent.change(query, { target: { value: "100533" } });
    fireEvent.click(screen.getByRole("button", { name: "Sök" }));
    await waitFor(() =>
      expect(findSaleRabbit).toHaveBeenCalledWith(12, "100533", "prod"),
    );
    expect(
      await screen.findByText("G2-2501 Kanel står i besättning G9002."),
    ).toBeInTheDocument();
    dateAndSend();
    await waitFor(() => expect(createSaleRequest).toHaveBeenCalled());
  });

  it("shows the API's refusal, and a new number drops the rabbit found", async () => {
    findSaleRabbit.mockResolvedValue({
      ok: false,
      problem: { status: 404, title: "Not Found", detail: "Ingen kanin." },
    });
    show(held());
    fireEvent.change(
      screen.getByLabelText("Individnummer eller intygsnummer"),
      {
        target: { value: "G2-9999" },
      },
    );
    expect(screen.queryByText(/står i besättning/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sök" }));
    expect(await screen.findByText("Ingen kanin.")).toBeInTheDocument();
    expect(createSaleRequest).not.toHaveBeenCalled();
  });

  it("keeps the form when the send is refused", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Conflict", detail: "Redan skickad." },
    });
    findSaleRabbit.mockResolvedValue({ ok: true, data: held() }); // asked again: the same rabbit
    show(held());
    dateAndSend();
    expect(await screen.findByText("Redan skickad.")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/begäran till G9002 väntar/),
    ).not.toBeInTheDocument();
  });

  it("searches once, for the number in the box, and Enter on an empty box asks nothing", async () => {
    let answer: (value: unknown) => void = () => undefined;
    findSaleRabbit.mockReturnValue(new Promise((r) => (answer = r)));
    show(null);
    const query = screen.getByLabelText("Individnummer eller intygsnummer");
    fireEvent.submit(query.closest("form")!);
    expect(findSaleRabbit).not.toHaveBeenCalled();
    fireEvent.change(query, { target: { value: "100533" } });
    fireEvent.submit(query.closest("form")!);
    await waitFor(() => expect(query).toHaveAttribute("readonly"));
    fireEvent.submit(query.closest("form")!);
    expect(findSaleRabbit).toHaveBeenCalledTimes(1);
    answer({ ok: true, data: held() });
    expect(
      await screen.findByText("G2-2501 Kanel står i besättning G9002."),
    ).toBeInTheDocument();
    // the transition ends after the answer is shown
    await waitFor(() => expect(query).not.toHaveAttribute("readonly"));
  });

  it("asks for a rabbit sold outside the genebank too: genbanksansvarig answers", () => {
    show(held({ herd: "GX1" }));
    expect(
      screen.getByText("G2-2501 Kanel är såld utanför genbanken."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Begäran går till genbanksansvarig, som godkänner/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/GX1 får en notis/)).not.toBeInTheDocument();
  });

  it("takes back the item's own waiting request, and asks again (Jonas 2026-12-07)", async () => {
    retractSaleRequest.mockResolvedValue({
      ok: true,
      data: { state: "atertagen" },
    });
    findSaleRabbit.mockResolvedValue({
      ok: true,
      data: held({ decides: true }),
    });
    show(held({ waiting: { id: 5, herd: "G9002", from_item: true } }));
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka begäran" }),
    );
    await waitFor(() =>
      expect(retractSaleRequest).toHaveBeenCalledWith(12, 5, "prod"),
    );
    // as it is now: here nobody can be asked, so genbanksansvarig registers (Opus 2026-12-07)
    expect(
      await screen.findByRole("button", { name: "Registrera försäljningen" }),
    ).toBeInTheDocument();
    expect(findSaleRabbit).toHaveBeenCalledWith(12, "G2-2501", "prod");
    expect(refresh).toHaveBeenCalled();
  });

  it("offers the taking back to the item's handler only, for the item's own request", () => {
    for (const [waiting, canAsk, canRetract, shown] of [
      [{ id: 5, herd: "G9002" }, true, true, false],
      [{ id: 5, herd: "G9002", from_item: true }, false, undefined, false],
      [{ id: 5, herd: "G9002", from_item: true }, false, true, true], // the item waits for a question too
    ] as const) {
      render(
        <SaleRequestFromItem
          itemId={12}
          documentId={31}
          held={held({ waiting })}
          read=""
          buyer="G9001"
          canAsk={canAsk}
          canRetract={canRetract}
        />,
      );
      expect(
        !!screen.queryByRole("button", { name: "Dra tillbaka begäran" }),
      ).toBe(shown);
      cleanup();
    }
  });

  it("shows why a request could not be taken back, and how it is now", async () => {
    retractSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "Begäran är redan besvarad." },
    });
    findSaleRabbit.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "G2-2501 står redan i G9001." },
    });
    show(held({ waiting: { id: 5, herd: "G9002", from_item: true } }));
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka begäran" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Begäran är redan besvarad.",
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("explains a sale date after today and sends none (modern-web 451-1)", () => {
    show(held());
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2099-01-01" } },
    );
    expect(
      screen.getByText("Säljdatumet kan inte vara senare än i dag."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
    ).toBeDisabled();
  });

  it("announces a taking back and moves focus to the new box, also after the refresh remounts it", async () => {
    retractSaleRequest.mockResolvedValue({
      ok: true,
      data: { state: "atertagen" },
    });
    findSaleRabbit.mockResolvedValue({ ok: true, data: held() });
    show(held({ waiting: { id: 5, herd: "G9002", from_item: true } }));
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka begäran" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Begäran är tillbakadragen.",
    );
    const form = screen.getByRole("form", { name: "Försäljningsbegäran" });
    await waitFor(() => expect(form).toHaveFocus());
    cleanup(); // the refresh: the parent's key remounts it
    show(held());
    expect(screen.getByRole("status")).toHaveTextContent(
      "Begäran är tillbakadragen.",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("form", { name: "Försäljningsbegäran" }),
      ).toHaveFocus(),
    );
    cleanup(); // told once: a later visit is not
    show(held());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("tells no other item of the same document number (Codex 2026-12-09)", async () => {
    retractSaleRequest.mockResolvedValue({
      ok: true,
      data: { state: "atertagen" },
    });
    findSaleRabbit.mockResolvedValue({ ok: true, data: held() });
    show(held({ waiting: { id: 5, herd: "G9002", from_item: true } }));
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka begäran" }),
    );
    expect(await screen.findByRole("status")).toBeInTheDocument();
    cleanup();
    render(
      <SaleRequestFromItem
        itemId={13}
        documentId={31}
        held={held()}
        read=""
        buyer="G9001"
        canAsk
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    cleanup();
    show(held()); // its own item is still told
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("leaves the focus where the handler moved it while the answer came (Codex 2026-12-09)", async () => {
    let answer: (value: object) => void = () => {};
    createSaleRequest.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(
      <>
        <button type="button">Annat</button>
        <SaleRequestFromItem
          itemId={12}
          documentId={31}
          held={held()}
          read=""
          buyer="G9001"
          canAsk
        />
      </>,
    );
    dateAndSend();
    const other = screen.getByRole("button", { name: "Annat" });
    other.focus();
    await act(async () =>
      answer({ ok: true, data: { id: 9, state: "vantar" } }),
    );
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(other).toHaveFocus();
  });

  it("focuses the done document's heading after a sale registered at once (Codex 2026-12-09)", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 6, state: "godkand" },
    });
    show(held({ herd: "GX1", decides: true }));
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Försäljningen är registrerad.",
    );
    cleanup(); // the refresh shows the document done
    render(
      <OutcomeHeading itemId={12} documentId={31}>
        Försäljningen registrerad
      </OutcomeHeading>,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Försäljningen registrerad" }),
      ).toHaveFocus(),
    );
  });

  it("focuses a heading already there when the refresh takes the box away (Codex 2026-12-09)", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 6, state: "godkand" },
    });
    const page = (box: boolean) => (
      <>
        <OutcomeHeading itemId={12} documentId={31}>
          Försäljningen registrerad
        </OutcomeHeading>
        {box && (
          <SaleRequestFromItem
            itemId={12}
            documentId={31}
            held={held({ herd: "GX1", decides: true })}
            read=""
            buyer="G9001"
            canAsk
          />
        )}
      </>
    );
    const { rerender } = render(page(true));
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByRole("status")).toBeInTheDocument();
    const heading = screen.getByRole("heading", {
      name: "Försäljningen registrerad",
    });
    expect(heading).not.toHaveFocus(); // the box has it while it is there
    rerender(page(false)); // the refresh: the certificate is done, its box gone
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("announces a sent request and moves focus to its waiting box", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 9, state: "vantar" },
    });
    show(held());
    dateAndSend();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Försäljningsbegäran är skickad.",
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Köpt kanin" })).toHaveFocus(),
    );
  });

  it("offers no request when one waits, without a herd or to others", () => {
    const cases: [HeldElsewhere, boolean, string | null, RegExp][] = [
      [
        held({ waiting: { id: 5, herd: "G9002" } }),
        true,
        "G9001",
        /begäran till G9002 väntar på svar/,
      ],
      [held(), true, null, /Välj postens besättning/],
      [held(), false, "G9001", /G2-2501 Kanel står i besättning G9002/],
    ];
    show(null, false);
    expect(screen.getByText(/hittade ingen kanin/)).toBeInTheDocument();
    cleanup();
    for (const [h, canAsk, buyer, text] of cases) {
      show(h, canAsk, buyer);
      expect(
        screen.queryByRole("button", { name: "Skicka försäljningsbegäran" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText(text)).toBeInTheDocument();
      cleanup();
    }
  });
});

describe("SaleRequestFromItem, the seller signed on the certificate (#734)", () => {
  const YES = "Ja, registrera försäljningen nu";
  const NO = "Nej eller osäkert, fråga säljaren först";
  const showPaper = (over: Partial<HeldElsewhere> = {}, signable = true) =>
    render(
      <SaleRequestFromItem
        itemId={12}
        documentId={31}
        held={held(over)}
        read=""
        buyer="G9001"
        canAsk
        signable={signable}
      />,
    );
  const setDate = () =>
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );

  it.each([
    [YES, "Registrera försäljningen", true, "godkand"],
    [NO, "Skicka försäljningsbegäran", false, "vantar"],
  ])(
    "waits for an answer, and %s gives the button %s",
    async (answer, button, signed, state) => {
      createSaleRequest.mockResolvedValue({ ok: true, data: { id: 5, state } });
      showPaper();
      setDate();
      for (const name of [YES, NO])
        expect(screen.getByRole("radio", { name })).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: /försäljning(en|sbegäran)$/ }),
      ).toBeDisabled();
      fireEvent.click(screen.getByRole("radio", { name: answer }));
      fireEvent.click(await screen.findByRole("button", { name: button }));
      await waitFor(() =>
        expect(createSaleRequest).toHaveBeenCalledWith(
          12,
          31,
          "G2-2501",
          "G9002",
          "G9001",
          "2026-06-01",
          "prod",
          false,
          { compared_rabbit: 7 },
          signed,
        ),
      );
    },
  );

  it("asks without a date only when the seller is asked (#761)", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 5, state: "vantar" },
    });
    showPaper();
    const unknown = () =>
      screen.queryByRole("checkbox", { name: "Datumet är okänt" });
    const date = () =>
      screen.queryByLabelText(/Säljdatum/, { selector: "input" });
    expect(unknown()).not.toBeInTheDocument(); // the signature's question first
    fireEvent.click(screen.getByRole("radio", { name: NO }));
    const send = screen.getByRole("button", {
      name: "Skicka försäljningsbegäran",
    });
    expect(send).toBeDisabled();
    fireEvent.click(unknown()!);
    expect(date()).not.toBeInTheDocument();
    expect(send).toBeEnabled();
    // a sale registered at once has its date, whatever was ticked
    fireEvent.click(screen.getByRole("radio", { name: YES }));
    expect(unknown()).not.toBeInTheDocument();
    expect(date()).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: NO }));
    expect(
      screen.getByText(
        /G9002 skriver säljdatumet, och kan inte godkänna utan det\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Vet säljaren det inte heller/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
    );
    await waitFor(() =>
      expect(createSaleRequest).toHaveBeenCalledWith(
        12,
        31,
        "G2-2501",
        "G9002",
        "G9001",
        null,
        "prod",
        false,
        { compared_rabbit: 7 },
        false,
      ),
    );
    expect(
      await screen.findByText(/väntar på svar\. Säljdatumet är okänt\./),
    ).toBeInTheDocument();
  });

  it("needs the date of genbanksansvarig, who registers at once (#761)", () => {
    showPaper({ decides: true });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it.each([
    ["a certificate without the seller's box", {}, false],
    ["a rabbit outside the genebank", { herd: "GX1" }, true],
    ["a seller genbanksansvarig answers for", { decides: true }, true],
  ])("asks nothing about %s", (_, over, signable) => {
    showPaper(over, signable);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("forgets the answer when another rabbit is looked up", async () => {
    findSaleRabbit.mockResolvedValue({
      ok: true,
      data: held({ number: "G3-2501", herd: "G9003" }),
    });
    showPaper();
    fireEvent.click(screen.getByRole("radio", { name: YES }));
    fireEvent.change(
      screen.getByLabelText("Individnummer eller intygsnummer"),
      { target: { value: "G3-2501" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Sök" }));
    expect(
      await screen.findByText("G3-2501 Kanel står i besättning G9003."),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: YES })).not.toBeChecked();
  });

  it("forgets the answer when the registry has changed", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Conflict", detail: "Har flyttat." },
    });
    findSaleRabbit.mockResolvedValue({
      ok: true,
      data: held({ id: 8 }), // a sibling has the number now
    });
    showPaper();
    setDate();
    fireEvent.click(screen.getByRole("radio", { name: YES }));
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByText("Har flyttat.")).toBeInTheDocument();
    expect(
      await screen.findByText("G2-2501 Kanel står i besättning G9002."),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: YES })).not.toBeChecked();
  });

  it("drops the refusal of the date when the date is changed", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 400, title: "Bad Request", detail: "För tidigt." },
    });
    showPaper();
    setDate();
    fireEvent.click(screen.getByRole("radio", { name: YES }));
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByText("För tidigt.")).toBeInTheDocument();
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-02" } },
    );
    expect(screen.queryByText("För tidigt.")).not.toBeInTheDocument();
  });

  it("tells how to register it when the item's request already waits", () => {
    const waiting = { id: 5, herd: "G9002", from_item: true };
    showPaper({ waiting });
    expect(
      screen.getByText(/dra tillbaka begäran och registrera försäljningen/),
    ).toBeInTheDocument();
    cleanup();
    showPaper({ waiting: { ...waiting, escalated: true } }); // the seller may have said no
    expect(
      screen.queryByText(/dra tillbaka begäran och registrera/),
    ).not.toBeInTheDocument();
    cleanup();
    showPaper({ waiting }, false);
    expect(
      screen.queryByText(/dra tillbaka begäran och registrera/),
    ).not.toBeInTheDocument();
  });
});

describe("SaleRequestFromItem, genbanksansvarig on the item (#450)", () => {
  const request: EscalatedSale = {
    id: 7,
    number: "G2-2501",
    name: "Kanel",
    sale_date: "2026-06-01",
    state: "vantar",
    reason: null,
    herd: "G9001",
    holder_name: "Anna Andersson",
    created_at: "2026-06-02T10:00:00+00:00",
    escalated: true,
    seller: "GX1",
    why: null,
    decides: true,
  };

  it("asks the seller when the seller can be asked after all (Opus 2026-12-06)", async () => {
    const askable =
      "Säljaren kan få frågan. Skicka en försäljningsbegäran i stället.";
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: askable },
    });
    findSaleRabbit.mockResolvedValue({
      ok: true,
      data: held({ decides: false }),
    });
    show(held({ decides: true }), true, "G9001", "", false);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(askable);
    expect(findSaleRabbit).toHaveBeenCalledWith(12, "G2-2501", "prod");
    expect(
      await screen.findByRole("button", { name: "Skicka försäljningsbegäran" }),
    ).toBeInTheDocument();
  });

  it("drops a rabbit no longer to be asked for (Codex 2026-12-06)", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "Kaninen har flyttats." },
    });
    findSaleRabbit.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "G2-2501 står redan i G9001." },
    });
    show(held({ decides: true }), true, "G9001", "", false);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "G2-2501 står redan i G9001.",
    );
    expect(
      screen.queryByRole("button", { name: "Registrera försäljningen" }),
    ).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the form when the second lookup fails (Opus 2026-12-06, round 3)", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "Kaninen har flyttats." },
    });
    findSaleRabbit.mockResolvedValue({
      ok: false,
      problem: { status: 500, detail: "Något gick fel." },
    });
    show(held({ decides: true }), true, "G9001", "", false);
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kaninen har flyttats.",
    );
    expect(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    ).toBeInTheDocument();
  });

  it("registers the sale at once when nobody can be asked", async () => {
    createSaleRequest.mockResolvedValue({
      ok: true,
      data: { id: 6, state: "godkand" },
    });
    show(held({ herd: "GX1", decides: true }));
    expect(
      screen.getByText(/du registrerar försäljningen till G9001 direkt/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Skicka försäljningsbegäran" }),
    ).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      { target: { value: "2026-06-01" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera försäljningen" }),
    );
    await waitFor(() =>
      expect(createSaleRequest).toHaveBeenCalledWith(
        12,
        31,
        "G2-2501",
        "GX1",
        "G9001",
        "2026-06-01",
        "prod",
        true,
        { compared_rabbit: 7 },
        false,
      ),
    );
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByText(/väntar på svar/)).not.toBeInTheDocument();
  });

  it("answers a request waiting at genbanksansvarig, for one only", async () => {
    approveSaleRequest.mockResolvedValue({
      success: true,
      data: { state: "godkand" },
    });
    show(
      held({
        herd: "GX1",
        waiting: { id: 7, herd: "GX1", escalated: true, request: null },
      }),
    );
    expect(screen.getByText(/ligger hos genbanksansvarig/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Svara i säljarens ställe" }),
    ).not.toBeInTheDocument();
    cleanup();
    show(
      held({
        herd: "GX1",
        waiting: {
          id: 7,
          herd: "GX1",
          escalated: true,
          request: {
            ...request,
            why: "Säljaren har avvisat den.",
            reason: "Inte såld.",
          },
        },
      }),
    );
    expect(
      screen.getByText("Säljaren har avvisat den. Säljarens skäl: Inte såld."),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Godkänn försäljningen" }),
    );
    await waitFor(() =>
      expect(approveSaleRequest).toHaveBeenCalledWith(
        7,
        "2026-06-01",
        "prod",
        true, // in the seller's place (#542)
      ),
    );
  });

  it("opens another item's escalated request where it is answered", () => {
    show(
      held({ waiting: { id: 5, herd: "G9002", escalated: true, item: 44 } }),
    );
    expect(screen.getByRole("link", { name: "Öppna begäran" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg/44",
    );
    expect(
      screen.queryByRole("button", { name: "Svara i säljarens ställe" }),
    ).not.toBeInTheDocument();
  });

  it("takes a pasted sale date", () => {
    show(held());
    const [year] = screen.getAllByRole("spinbutton", { name: "Year" });
    fireEvent.focus(year);
    fireEvent.paste(year, { clipboardData: { getData: () => "2026-06-01" } });
    expect(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
    ).toHaveValue("2026-06-01");
    expect(
      screen.getByRole("button", { name: "Skicka försäljningsbegäran" }),
    ).toBeEnabled();
  });
});

describe("EscalatedSaleCard (#374 step 3)", () => {
  const sale = (over: Partial<EscalatedSale> = {}): EscalatedSale => ({
    id: 7,
    number: "G2-2501",
    name: "Kanel",
    sale_date: "2026-06-01",
    state: "vantar",
    reason: null,
    herd: "G9001",
    holder_name: "Anna Andersson",
    created_at: "2026-06-02T10:00:00+00:00",
    escalated: true,
    seller: "G9002",
    why: "Säljaren har inte svarat på 14 dagar.",
    decides: true,
    ...over,
  });

  it("lets the manager answer in the seller's place", async () => {
    approveSaleRequest.mockResolvedValue({
      success: true,
      data: { state: "godkand" },
    });
    render(<EscalatedSaleCard sale={sale()} />);
    expect(
      screen.getByText("Säljaren har inte svarat på 14 dagar."),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    expect(
      screen.getByText(/Du svarar i säljarens ställe/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Godkänn försäljningen" }),
    );
    await waitFor(() =>
      expect(approveSaleRequest).toHaveBeenCalledWith(
        7,
        "2026-06-01",
        "prod",
        true, // in the seller's place (#542)
      ),
    );
  });

  it("asks genbanksansvarig for a date nobody has given (#761)", () => {
    render(
      <EscalatedSaleCard
        sale={sale({
          sale_date: null,
          why: "Säljaren vet inte säljdatumet.",
        })}
      />,
    );
    expect(
      screen.getByText(/registreras\. Säljdatumet är okänt\./),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    expect(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
    ).toHaveValue("");
    expect(
      screen.getByRole("button", { name: "Godkänn försäljningen" }),
    ).toBeDisabled();
  });

  it("shows the seller's reason and own date while it waits (#542)", () => {
    render(
      <EscalatedSaleCard
        sale={sale({
          why: "Säljaren har avvisat begäran.",
          reason: "Inte såld.",
          seller_date: "2026-05-20",
        })}
      />,
    );
    expect(
      screen.getByText(
        "Säljaren har avvisat begäran. Säljarens skäl: Inte såld. Säljaren angav säljdatum 20 maj 2026.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the seller's date when the request had none (#761)", () => {
    render(
      <EscalatedSaleCard
        sale={sale({ sale_date: null, seller_date: "2026-05-20" })}
      />,
    );
    expect(screen.queryByText(/okänt/)).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    expect(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
    ).toHaveValue("2026-05-20");
    expect(
      screen.getByText(/Säljaren har angett datumet\./),
    ).toBeInTheDocument();
  });

  it("offers no answer to others, nor once decided", () => {
    for (const [over, text] of [
      [{ decides: false }, "Genbanksansvarig svarar på begäran."],
      [{ state: "godkand" as const, decides: false }, "Begäran är avgjord."],
    ] as const) {
      render(<EscalatedSaleCard sale={sale(over)} />);
      expect(screen.getByText(text)).toBeInTheDocument();
      const decided = text === "Begäran är avgjord."; // no one's task, and no longer the buyer's date (#761)
      expect(!screen.queryByText(/har inte svarat/)).toBe(decided);
      expect(!screen.queryByText(/Köparen anger/)).toBe(decided);
      expect(
        screen.queryByRole("button", { name: "Svara i säljarens ställe" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  });
});

it("says how to go on for a rabbit without certificate, offers no sale and keeps the search", async () => {
  vi.mocked(findSaleRabbit).mockResolvedValue({
    ok: true,
    data: held({ id: 8, number: "G2-2502" }),
  });
  show(held({ uncertified: true }));
  expect(
    screen.getByText(/Spara intyget på kaninen först/),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Skicka försäljningsbegäran/ }),
  ).toBeNull();
  // a wrong rabbit hit: another number can be searched for
  fireEvent.change(screen.getByLabelText("Individnummer eller intygsnummer"), {
    target: { value: "G2-2502" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sök" }));
  await screen.findByRole("button", { name: /Skicka försäljningsbegäran/ });
  expect(screen.queryByText(/Spara intyget på kaninen först/)).toBeNull();
});

it("believes the latest search about the certificate", async () => {
  vi.mocked(findSaleRabbit).mockResolvedValue({ ok: true, data: held() });
  show(held({ uncertified: true }));
  fireEvent.change(screen.getByLabelText("Individnummer eller intygsnummer"), {
    target: { value: "100071" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sök" }));
  await screen.findByRole("button", { name: /Skicka försäljningsbegäran/ });
});
