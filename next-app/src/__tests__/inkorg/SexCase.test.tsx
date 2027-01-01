import "@/i18n";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  decideSexChange: vi.fn(),
  askBreeder: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions",
  () => actions,
);
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/ask", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { SexCase } from "@/app/(app)/stamboken/(dashboard)/inkorg/SexCase";
import { queueSubject } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import type { InboxDetail } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import i18n from "i18next";
import { ModeProvider } from "@/lib/mode-context";

const change = {
  before: "female",
  after: "male" as const,
  number: "G1-1",
  decision: null,
  reason: null,
  name: "Flisa",
  moved_to: null,
  may_decide: true,
};

const item = (extra: Partial<InboxDetail> = {}) =>
  ({
    id: 7,
    herd: "G2",
    received_at: "2026-12-22T10:49:00Z",
    sender: { id: 3, name: "Test Person" },
    reply_to: "Test Person",
    message: "Hon har byggt bo.",
    events: [],
    sex_change: change,
    ...extra,
  }) as unknown as InboxDetail;

const show = (it: InboxDetail) =>
  render(
    <ModeProvider mode="prod">
      <SexCase item={it} userId={3} />
    </ModeProvider>,
  );

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  // the year is left out only for this year's dates
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
  actions.decideSexChange.mockResolvedValue({ success: true });
  actions.askBreeder.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("SexCase (#682)", () => {
  it("says who asks, what changes, why and when", () => {
    show(item());
    expect(
      screen.getByRole("heading", {
        name: "Test Person vill ändra kön på Flisa, G1-1",
      }),
    ).toBeVisible();
    expect(screen.getByText(/Hon har byggt bo\./)).toBeVisible();
    expect(
      screen.getByText(
        /i besättning G2 .* den 22 december kl\. 11\.49\..*behöver du godkänna/,
      ),
    ).toBeVisible();
  });

  it("keeps what is written when the case is left, until one cancels (#868)", async () => {
    const first = show(item());
    click("Avslå");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Titta igen" },
    });
    first.unmount();
    const second = show(item());
    expect(await screen.findByRole("textbox")).toHaveValue("Titta igen");
    click("Avbryt");
    second.unmount();
    show(item());
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is not there to send again while it is being sent (#868)", async () => {
    let answer = (_: object) => {};
    actions.askBreeder.mockReturnValue(new Promise((r) => (answer = r)));
    const first = show(item());
    click("Fråga Test Person");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Vilket kön?" },
    });
    click("Skicka frågan");
    await waitFor(() => expect(actions.askBreeder).toHaveBeenCalled());
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    first.unmount();
    show(item());
    expect(screen.queryByRole("textbox")).toBeNull();
    // a new one is begun before the first is answered, and stays
    click("Avslå");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Nej" } });
    answer({ ok: true });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(sessionStorage).toHaveLength(1);
  });

  it("puts the text back when it was not sent (#868)", async () => {
    actions.askBreeder.mockResolvedValue({
      ok: false,
      problem: { detail: "Fel" },
    });
    const first = show(item());
    click("Fråga Test Person");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Vilket kön?" },
    });
    click("Skicka frågan");
    await screen.findByText("Fel");
    first.unmount();
    show(item());
    const box = await screen.findByRole("textbox");
    expect(box).toHaveValue("Vilket kön?");
    expect(box).not.toHaveFocus(); // opening a case does not take one to an old draft
  });

  it("keeps the reason for a no that did not arrive (#868)", async () => {
    actions.decideSexChange.mockRejectedValue(new Error("502"));
    const first = show(item());
    click("Avslå");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Nej" } });
    click("Skicka avslaget");
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("Nej");
    first.unmount();
    show(item());
    expect(await screen.findByRole("textbox")).toHaveValue("Nej");
  });

  it.each([
    ["no answer", () => actions.askBreeder.mockRejectedValue(new Error("net"))],
    [
      "504",
      () =>
        actions.askBreeder.mockResolvedValue({
          ok: false,
          problem: { status: 504, detail: "Fel" },
        }),
    ],
  ])(
    "says that a question may have been sent, also when the case is opened again: %s (#868)",
    async (_, lose) => {
      lose();
      const first = show(item());
      click("Fråga Test Person");
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Vilket kön?" },
      });
      click("Skicka frågan");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /inte om mejlet gick iväg/,
      );
      first.unmount();
      show(item());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /inte om mejlet gick iväg/,
      );
      expect(screen.getByRole("textbox")).toHaveValue("Vilket kön?");
    },
  );

  it("says so for an old request without a reason", () => {
    show(item({ message: null }));
    expect(screen.getByText(/Ingen förklaring lämnad/)).toBeVisible();
  });

  it("shows the text but no buttons to one who may not decide", () => {
    show(item({ sex_change: { ...change, may_decide: false } }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/behöver genbanksansvarig godkänna/)).toBeVisible();
  });

  it("approves through the rabbit page's action", async () => {
    show(item());
    click("Godkänn");
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(actions.decideSexChange.mock.calls[0].slice(0, 4)).toEqual([
      "G1-1",
      7,
      true,
      undefined,
    ]);
  });

  it("rejects only with a reason", async () => {
    show(item());
    click("Avslå");
    expect(
      screen.getByRole("button", { name: "Skicka avslaget" }),
    ).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: " Det är en hona. " },
    });
    click("Skicka avslaget");
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(actions.decideSexChange.mock.calls[0].slice(2, 4)).toEqual([
      false,
      "Det är en hona.",
    ]);
  });

  it("tells the second decider that it is already decided", async () => {
    actions.decideSexChange.mockResolvedValue({
      success: false,
      error: "Ärendet är redan avgjort.",
    });
    show(item());
    click("Godkänn");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ärendet är redan avgjort.",
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it("asks the sender, and offers no question without an address", async () => {
    show(item());
    click("Fråga Test Person");
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Hur vet du det?" },
    });
    click("Skicka frågan");
    await waitFor(() => expect(actions.askBreeder).toHaveBeenCalled());
    expect(actions.askBreeder.mock.calls[0][4]).toBe("avsandaren");
    cleanup();
    show(item({ reply_to: null }));
    expect(screen.queryByRole("button", { name: /^Fråga/ })).toBeNull();
    expect(screen.getByText(/kan inte få mejl/)).toBeVisible();
  });

  it("says who decided and when, and where a sold rabbit is", () => {
    const events = [
      {
        id: 1,
        at: "2026-12-23T08:05:00Z",
        kind: "kon_avslagen",
        user: { id: 9, name: "Gen Bank" },
        detail: null,
      },
    ];
    show(
      item({
        events,
        sex_change: {
          ...change,
          may_decide: false,
          decision: "avslagen",
          reason: "Det är en hona.",
        },
      }),
    );
    expect(
      screen.getByText("Avslagen av Gen Bank den 23 december kl. 09.05."),
    ).toBeVisible();
    expect(screen.getByText(/Skäl: Det är en hona\./)).toBeVisible();
    cleanup();
    show(item({ sex_change: { ...change, moved_to: "G3" } }));
    expect(screen.getByRole("note")).toHaveTextContent("besättning G3");
    expect(screen.getByText(/hade kaninen i besättning G2/)).toBeVisible();
  });

  it("names the year of an older case", () => {
    show(item({ received_at: "2025-12-22T10:49:00Z" }));
    expect(screen.getByText(/den 22 december 2025 kl/)).toBeVisible();
  });

  it("names the request in the list", () => {
    expect(
      queueSubject(
        {
          kind: "kontroll",
          sex_change: { number: "G1-1", before: "male", after: "female" },
        },
        i18n.t,
      ),
    ).toBe("Vill ändra kön: G1-1, hane till hona");
  });
});
