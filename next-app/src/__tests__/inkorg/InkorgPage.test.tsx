import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

const { fetchApi, replace, push, refresh } = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push, refresh }),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi,
}));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: 3, fullname: "Konto 3", is_manager: [1] }),
}));
vi.mock("@/lib/inkorg-server", () => ({
  requireQueueWorker: async () => undefined,
  fetchHandlers: async () => [],
  getInboxCount: async () => ({ unread: 0 }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/GmailAlarm", () => ({
  GmailAlarm: () => null,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/QueueControls", () => ({
  AssignHerd: () => null,
}));

vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/ItemControls", () => ({
  ItemControls: () => null,
}));

import { ApiError } from "@/lib/api";
import InkorgPage from "@/app/(app)/stamboken/(dashboard)/inkorg/page";

const row = {
  id: 14,
  subject: "Intyg för kullen",
  kind: "mail",
  herd: "G12",
  state: "ny",
  sender_address: "avsandare@example.org",
  documents: 2,
  received_at: "2020-01-01T12:00:00Z",
  assigned_to: null,
  maybe_blurry: true,
  has_skipped: true,
};
const queue = {
  items: [
    row,
    { ...row, id: 15, subject: "En följdfråga", member_name: "Medlem A" },
  ],
  total: 2,
  next_untaken: [14, 15],
  mode_counts: { nya: 2, mina: 5, oppna: 8, klara: 40 },
  scope: "mina",
  my_genebanks: [1],
};
let wideScreen = false;
beforeEach(() => {
  wideScreen = false;
  vi.clearAllMocks();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: wideScreen,
      addEventListener() {},
      removeEventListener() {},
    })),
  );
  fetchApi.mockResolvedValue(queue);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = async (sp: Record<string, string> = {}) =>
  render(await InkorgPage({ searchParams: Promise.resolve(sp) }));

describe("Inkorg", () => {
  it("shows the base API's list, scope and detail with only supported controls", async () => {
    const received = "2020-01-01T12:00:00+00:00";
    const item = {
      id: 14,
      kind: "mail",
      state: "ny",
      genebank_id: 1,
      herd: "G12",
      received_at: received,
      state_changed_at: received,
      closed_at: null,
      sender: null,
      assigned_to: null,
      assigned_at: null,
      duplicate_of: null,
      stalled: false,
      missing_proof: false,
      ref_type: null,
      ref_id: null,
      sender_authenticated: true,
      has_message: true,
      maybe_blurry: false,
      documents: 0,
      documents_done: 0,
    };
    fetchApi.mockImplementation(async (path: string) =>
      path === "/v2/inkorg/14"
        ? {
            ...item,
            events: [],
            documents: [],
            sender_address: "test@example.org",
          }
        : {
            items: [item],
            total: 1,
            counts: { ny: 1 },
            scope: "mina",
            my_genebanks: [1],
            interpretation: {
              interpreter: "av",
              waiting: 0,
              last_done_at: null,
              alarm: false,
            },
          },
    );
    await show({ arende: "14" });
    expect(screen.getByRole("link", { name: /#14 Mejl/ })).toBeVisible();
    expect(screen.getByRole("link", { name: "Mina genbanker" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /^Klara/ })).toBeNull();
    expect(screen.getByRole("searchbox")).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Ordning" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Nästa ärende" })).toBeDisabled();
  });

  it("shows the scoped totals, initial scope and oldest-first ordering", async () => {
    await show();
    expect(fetchApi.mock.calls[0][0]).not.toContain("scope=");
    expect(
      screen.getByRole("link", { name: "Mina genbanker" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Alla" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?scope=alla",
    );
    const tools = screen.getByRole("complementary", { name: "Inkorgsverktyg" });
    expect(
      within(tools).getByRole("navigation", { name: "Lägen" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Mina 5" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Klara 40" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Ordning" })).toHaveValue(
      "oldest",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("explains the states and the colours in a help text (#599)", async () => {
    await show();
    const help = screen
      .getByText("Vad betyder lägena?")
      .closest("details") as HTMLElement;
    expect(help).toHaveTextContent("Ingen har tagit ärendet än.");
    expect(help).toHaveTextContent(
      "Ärendet ligger hos genbanksansvarig för rasen, och märket säger vem.",
    );
    expect(help).toHaveTextContent(
      "Färgen säger vem som ska göra något härnäst. Texten säger exakt läge.",
    );
  });

  it("links by subject, includes sender, flags and exactly one state label", async () => {
    await show();
    const item = screen.getByRole("link", { name: /#14 Intyg för kullen/ });
    expect(item).toHaveAttribute("href", "/stamboken/inkorg?arende=14");
    expect(item).toHaveTextContent("okänd avsändare · G12 · mejl · 2 foton");
    expect(screen.queryByText(/avsandare@example.org/)).toBeNull();
    expect(screen.getByRole("link", { name: /#15/ })).toHaveTextContent(
      "Medlem A",
    );
    expect(within(item).getByText("Ny")).toBeVisible();
    for (const flag of [
      "kan vara oskarp",
      "bilden sparades inte",
      "har väntat länge",
    ])
      expect(within(item).getByText(flag)).toBeVisible();
  });

  it("counts from the day the state began, and is late after a week of waiting (#743)", async () => {
    const day = 86_400_000;
    const ago = (days: number) =>
      new Date(Date.now() - days * day - 60_000).toISOString();
    const at = (
      id: number,
      state: string,
      received: number,
      since: number,
    ) => ({
      ...row,
      id,
      state,
      received_at: ago(received),
      state_changed_at: ago(since),
      closed_at: state === "klar" ? ago(since) : null,
    });
    const items = [
      at(21, "ny", 3, 3),
      at(22, "ny", 8, 8),
      at(23, "vantar_uppfodare", 20, 2),
      at(24, "vantar_foralder", 20, 7),
      at(25, "tagen", 20, 9),
      { ...at(26, "tagen", 20, 15), stalled: true },
      at(27, "klar", 20, 4),
    ];
    fetchApi.mockResolvedValue({ ...queue, items, total: items.length });
    await show();
    for (const [id, text, late] of [
      [21, "kom för 3 dagar sedan", false],
      [22, "kom för 8 dagar sedan", true],
      [23, "i 2 dagar", false],
      [24, "i 7 dagar", true],
      [25, "sedan 9 dagar", false],
      [26, "sedan 15 dagar", true],
      [27, "för 4 dagar sedan", false],
    ] as const) {
      const link = screen.getByRole("link", { name: new RegExp(`#${id}`) });
      expect(within(link).getByText(text)).toHaveAttribute(
        "data-late",
        String(late),
      );
      // the words say it too, not only the colour; a stalled item says "står still"
      expect(!!within(link).queryByText("har väntat länge")).toBe(
        late && id !== 26,
      );
    }
  });

  it("says what has come on one's own item (#743)", async () => {
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const items = (["svar", "anteckning", "kanske_svar", null] as const).map(
      (kind, n) => ({ ...row, id: 31 + n, news: kind && { kind, at } }),
    );
    fetchApi.mockResolvedValue({ ...queue, items, total: items.length });
    await show();
    const link = (id: number) =>
      screen.getByRole("link", { name: (n) => n.startsWith(`#${id} `) });
    expect(link(31)).toHaveTextContent("Svar kom för 3 tim sedan");
    expect(link(32)).toHaveTextContent("Ny anteckning för 3 tim sedan");
    expect(link(33)).toHaveTextContent("Kanske ett svar, kom för 3 tim sedan");
    expect(link(34)).not.toHaveTextContent(/svar|anteckning/i);
  });

  it("reloads the list when the opening read news or changed the state (#743)", async () => {
    const news = { kind: "anteckning", at: new Date().toISOString() } as const;
    fetchApi.mockImplementation(async (path: string) =>
      /inkorg\/\d+$/.test(path)
        ? {
            ...row,
            id: Number(path.split("/").at(-1)),
            documents: [],
            events: [],
          }
        : {
            ...queue,
            items: [
              { ...row, news },
              { ...row, id: 15 },
              { ...row, id: 16, state: "vantar_uppfodare" }, // settled by the opening
            ],
          },
    );
    await show({ arende: "15" });
    expect(refresh).not.toHaveBeenCalled();
    cleanup();
    for (const [n, arende] of ["14", "16"].entries()) {
      await show({ arende });
      expect(refresh).toHaveBeenCalledTimes(n + 1);
      cleanup();
    }
  });

  it("names the report link in the list and in the selected case", async () => {
    const photo = {
      ...row,
      kind: "kontroll",
      sender: null,
      sender_address: null,
    };
    fetchApi.mockImplementation(async (path: string) =>
      path === "/v2/inkorg/14"
        ? { ...photo, documents: [], events: [] }
        : { ...queue, items: [photo] },
    );
    await show({ arende: "14" });
    expect(screen.getByRole("link", { name: /#14/ })).toHaveTextContent(
      "Länken för besättning G12",
    );
    expect(
      within(screen.getByRole("article")).getByText(
        "Länken för besättning G12",
      ),
    ).toBeVisible();
  });

  it("moves focus without opening either adjacent item on a wide screen", async () => {
    wideScreen = true;
    await show({ scope: "alla" });
    const first = screen.getByRole("link", { name: /#14/ });
    const second = screen.getByRole("link", { name: /#15/ });
    expect(first.tabIndex).toBe(0);
    expect(second.tabIndex).toBe(0);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(first).toHaveFocus();
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Upp- och nedpil.*Enter/)).toBeVisible();
  });

  it("keeps the narrow list open through two arrow presses", async () => {
    fetchApi.mockResolvedValue({
      ...queue,
      items: [...queue.items, { ...row, id: 16 }],
      total: 3,
    });
    await show();
    screen.getByRole("link", { name: /#14/ }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("link", { name: /#15/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    const third = screen.getByRole("link", { name: /#16/ });
    expect(third.tabIndex).toBe(0);
    expect(third).toHaveFocus();
    expect(third).toHaveAttribute("href", "/stamboken/inkorg?arende=16");
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("waits for an explicit selection on a wide screen", async () => {
    wideScreen = true;
    await show();
    expect(screen.getByText("Välj ett ärende i listan.")).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(document.querySelector("img")).toBeNull();
  });

  it("resets an empty filtered list and keeps its scope", async () => {
    fetchApi.mockResolvedValue({ ...queue, items: [], total: 0 });
    await show({ mode: "mina", scope: "alla", herd: "M44", order: "newest" });
    const query = new URL(fetchApi.mock.calls[0][0], "https://example.org")
      .searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      mode: "mina",
      scope: "alla",
      herd_prefix: "M44",
      order: "newest",
    });
    expect(screen.getByText("Inga ärenden här.")).toBeVisible();
    const reset = screen.getByRole("link", { name: "Visa alla öppna" });
    expect(reset.getAttribute("href")).toContain("scope=alla");
    expect(reset.getAttribute("href")).not.toMatch(/herd|mode=mina/);
  });

  it("loads a bookmarked case even outside the current page, and finds the next free case in scope", async () => {
    fetchApi.mockImplementation(async (path: string) =>
      path === "/v2/inkorg/17"
        ? {
            ...row,
            id: 17,
            documents: [],
            events: [],
            subject: "Mejlet i länken",
          }
        : {
            ...queue,
            next_in_list: { id: 18, offset: 100 },
            next_untaken:
              new URL(path, "https://example.org").searchParams.get("after") ===
              "17"
                ? [25]
                : [14, 15],
          },
    );
    await show({
      arende: "17",
      scope: "alla",
      mode: "mina",
      herd: "G12",
      offset: "50",
    });
    expect(
      screen.getByRole("heading", { name: "#17 Mejlet i länken" }),
    ).toBeVisible();
    // the next row, on its page, with the tab and the filter kept (#742)
    expect(screen.getByRole("link", { name: "Nästa ärende" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?scope=alla&mode=mina&herd=G12&offset=100&arende=18",
    );
    expect(
      screen.getByRole("link", { name: "Nästa lediga ärende" }),
    ).toHaveAttribute(
      "href",
      "/stamboken/inkorg?scope=alla&mode=nya&arende=25",
    );
    expect(
      screen
        .getByRole("link", { name: "Tillbaka till listan" })
        .getAttribute("href"),
    ).toContain("offset=50");
  });

  it("goes back to the first page without an offset, and disables both at the end", async () => {
    let next: { id: number; offset: number } | null = { id: 18, offset: 0 };
    fetchApi.mockImplementation(async (path: string) =>
      path === "/v2/inkorg/17"
        ? { ...row, id: 17, documents: [], events: [] }
        : { ...queue, next_in_list: next, next_untaken: [] },
    );
    await show({ arende: "17", order: "newest", offset: "50" });
    expect(screen.getByRole("link", { name: "Nästa ärende" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?order=newest&arende=18",
    );
    cleanup();
    next = null;
    await show({ arende: "17" });
    for (const name of ["Nästa ärende", "Nästa lediga ärende"])
      expect(screen.getByRole("button", { name })).toBeDisabled();
  });

  it("asks for no case when the list is refused: opening it would mark its notices read", async () => {
    fetchApi.mockImplementation(async () => {
      throw new ApiError({
        status: 400,
        title: "Bad Request",
        detail: "Okänd scope.",
      });
    });
    await show({ arende: "17", scope: "okand" });
    expect(fetchApi.mock.calls.map(([path]) => path)).not.toContain(
      "/v2/inkorg/17",
    );
  });

  it("reads the list again when opening the case closed it, so the next page is right", async () => {
    let lists = 0;
    fetchApi.mockImplementation(async (path: string) =>
      path === "/v2/inkorg/17"
        ? { ...row, id: 17, state: "klar", documents: [], events: [] }
        : {
            ...queue,
            next_in_list: { id: 18, offset: ++lists === 1 ? 50 : 0 },
            next_untaken: [18],
          },
    );
    await show({ arende: "17", offset: "50" });
    // the free case is the next row: both keep the tab and its new page
    for (const name of ["Nästa ärende", "Nästa lediga ärende"])
      expect(screen.getByRole("link", { name })).toHaveAttribute(
        "href",
        "/stamboken/inkorg?arende=18",
      );
  });

  it.each([
    ["Mina 5", "mode", "mina"],
    ["Alla", "scope", "alla"],
  ])(
    "carries the pending herd search when switching to %s",
    async (name, key, value) => {
      vi.useFakeTimers();
      await show({ offset: "50", herd: "M44" });
      const input = screen.getByRole("searchbox");
      fireEvent.change(input, { target: { value: " g12 " } });
      vi.advanceTimersByTime(200);
      const link = screen.getByRole("link", { name });
      const destination = new URL(
        link.getAttribute("href")!,
        "https://example.org",
      );
      expect(Object.fromEntries(destination.searchParams)).toEqual({
        herd: "G12",
        [key]: value,
      });
      link.addEventListener("click", (event) => event.preventDefault(), {
        once: true,
      });
      fireEvent.click(link);
      vi.advanceTimersByTime(250);
      expect(replace).not.toHaveBeenCalled();
    },
  );

  it("keeps a newer search pending when the previous results arrive", async () => {
    vi.useFakeTimers();
    const view = await show();
    const input = screen.getByRole("searchbox");
    input.focus();
    fireEvent.change(input, { target: { value: "G" } });
    vi.advanceTimersByTime(250);
    fireEvent.change(input, { target: { value: "G12" } });
    view.rerender(
      await InkorgPage({ searchParams: Promise.resolve({ herd: "G" }) }),
    );
    vi.advanceTimersByTime(250);
    expect(replace).toHaveBeenLastCalledWith("/stamboken/inkorg?herd=G12", {
      scroll: false,
    });
  });

  it("updates the herd search and clears the page offset", async () => {
    vi.useFakeTimers();
    await show({ offset: "50" });
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "g12" },
    });
    vi.advanceTimersByTime(350);
    expect(replace).toHaveBeenLastCalledWith("/stamboken/inkorg?herd=G12", {
      scroll: false,
    });
  });
});
