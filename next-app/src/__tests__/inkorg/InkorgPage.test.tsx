import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const { fetchApi, replace, push, refresh, role, actions } = vi.hoisted(() => ({
  role: { is_manager: [1] as number[] },
  actions: {
    assignItem: vi.fn(),
    assignFrom: vi.fn(),
    undoAssignment: vi.fn(),
  },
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
  requireUser: async () => ({ id: 3, fullname: "Konto 3", ...role }),
}));
vi.mock("@/lib/inkorg-server", () => ({
  requireQueueWorker: async () => undefined,
  fetchHandlers: async () => [
    { id: 3, name: "Konto 3" },
    { id: 90, name: "Stina Test" },
  ],
  getInboxCount: async () => ({ unread: 0 }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/GmailAlarm", () => ({
  GmailAlarm: () => null,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/inkorg/QueueControls",
  async (original) => ({
    ...(await original<object>()),
    AssignHerd: () => null,
  }),
);

vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/ItemControls", () => ({
  ItemControls: () => null,
}));

import { ApiError } from "@/lib/api";
import InkorgPage from "@/app/(app)/stamboken/(dashboard)/inkorg/page";
import { QueueUndoProvider } from "@/app/(app)/stamboken/(dashboard)/inkorg/QueueUndo";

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
  role.is_manager = [1];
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
  render(await InkorgPage({ searchParams: Promise.resolve(sp) }), {
    wrapper: QueueUndoProvider,
  });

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
    expect(
      screen.getByRole("link", { name: "Visa alla genbanker" }),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: /^Klara/ })).toBeNull();
    expect(screen.getByRole("searchbox")).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Ordning" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Nästa ärende" })).toBeDisabled();
  });

  it("shows the closed cases in a list of their own, oldest first", async () => {
    await show({ mode: "klara", offset: "50" });
    const query = new URL(fetchApi.mock.calls[0][0], "https://example.org")
      .searchParams;
    expect(Object.fromEntries(query)).toEqual({
      mode: "klara",
      offset: "50",
      limit: "50",
    });
    expect(screen.getByRole("heading", { name: "Klara" })).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Tillbaka till öppna ärenden" }),
    ).toHaveAttribute("href", "/stamboken/inkorg");
    expect(
      screen.getByRole("link", { name: "Visa alla genbanker" }),
    ).toHaveAttribute("href", "/stamboken/inkorg?mode=klara&scope=alla");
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
    // 99 is not in the list: a filter hides it, or the opening closed it
    for (const [n, arende] of ["14", "16", "99"].entries()) {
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
    expect(screen.getByText(/Upp- och nedpil.*Enter/)).toBeInTheDocument();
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
    await show({ mode: "klara", scope: "alla", herd: "M44", order: "newest" });
    const query = new URL(fetchApi.mock.calls[0][0], "https://example.org")
      .searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      mode: "klara",
      scope: "alla",
      herd_prefix: "M44",
      order: "newest",
    });
    expect(screen.getByText("Inga ärenden här.")).toBeVisible();
    const reset = screen.getByRole("link", { name: "Visa alla öppna" });
    expect(reset.getAttribute("href")).toContain("scope=alla");
    expect(reset.getAttribute("href")).not.toMatch(/herd|mode/);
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
      mode: "klara",
      herd: "G12",
      offset: "50",
    });
    expect(
      screen.getByRole("heading", { name: "#17 Mejlet i länken" }),
    ).toBeVisible();
    // the next row, on its page, with the tab and the filter kept (#742)
    expect(screen.getByRole("link", { name: "Nästa ärende" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?scope=alla&mode=klara&herd=G12&offset=100&arende=18",
    );
    expect(
      screen.getByRole("link", { name: "Nästa lediga ärende" }),
    ).toHaveAttribute("href", "/stamboken/inkorg?scope=alla&arende=25");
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
    await show({ arende: "17", mode: "klara", order: "newest", offset: "50" });
    expect(screen.getByRole("link", { name: "Nästa ärende" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?mode=klara&order=newest&arende=18",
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
    await show({ arende: "17", mode: "klara", offset: "50" });
    // the free case is the next row: both keep the tab and its new page
    for (const name of ["Nästa ärende", "Nästa lediga ärende"])
      expect(screen.getByRole("link", { name })).toHaveAttribute(
        "href",
        "/stamboken/inkorg?mode=klara&arende=18",
      );
  });

  it.each([
    ["Klara (40)", "mode", "klara"],
    ["Visa alla genbanker", "scope", "alla"],
  ])(
    "carries the pending herd search when switching to %s",
    async (name, key, value) => {
      vi.useFakeTimers();
      fetchApi.mockResolvedValue({ ...queue, groups: [] });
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

  describe("in groups (#743)", () => {
    const ago = (days: number) =>
      new Date(Date.now() - days * 86_400_000 - 60_000).toISOString();
    const stina = { id: 90, name: "Stina Test" };
    const me = { id: 7, name: "Jag Själv" };
    const item = (id: number, group: string, changes = {}) => ({
      ...row,
      id,
      group,
      maybe_blurry: false,
      has_skipped: false,
      ...changes,
    });
    const grouped = (
      items: ReturnType<typeof item>[],
      counts: Record<string, number> = {},
      more = {},
    ) => {
      const names = [
        ...new Set([...items.map((i) => i.group), ...Object.keys(counts)]),
      ];
      return {
        ...queue,
        items,
        needs_you: 0,
        groups: names.map((group) => {
          const shown = items.filter((i) => i.group === group).length;
          return { group, count: counts[group] ?? shown, shown };
        }),
        ...more,
      };
    };
    const group = (name: string) => screen.getByRole("region", { name });
    const link = (id: number) =>
      document.getElementById(`case-row-${id}`) as HTMLElement;

    it("asks for the groups, also from an old link to a tab", async () => {
      fetchApi.mockResolvedValue(grouped([]));
      await show({
        mode: "mina",
        offset: "50",
        visa: "vantar,fel",
        grupp: "x",
      });
      const query = new URL(fetchApi.mock.calls[0][0], "https://example.org")
        .searchParams;
      expect(Object.fromEntries(query)).toEqual({
        grouped: "1",
        show: "vantar",
      });
    });

    it.each([
      [
        "nytt",
        { news: { kind: "svar", at: ago(0) } },
        "Ett svar har kommit",
        "Läs",
      ],
      [
        "nytt",
        { news: { kind: "anteckning", at: ago(0) } },
        "En kollega har skrivit en anteckning",
        "Läs",
      ],
      [
        "nytt",
        { news: { kind: "kanske_svar", at: ago(0) } },
        "Ett mejl kan vara svaret du väntar på",
        "Jämför",
      ],
      ["nytt", { news: null }, "Du har läst det som var nytt", "Öppna"],
      [
        "beslut",
        { state: "hos_genbanksansvarig" },
        "Väntar på ditt beslut",
        "Öppna",
      ],
      [
        "beslut",
        {
          state: "vantar_uppfodare",
          assigned_to: stina,
          waiting_on: { to: "genbanksansvarig", herd: null },
        },
        "Du har fått en fråga från en kollega", // not the handler's name: she may have taken it over
        "Öppna",
      ],
      [
        "beslut",
        { sex_change: { number: "G1-2501", before: "male", after: "female" } },
        "Någon vill ändra kön på en kanin",
        "Öppna",
      ],
      ["beslut", { ref_type: "kopanmalan" }, "Ett köp har anmälts", "Öppna"],
      [
        "beslut",
        { ref_type: "sale_proposal" },
        "En försäljning ska godkännas",
        "Öppna",
      ],
      [
        "folj",
        {
          state: "vantar_uppfodare",
          waiting_on: { to: "innehavaren", herd: "G9" },
        },
        "G9 har inte svarat på 9 dagar",
        "Följ upp",
      ],
      [
        "folj",
        { state: "vantar_uppfodare", waiting_on: null },
        "Inget svar på 9 dagar",
        "Följ upp",
      ],
      [
        "folj",
        {
          state: "vantar_uppfodare",
          waiting_on: { to: "genbanksansvarig", herd: null },
        },
        "Genbanksansvarig har inte svarat än", // escalated: they have not had it for 9 days
        "Följ upp",
      ],
      [
        "folj",
        { state: "ofullstandig", sender: { id: 5, name: "Anna Test" } },
        "Anna Test har inte skickat det som saknas på 9 dagar",
        "Följ upp",
      ],
      [
        "folj",
        { state: "vantar_foralder" },
        "Föräldern har saknats i 9 dagar",
        "Följ upp",
      ],
      ["folj", { state: "vantar_kull" }, "Har väntat i 9 dagar", "Följ upp"],
      [
        "folj",
        { state: "tagen", stalled: true, assigned_to: stina },
        "Ärendet har stått still",
        "Följ upp",
      ],
      [
        "folj",
        {
          state: "tagen",
          stalled: true,
          assigned_to: { id: 3, name: "Konto 3" },
        },
        "Ärendet har stått still",
        "Fortsätt",
      ],
      [
        "mina",
        { state: "tagen", assigned_to: me },
        "Du har börjat med ärendet",
        "Fortsätt",
      ],
    ])(
      "says what a case in %s asks for: %j",
      async (name, changes, text, action) => {
        fetchApi.mockResolvedValue(
          grouped([item(31, name, { state_changed_at: ago(9), ...changes })]),
        );
        await show();
        expect(link(31)).toHaveTextContent(text);
        expect(within(link(31)).getByText(action)).toBeVisible();
        expect(link(31)).toHaveTextContent("#31");
        expect(link(31)).toHaveAttribute(
          "href",
          `/stamboken/inkorg?arende=31&grupp=${name}`,
        );
      },
    );

    it("keeps the warning on new mail for a case that has waited long, and says who has a colleague's", async () => {
      const news = { kind: "svar", at: ago(0) };
      const waits = { state: "vantar_uppfodare", state_changed_at: ago(9) };
      fetchApi.mockResolvedValue(
        grouped([
          item(31, "nytt", { ...waits, news }),
          item(32, "folj", { ...waits, assigned_to: stina }),
          item(33, "andra", { ...waits, assigned_to: stina }),
          item(34, "andra", { state: "tagen", assigned_to: stina }),
        ]),
      );
      await show();
      expect(link(31)).toHaveTextContent("Har väntat i 9 dagar");
      for (const id of [32, 33])
        expect(link(id)).toHaveTextContent("ligger hos Stina Test");
      expect(link(34)).toHaveTextContent("Pågår (Stina Test)");
      expect(link(34)).not.toHaveTextContent("ligger hos");
    });

    it("says when a colleague just opened a case that nobody has (#410)", async () => {
      const opened = { name: "Stina Test", at: "2026-12-28T09:42:00+00:00" };
      fetchApi.mockResolvedValue(
        grouped([
          item(41, "nya", { opened }),
          item(42, "folj", { opened }), // the other kind of row
          item(43, "nya", { opened: null }),
        ]),
      );
      await show();
      for (const id of [41, 42]) {
        const said = within(link(id)).getByText(
          "Stina Test öppnade ärendet kl. 10:42",
        );
        expect(said.closest('[data-tyck-till="dolj"]')).not.toBeNull();
      }
      expect(link(43)).not.toHaveTextContent("öppnade");
    });

    it("says which day the reader is reminded, and which day that was (#743)", async () => {
      const day = (days: number) =>
        new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", {
          timeZone: "Europe/Stockholm",
        });
      const mine = {
        state: "ofullstandig",
        assigned_to: { id: 3, name: "Konto 3" },
      };
      const hers = { ...mine, assigned_to: { id: 90, name: "Stina Test" } };
      const old = { state_changed_at: "2026-01-02T08:00:00+00:00" };
      fetchApi.mockResolvedValue(
        grouped([
          item(51, "vantar", { ...mine, ...old, follow_up_on: day(5) }),
          item(52, "folj", { ...mine, ...old, follow_up_on: day(0) }),
          item(53, "folj", { ...mine, ...old, follow_up_on: day(-2) }),
          item(54, "folj", { ...mine, ...old }),
          item(55, "andra", { ...hers, ...old, follow_up_on: day(-6) }),
          item(56, "andra", { ...hers, ...old, follow_up_on: day(-7) }),
        ]),
      );
      await show();
      expect(link(51)).toHaveTextContent(/Du blir påmind den \d+ \p{L}+/u);
      expect(link(51)).not.toHaveTextContent("har väntat länge"); // it is planned
      expect(link(52)).toHaveTextContent("Ärendet skulle följas upp i dag");
      expect(link(53)).toHaveTextContent(
        /Ärendet skulle följas upp den \d+ \p{L}+/u,
      );
      expect(link(54)).not.toHaveTextContent("skulle följas upp");
      expect(link(55)).not.toHaveTextContent("har väntat länge"); // the week after the day
      expect(link(56)).toHaveTextContent("har väntat länge");
    });

    it("gives a case that is stuck with a colleague to someone else, from its row", async () => {
      const late = {
        state: "vantar_uppfodare",
        state_changed_at: ago(15),
        assigned_to: stina,
        assigned_at: ago(15),
      };
      const list = grouped([item(32, "liggande", late)], {}, { needs_you: 1 });
      fetchApi.mockImplementation(async (path: string) =>
        /inkorg\/\d+$/.test(path)
          ? { ...row, id: 32, documents: [], events: [] }
          : list,
      );
      actions.assignItem.mockResolvedValue({ ok: true, data: { undo: "t" } });
      await show();
      const rows = within(group("Har blivit liggande hos andra"));
      expect(link(32)).toHaveTextContent("ligger hos Stina Test");
      expect(link(32)).toHaveTextContent("15 dagar");
      const to = rows.getByRole("combobox", {
        name: "Tilldela ärende 32 till",
      });
      expect(within(to).queryByText("Stina Test")).toBeNull(); // has it already
      fireEvent.change(to, { target: { value: "3" } });
      fireEvent.click(rows.getByRole("button", { name: "Tilldela" }));
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Ärende 32 tilldelades Konto 3.",
      );
      expect(actions.assignItem).toHaveBeenCalledWith(32, 3, "prod", {
        assigned_to: 90,
        assigned_at: late.assigned_at,
        state: late.state,
        state_changed_at: late.state_changed_at,
      });
      // refused as an answer has come: said outside the row, which leaves the group
      actions.assignItem.mockResolvedValue({
        ok: false,
        problem: { status: 409, title: "", detail: "Titta på det igen." },
      });
      fireEvent.change(to, { target: { value: "3" } });
      fireEvent.click(rows.getByRole("button", { name: "Tilldela" }));
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent(
          "Ärende 32 är inte tilldelat. Titta på det igen.",
        ),
      );
      cleanup();
      await show({ arende: "32", grupp: "liggande" }); // beside an open case there is no room
      expect(screen.queryByRole("button", { name: "Tilldela" })).toBeNull();
    });

    it("shows what someone who is away has, and gives it all to another", async () => {
      const theirs = { state: "tagen", assigned_to: stina };
      let theirIds = [31, 32];
      const list = grouped(
        [item(31, "andra", theirs), item(32, "andra", theirs)],
        {},
        { total: 3 },
      );
      fetchApi.mockImplementation(async (path: string) =>
        path.includes("/tilldela")
          ? {
              total: 2,
              assignees: [],
              revision: "r1",
              items: theirIds,
              can_take: [3, 90],
            }
          : list,
      );
      actions.assignFrom.mockResolvedValue({
        ok: false,
        problem: { status: 409, title: "", detail: "Ärendena har ändrats." },
      });
      await show({ ansvarig: "90" });
      expect(fetchApi.mock.calls.map(([path]) => path)).toEqual([
        "/v2/inkorg/tilldela?from_user=90", // first: what changes after it is refused
        "/v2/inkorg?assigned_to=90&scope=alla&grouped=1",
      ]);
      expect(
        screen.getByRole("heading", { name: "Stina Test har 3 öppna ärenden" }),
      ).toBeVisible();
      expect(screen.getByText(/^1 av dem hör till en genbank/)).toBeVisible();
      expect(link(31)).toBeVisible();
      const all = screen.getByRole("button", { name: "Tilldela 2 ärenden" });
      expect(all).toBeDisabled();
      const to = screen.getByRole("combobox", { name: "Ge alla till" });
      expect(within(to).queryByText("Stina Test")).toBeNull();
      // one who cannot have them all is not offered
      expect(
        within(to)
          .getAllByRole("option")
          .map((o) => o.getAttribute("value")),
      ).toEqual(["", "3"]);
      fireEvent.change(to, { target: { value: "3" } });
      fireEvent.click(all);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ärendena har ändrats.",
      );
      expect(actions.assignFrom).toHaveBeenCalledWith(90, 3, "r1", "prod");
      actions.assignFrom.mockResolvedValue({
        ok: true,
        data: { assigned: [31, 32], undo: "t" },
      });
      await waitFor(() => expect(all).toBeEnabled());
      fireEvent.click(all);
      expect(
        await screen.findByText("2 ärenden gick till Konto 3."),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Tillbaka till hela inkorgen" }),
      ).toHaveAttribute("href", "/stamboken/inkorg");
      expect(screen.queryByText(/genbanker$/)).toBeNull(); // this list is of every genebank
      cleanup();
      theirIds = [31, 40]; // 40 is not in the list: never given away unseen
      await show({ ansvarig: "90" });
      fireEvent.change(screen.getByRole("combobox", { name: "Ge alla till" }), {
        target: { value: "3" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Tilldela 2 ärenden" }),
      );
      await waitFor(() =>
        expect(actions.assignFrom).toHaveBeenLastCalledWith(
          90,
          3,
          "changed",
          "prod",
        ),
      );
    });

    it("asks who is away only of one who may assign", async () => {
      fetchApi.mockResolvedValue(grouped([item(31, "nya")]));
      await show({ scope: "alla", herd: "G12" });
      const who = screen.getByRole("combobox", { name: "Är någon borta?" });
      expect(within(who).queryByText("Konto 3")).toBeNull(); // the reader
      fireEvent.change(who, { target: { value: "90" } });
      expect(push).toHaveBeenCalledWith(
        "/stamboken/inkorg?scope=alla&ansvarig=90",
      );
      cleanup();
      // from the closed cases to that person's open ones
      fetchApi.mockResolvedValue(queue);
      await show({ mode: "klara", order: "newest", offset: "50" });
      fireEvent.change(
        screen.getByRole("combobox", { name: "Är någon borta?" }),
        { target: { value: "90" } },
      );
      expect(push).toHaveBeenLastCalledWith("/stamboken/inkorg?ansvarig=90");
      cleanup();
      // a search shows only some of theirs: "Ge alla till" would give away more than one sees
      fetchApi.mockClear();
      fetchApi.mockResolvedValue(grouped([item(31, "nya")]));
      await show({ ansvarig: "90", herd: "G12" });
      expect(fetchApi.mock.calls).toEqual([
        ["/v2/inkorg?herd_prefix=G12&grouped=1"],
      ]);
      expect(
        screen.queryByRole("combobox", { name: "Ge alla till" }),
      ).toBeNull();
      cleanup();
      role.is_manager = [];
      fetchApi.mockClear();
      await show({ ansvarig: "90" });
      expect(fetchApi.mock.calls).toEqual([["/v2/inkorg?grouped=1"]]);
      expect(screen.queryByRole("combobox")).toBeNull();
    });

    it("names an upload by its photos, once", async () => {
      fetchApi.mockResolvedValue(
        grouped([
          item(31, "nya", { kind: "upload", subject: null, documents: 2 }),
          item(32, "nya", { kind: "upload", subject: null, documents: 0 }),
        ]),
      );
      await show();
      expect(link(31)).toHaveTextContent("2 foton från G12");
      expect(link(31).textContent!.match(/foton/g)).toHaveLength(1);
      expect(link(31)).not.toHaveTextContent(/uppladdning/i);
      expect(link(32)).toHaveTextContent("Uppladdning");
    });

    it("greets with the number that needs you, and one green button: none beside an open case", async () => {
      const list = grouped(
        [
          item(31, "folj"),
          item(32, "folj"),
          item(33, "mina", { state: "tagen", assigned_to: me }),
          item(34, "nya"),
        ],
        {},
        { needs_you: 2 },
      );
      fetchApi.mockImplementation(async (path: string) =>
        /inkorg\/\d+$/.test(path)
          ? { ...row, id: 31, documents: [], events: [] }
          : list,
      );
      const { container } = await show();
      expect(screen.getByText(/2 ärenden behöver dig\./)).toBeVisible();
      const green = () => container.querySelectorAll('[data-first="true"]');
      expect(green()).toHaveLength(1);
      expect(link(31)).toContainElement(green()[0] as HTMLElement);
      cleanup();
      const open = await show({ arende: "31", grupp: "folj" });
      expect(
        open.container.querySelectorAll('[data-first="true"]'),
      ).toHaveLength(0);
      expect(link(31)).toHaveAttribute("aria-current", "true");
      expect(fetchApi.mock.calls.at(-1)?.[0] ?? "").not.toContain("limit");
    });

    it("unfolds and folds a group, and keeps the open case and the other groups", async () => {
      const items = [item(31, "nya"), item(32, "vantar"), item(33, "vantar")];
      fetchApi.mockResolvedValue(grouped(items, { nya: 7, andra: 3 }));
      await show({ visa: "vantar" });
      const toggle = (name: string, text: RegExp) =>
        within(group(name)).getByRole("link", { name: text });
      expect(toggle("Nya att ta", /^Visa alla 7/)).toHaveAttribute(
        "href",
        "/stamboken/inkorg?visa=vantar%2Cnya",
      );
      expect(toggle("Väntar", /^Dölj/)).toHaveAttribute(
        "href",
        "/stamboken/inkorg",
      );
      expect(toggle("Väntar", /^Dölj/)).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(toggle("Andra har hand om", /^Visa/)).toHaveAttribute(
        "href",
        "/stamboken/inkorg?visa=vantar%2Candra",
      );
      expect(
        screen.getByRole("link", { name: "Nya att ta (7)" }),
      ).toHaveAttribute("href", "/stamboken/inkorg?visa=vantar#grupp-nya");
    });

    it("shows all a search found without a way to fold it", async () => {
      fetchApi.mockResolvedValue(grouped([item(31, "andra")]));
      await show({ herd: "G12" });
      expect(
        within(group("Andra har hand om")).getAllByRole("link"),
      ).toHaveLength(1);
      expect(
        screen.getByText("Inget av det som hittades behöver dig"),
      ).toBeVisible();
      cleanup();
      fetchApi.mockResolvedValue(grouped([]));
      await show({ herd: "G12" });
      expect(screen.getByText("Inga ärenden här.")).toBeVisible();
      expect(screen.queryByText(/behöver dig$/)).toBeNull();
    });

    it("does not say that nothing waits when it is in another genebank", async () => {
      fetchApi.mockResolvedValue({ ...grouped([]), needs_you: 3 });
      await show();
      expect(
        screen.getByText("Det som behöver dig hör till en annan genbank"),
      ).toBeVisible();
      expect(screen.queryByText("Inget väntar på dig")).toBeNull();
    });

    it("says which case has a note or a mail that is not saved or sent, but not of the open one", async () => {
      // 34: written while it was one's own; there is no form to go back to
      for (const key of ["31", "32:mejl", "34:mejl", "35:mejl"])
        sessionStorage.setItem(`inkorg:3:prod:${key}`, '{"text":"Ringde"}');
      const list = grouped([
        item(31, "folj"),
        item(32, "nya", {
          state: "tagen",
          assigned_to: { id: 3, name: "Jag" },
        }),
        item(33, "nya"),
        item(34, "nya"),
        // waits for a sale request that has gone on to genbanksansvarig
        item(35, "vantar", {
          state: "vantar_uppfodare",
          assigned_to: { id: 3, name: "Jag" },
          waiting_on: { to: "genbanksansvarig", herd: null },
          waits_for_sales: true,
        }),
      ]);
      fetchApi.mockImplementation(async (path: string) =>
        path === "/v2/inkorg/31"
          ? { ...row, id: 31, documents: [], events: [] }
          : list,
      );
      const unsaved = () =>
        [31, 32, 33, 34, 35].filter((id) =>
          link(id).textContent?.includes(
            "skrivit något som inte är sparat eller skickat",
          ),
        );
      await show();
      expect(unsaved()).toEqual([31, 32]);
      cleanup();
      await show({ arende: "31" });
      expect(unsaved()).toEqual([32]);
      sessionStorage.clear();
    });

    it("goes on from where the open case stood, also when it has moved or closed", async () => {
      const list = grouped([item(31, "nya")], { nya: 9 });
      fetchApi.mockImplementation(async (path: string) =>
        path === "/v2/inkorg/17"
          ? { ...row, id: 17, documents: [], events: [] }
          : list,
      );
      await show({ arende: "17", grupp: "beslut" });
      expect(
        screen.getByRole("link", { name: /^Visa alla 9/ }),
      ).toHaveAttribute(
        "href",
        expect.stringContaining("arende=17&grupp=beslut"),
      );
    });

    it("leaves the order of the closed cases there, and keeps the unfolded groups", async () => {
      fetchApi.mockResolvedValue({ ...queue, items: [] });
      await show({ mode: "klara", order: "newest", visa: "nya" });
      expect(
        screen.getByRole("link", { name: /Tillbaka till öppna ärenden/ }),
      ).toHaveAttribute("href", "/stamboken/inkorg?visa=nya");
    });

    it("hides the handler from a Tyck till report when they sent the case", async () => {
      const sent = { assigned_to: stina, sender: stina };
      fetchApi.mockResolvedValue(
        grouped([item(31, "folj", sent), item(32, "andra", sent)]),
      );
      await show({ visa: "andra" });
      for (const name of screen.getAllByText(/Stina Test/, {
        ignore: "option",
      }))
        expect(name.closest('[data-tyck-till="dolj"]')).not.toBeNull();
    });

    it("says when nothing waits, and offers a new case only when there is one", async () => {
      fetchApi.mockResolvedValue(grouped([item(31, "nya")]));
      await show();
      expect(screen.getByText("Inget väntar på dig")).toBeVisible();
      expect(screen.getByText(/kan du ta ett nytt ärende/)).toBeVisible();
      expect(screen.getByText(/Inget behöver dig just nu/)).toBeVisible();
      cleanup();
      fetchApi.mockResolvedValue(grouped([]));
      await show();
      expect(screen.getByText("Inget väntar på dig")).toBeVisible();
      expect(screen.queryByText(/kan du ta ett nytt ärende/)).toBeNull();
    });

    it("goes to the next case with its group, and to a free one the search lacks without the search", async () => {
      const list = grouped(
        [item(17, "folj")],
        {},
        {
          next_in_list: { id: 18, group: "mina" },
          next_untaken: [25],
        },
      );
      fetchApi.mockImplementation(async (path: string) =>
        path === "/v2/inkorg/17"
          ? { ...row, id: 17, documents: [], events: [] }
          : list,
      );
      await show({ arende: "17", grupp: "nytt", herd: "G12", visa: "nya" });
      expect(fetchApi.mock.calls[0][0]).toMatch(/group=nytt/);
      expect(
        screen.getByRole("link", { name: "Nästa ärende" }),
      ).toHaveAttribute(
        "href",
        // the next row was folded away: its group is unfolded, so that it is there to go back to
        "/stamboken/inkorg?visa=nya%2Cmina&herd=G12&arende=18&grupp=mina",
      );
      expect(
        screen.getByRole("link", { name: "Nästa lediga ärende" }),
      ).toHaveAttribute(
        "href",
        "/stamboken/inkorg?visa=nya&arende=25&grupp=nya",
      );
      expect(
        screen.getByRole("link", { name: "Tillbaka till listan" }),
      ).toHaveAttribute("href", "/stamboken/inkorg?visa=nya&herd=G12");
    });

    it("moves with the arrows from one group to the next", async () => {
      fetchApi.mockResolvedValue(
        grouped([item(31, "folj"), item(32, "nya"), item(33, "nya")], {
          folj: 9,
        }),
      );
      await show();
      link(31).focus();
      fireEvent.keyDown(link(31), { key: "ArrowDown" });
      expect(link(32)).toHaveFocus(); // not "Visa alla 9"
      fireEvent.keyDown(link(32), { key: "ArrowUp" });
      expect(link(31)).toHaveFocus();
    });
  });
});
