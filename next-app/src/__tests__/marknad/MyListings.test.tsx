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
  title: "G9001-2601 Greta",
  ended_note: null,
  state: "publik",
  reason: null,
  expires_at: "2027-03-23T10:00:00+00:00",
  updated_at: "2026-12-23T10:00:00+00:00",
  advertiser_name: "Testa Testsson",
  mine: true,
  ...over,
});
const show = (over: Partial<OwnListing> = {}) =>
  render(<MyListings listings={[row(over)]} account={5} host="prod" />);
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
      { state: "utkast", expires_at: null },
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
      { state: "vilar", reason: "sald" },
      "Kaninen är såld.",
      ["Se", "Ändra", "Förläng 90 dagar", "Ta bort annonsen"],
    ],
    [
      "gone",
      { state: "vilar", reason: "borta" },
      "Kaninen finns inte längre i besättningen.",
      ["Se", "Ändra", "Förläng 90 dagar", "Ta bort annonsen"],
    ],
    [
      "in a newer ad",
      { state: "vilar", reason: "annan_annons" },
      "Kaninen finns i en nyare annons.",
      ["Se", "Ändra", "Förläng 90 dagar", "Ta bort annonsen"],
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

  it("puts ended and removed ads last and keeps the server's order", () => {
    const states = ["borttagen", "utgangen", "publik", "nekad", "utkast"];
    render(
      <MyListings
        listings={states.map((state, id) =>
          row({ id, title: state, state: state as OwnListing["state"] }),
        )}
        account={5}
        host="prod"
      />,
    );
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["publik", "utkast", "borttagen", "utgangen", "nekad"]);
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
      return { ads: [row()] };
    }) as typeof fetchApi);
    removeListing.mockResolvedValue({ ok: true });
    sessionStorage.setItem("marknad:5:prod:7", "{}");
    render(await ListPage()); // the mode cookie says demo, the host is production's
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
