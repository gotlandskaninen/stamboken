import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import ListPage from "@/app/(app)/stamboken/(dashboard)/annonser/page";
import { MyListings } from "@/components/marknad/MyListings.client";
import { ModeProvider } from "@/lib/mode-context";
import type { Mode } from "@/lib/mode";
import { fetchApi } from "@/lib/api";
import type { OwnListing } from "@/lib/marknad";

const { extendListing, removeListing, refresh } = vi.hoisted(() => ({
  extendListing: vi.fn(),
  removeListing: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/annonser/actions", () => ({
  extendListing,
}));
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({ removeListing }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "example.test" }),
  cookies: async () => ({ get: () => ({ value: "demo" }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const row = (over: Partial<OwnListing> = {}): OwnListing => ({
  id: 7,
  kind: "salj",
  title: "G9001-2601 Greta",
  ended_note: null,
  state: "publik",
  reason: null,
  expires_at: "2027-03-23T10:00:00+00:00",
  extendable: true,
  advertiser_name: "Testa Testsson",
  mine: true,
  ...over,
});
const list = (
  listings: OwnListing[],
  {
    mode = "prod",
    host = "prod",
    sale = "kan",
  }: {
    mode?: Mode;
    host?: Mode;
    sale?: React.ComponentProps<typeof MyListings>["sale"];
  } = {},
) =>
  render(
    <ModeProvider mode={mode}>
      <MyListings listings={listings} account={5} host={host} sale={sale} />
    </ModeProvider>,
  );
const show = (over: Partial<OwnListing> = {}) => list([row(over)]);
const controls = () =>
  [...screen.queryAllByRole("link"), ...screen.queryAllByRole("button")]
    .map((el) => el.textContent)
    .filter((text) => text !== "Se alla annonser" && text !== "Min besättning");

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Mina annonser", () => {
  it.each<[string, Partial<OwnListing>, string, string[]]>([
    [
      "utkast",
      { state: "utkast", expires_at: null, extendable: false },
      "Utkast, inte publicerad",
      ["Ändra", "Ta bort annonsen"],
    ],
    [
      "publik",
      {},
      "Publicerad till 23 mars 2027",
      ["Se", "Ändra", "Förläng 90 dagar", "Ta bort annonsen"],
    ],
    [
      "sold",
      { state: "vilar", reason: "sald", extendable: false },
      "Kaninen är såld.",
      ["Ändra", "Ta bort annonsen"],
    ],
    [
      "gone",
      { state: "vilar", reason: "borta", extendable: false },
      "Kaninen finns inte längre i besättningen.",
      ["Ändra", "Ta bort annonsen"],
    ],
    [
      "without a certificate",
      { state: "vilar", reason: "utan_intyg", extendable: false },
      "Kaninen saknar intyg. Ingen annan ser annonsen.",
      ["Ändra", "Ta bort annonsen"],
    ],
    [
      "in a newer ad",
      { state: "vilar", reason: "annan_annons", extendable: false },
      "Det finns en nyare annons.",
      ["Se", "Ändra", "Ta bort annonsen"],
    ],
    [
      "no right left",
      { state: "vilar", reason: "ratt" },
      "Du har inte längre tillgång till besättningen.",
      ["Ta bort annonsen"],
    ],
    [
      "expired and no right left",
      { state: "utgangen", reason: "ratt" },
      "Du har inte längre tillgång till besättningen.",
      ["Ta bort annonsen"],
    ],
    [
      "no access to the real Stamboken",
      { reason: "atkomst" },
      "Ditt konto har inte tillgång till riktiga Stamboken än.",
      ["Ta bort annonsen"],
    ],
    [
      "expired",
      { state: "utgangen" },
      "Gick ut 23 mars 2027",
      ["Se", "Ändra", "Förläng 90 dagar", "Ta bort annonsen"],
    ],
    [
      "expired and sold",
      { state: "utgangen", reason: "sald", extendable: false },
      "Kaninen är såld.",
      ["Ändra", "Ta bort annonsen"],
    ],
    ["removed", { state: "borttagen" }, "Borttagen", []],
    [
      "refused",
      { state: "nekad", ended_note: "Bilden visar en annan kanin." },
      "Bilden visar en annan kanin.",
      [],
    ],
    [
      "another's",
      { mine: false },
      "Står på Testa Testsson.",
      ["Se", "Ta bort annonsen"],
    ],
    [
      "another's draft",
      { mine: false, state: "utkast" },
      "Står på Testa Testsson.",
      ["Ta bort annonsen"],
    ],
  ])("%s", (_, over, says, offered) => {
    show(over);
    expect(screen.getByText(says, { exact: false })).toBeInTheDocument();
    expect(controls()).toEqual(offered);
  });

  it("Förläng 90 dagar calls forlang", async () => {
    extendListing.mockResolvedValue({
      ok: true,
      expires_at: "2027-03-26T10:00:00+00:00",
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Förläng 90 dagar" }));
    expect(
      await screen.findByText("Annonsen ligger uppe till 26 mars 2027."),
    ).toBeInTheDocument();
    expect(extendListing).toHaveBeenCalledWith(7);
    expect(refresh).toHaveBeenCalled();
  });

  it("puts the ads that are over last, and the removed ones under a closed heading", () => {
    const states = ["borttagen", "utgangen", "publik", "nekad", "utkast"];
    list(
      states.map((state, id) =>
        row({ id, title: state, state: state as OwnListing["state"] }),
      ),
    );
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["publik", "utkast", "utgangen", "nekad", "borttagen"]);
    const earlier = screen
      .getByText("Tidigare annonser (1)")
      .closest("details")!;
    expect(earlier.open).toBe(false);
    expect(earlier).toHaveTextContent("borttagen");
    expect(earlier).not.toHaveTextContent("nekad");
  });

  it("has no heading for earlier ads without any", () => {
    show();
    expect(screen.queryByText(/Tidigare annonser/)).toBeNull();
  });

  it("sends only who may advertise a rabbit to its page", () => {
    list([]);
    expect(
      screen.getByText(
        "Börja på kaninens sida, eller på kullen under Kullar och parningar.",
      ),
    ).toBeInTheDocument();
    const notLinked =
      "Ditt konto är inte kopplat till medlemsregistret. Mejla stamboken@gotlandskaninen.se.";
    expect(screen.queryByText(notLinked)).toBeNull();
    for (const [sale, text] of [
      ["ej_kopplad", notLinked],
      [
        "ingen_ratt",
        "Ditt konto får inte annonsera för besättningen. Mejla stamboken@gotlandskaninen.se.",
      ],
      ["atkomst", "Ditt konto har inte tillgång till riktiga Stamboken än."],
    ] as const) {
      cleanup();
      list([], { sale });
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Min besättning" })).toBeNull();
    }
    cleanup();
    list([], { sale: null });
    expect(screen.queryByText(notLinked)).toBeNull();
    expect(screen.getByText("Du har inga annonser.")).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Börja på kaninens sida, eller på kullen under Kullar och parningar.",
      ),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Min besättning" })).toBeNull();
  });

  const REAL = "Annonserna är riktiga, också när du är i testmiljön.";

  it("says that the ads are real to who is in the testmiljö, also before a removal", () => {
    list([row()], { mode: "demo" });
    expect(screen.getAllByText(REAL)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    expect(screen.getAllByText(REAL)).toHaveLength(2);
  });

  it.each([
    ["prod", "prod"],
    ["demo", "demo"],
    ["prod", "demo"],
  ] as const)("says nothing of it with mode %s on host %s", (mode, host) => {
    list([row()], { mode, host });
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    expect(screen.queryByText(REAL)).toBeNull();
  });

  it("says that the reader is signed out, with the way back", async () => {
    extendListing.mockResolvedValue({
      ok: false,
      status: 401,
      error: "Logga in.",
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Förläng 90 dagar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Du är utloggad. Logga in och försök igen.",
    );
    expect(screen.getByRole("link", { name: "Logga in" })).toHaveAttribute(
      "href",
      `/auth/sign-in?return_to=${encodeURIComponent("/")}`,
    );
  });

  it("shows why it cannot be extended, with the way to change it", async () => {
    extendListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "town",
      error: "Välj en ort.",
    });
    show();
    fireEvent.click(screen.getByRole("button", { name: "Förläng 90 dagar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Välj en ort.");
    expect(
      screen.getByRole("link", { name: "Ändra annonsen" }),
    ).toHaveAttribute("href", "/stamboken/annonser/7");
  });

  it("Mina annonser works in the other mode", async () => {
    vi.mocked(fetchApi).mockImplementation((async (path: string) => {
      if (path === "/v2/marknad/status") return { enabled: true };
      if (path === "/user") return { id: 5 };
      return { ads: [row()], sale: "kan" };
    }) as typeof fetchApi);
    removeListing.mockResolvedValue({ ok: true });
    sessionStorage.setItem("marknad:5:prod:7", "{}");
    // the mode cookie says demo, the host is production's
    render(<ModeProvider mode="demo">{await ListPage()}</ModeProvider>);
    for (const [, options] of vi.mocked(fetchApi).mock.calls)
      expect(options?.byHost).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    await waitFor(() => expect(removeListing).toHaveBeenCalledWith(7, ""));
    expect(
      await screen.findByText("Annonsen är borttagen."),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem("marknad:5:prod:7")).toBeNull();
    // nothing left to press on an ad that is gone
    expect(screen.queryByRole("link", { name: "Ändra" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Förläng 90 dagar" }),
    ).toBeNull();
  });
});

it("says when Förläng did not get through", async () => {
  extendListing.mockRejectedValue(new TypeError("Failed to fetch"));
  show();
  fireEvent.click(screen.getByRole("button", { name: "Förläng 90 dagar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Det gick inte. Kontrollera att du har internet och försök igen.",
  );
});

it("does not tell the owner that a keeper's lost right is theirs", () => {
  show({ mine: false, state: "vilar", reason: "ratt" });
  expect(screen.getByText("Står på Testa Testsson.")).toBeInTheDocument();
  expect(screen.queryByText(/Du har inte längre tillgång/)).toBeNull();
  expect(controls()).toEqual(["Ta bort annonsen"]);
});
