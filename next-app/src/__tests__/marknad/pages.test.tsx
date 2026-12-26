import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ApiError, fetchApi } from "@/lib/api";
import AdPage, {
  generateMetadata,
} from "@/app/(app)/(public)/annonser/[id]/page";
import Gone from "@/app/(app)/(public)/annonser/[id]/not-found";
import ListPage from "@/app/(app)/(public)/annonser/page";
import RulesPage from "@/app/(app)/(public)/annonser/regler/page";
import LinkPage from "@/app/(app)/(public)/annonser/forlang/page";
import EditPage from "@/app/(app)/stamboken/(dashboard)/annonser/[id]/page";
import NewPage from "@/app/(app)/stamboken/(dashboard)/annonser/ny/page";
import ErrorPage from "@/app/(app)/(public)/annonser/error";
import { fields, listing, rabbit, underlag, viewer } from "./fixtures";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "example.test" }),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { value: jar.get(name) } : undefined,
  }),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  unstable_isUnrecognizedActionError: () => false,
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ refresh }),
}));

afterEach(cleanup);
const api = vi.mocked(fetchApi);
let enabled = true;
let answer: () => Promise<unknown>;
let reader: ReturnType<typeof viewer>;
let account: () => unknown;
let senderAnswer: () => unknown;
beforeEach(() => {
  enabled = true;
  jar.clear();
  reader = viewer();
  account = () => ({ id: 5, v2_prod_access: true });
  senderAnswer = () => ({
    lines: ["Medlem i föreningen."],
    reply_to: "m@example.com",
  });
  answer = async () => ({
    ...listing({
      body: "Lugn hona.",
      rabbits: [rabbit({ photos: [{ id: "p1", photographer: null }] })],
    }),
    viewer: reader,
  });
  api.mockReset();
  api.mockImplementation((async (path: string) => {
    if (path === "/v2/marknad/status") return { enabled };
    if (!enabled) return gone();
    if (path === "/user") return account();
    if (path === "/v2/marknad/7/avsandare") return senderAnswer();
    return answer();
  }) as typeof fetchApi);
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const gone = async () => {
  throw new ApiError({ status: 404, title: "Not Found", detail: "" });
};

describe("the public pages", () => {
  it("the metadata is fetched without cookies", async () => {
    const meta = await generateMetadata(params("7"));
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith("/v2/marknad/7", {
      byHost: true,
      credentials: "omit",
    });
    expect(meta.title).toBe("Testa");
    expect(meta.openGraph?.images).toEqual([
      "/api/v2/marknad/7/bild/p1?s=stor",
    ]);
  });

  it('is titled "Annons" when an outsider cannot see the ad', async () => {
    answer = gone;
    expect(await generateMetadata(params("7"))).toEqual({ title: "Annons" });
    expect(await generateMetadata(params("x"))).toEqual({ title: "Annons" });
  });

  it("answers not found for a removed ad, and for an address that is no number", async () => {
    await expect(AdPage(params("x"))).rejects.toThrow("NOT_FOUND");
    expect(api).not.toHaveBeenCalledWith(
      expect.stringMatching("x"),
      expect.anything(),
    );
    answer = gone;
    await expect(AdPage(params("7"))).rejects.toThrow("NOT_FOUND");
    render(await Gone());
    expect(
      screen.getByRole("heading", { name: "Annonsen finns inte längre" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Se alla annonser" })
        .getAttribute("href"),
    ).toBe("/annonser");
  });

  it("has no link to the ads when the feature is off", async () => {
    enabled = false;
    await expect(ListPage()).rejects.toThrow("NOT_FOUND");
    await expect(AdPage(params("7"))).rejects.toThrow("NOT_FOUND");
    await expect(RulesPage()).rejects.toThrow("NOT_FOUND");
    render(await Gone());
    expect(
      screen.getByRole("heading", { name: "Sidan kunde inte hittas" }),
    ).toBeTruthy();
    expect(document.querySelector("a[href^='/annonser']")).toBeNull();
  });

  it("does not call a server that fails a missing page", async () => {
    const down = new ApiError({ status: 503, title: "", detail: "" });
    api.mockRejectedValue(down);
    await expect(ListPage()).rejects.toBe(down);
    await expect(AdPage(params("7"))).rejects.toBe(down);
    await expect(RulesPage()).rejects.toBe(down);
    api.mockRejectedValue(new TypeError("fetch failed"));
    expect(await generateMetadata(params("7"))).toEqual({ title: "Annons" });
  });

  it("offers to try again when the ads cannot be fetched", () => {
    const retry = vi.fn();
    render(<ErrorPage error={new Error("x")} retry={retry} />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Vi kunde inte hämta annonserna. Försök igen.",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(retry).toHaveBeenCalled();
  });

  it("cuts the share text between characters, not inside one", async () => {
    answer = async () => listing({ body: `${"a".repeat(159)}🐇🐇` });
    const meta = await generateMetadata(params("7"));
    expect(meta.description).toBe(`${"a".repeat(159)}🐇`);
  });

  it("lists with the source of the towns", async () => {
    answer = async () => ({ ads: [listing()] });
    render(await ListPage());
    expect(screen.getByText("Orter: GeoNames, CC BY 4.0")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Testa");
  });

  it("asks who is signed in of the host's database, and offers Byt e-post in its mode only", async () => {
    reader = viewer({ signed_in: true, is_member: true });
    render(await AdPage(params("7")));
    expect(api).toHaveBeenCalledWith("/user", { byHost: true });
    expect(api).toHaveBeenCalledWith("/v2/marknad/7/avsandare", {
      byHost: true,
    });
    expect(screen.getByRole("link", { name: "Byt e-post" })).toBeTruthy();
    cleanup();
    jar.set("sb_mode", "demo");
    render(await AdPage(params("7")));
    expect(screen.queryByRole("link", { name: "Byt e-post" })).toBeNull();
  });

  it("gives another account nothing of what the first one wrote", async () => {
    reader = viewer({ signed_in: true, is_member: true });
    const page = render(await AdPage(params("7")));
    const message = () =>
      screen.getByLabelText("Meddelande") as HTMLTextAreaElement;
    fireEvent.change(message(), { target: { value: "Första säljarens" } });
    account = () => ({ id: 6, v2_prod_access: true });
    page.rerender(await AdPage(params("7")));
    expect(message().value).toBe("");
  });

  it("gives the advertiser the removal and no form, others the form and Anmäl", async () => {
    render(await AdPage(params("7")));
    expect(screen.getByRole("button", { name: "Anmäl annonsen" })).toBeTruthy();
    expect(screen.getByLabelText("Meddelande")).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith("/user", expect.anything());
    cleanup();
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    render(await AdPage(params("7")));
    expect(screen.getByText("Det här är din annons.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Ta bort annonsen" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Meddelande")).toBeNull();
    expect(screen.queryByRole("button", { name: "Anmäl annonsen" })).toBeNull();
  });

  it("gives the advertiser the way to the sale dialog of each rabbit in the ad", async () => {
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    const before = api.getMockImplementation()!;
    api.mockImplementation((async (path: string) => {
      if (path !== "/v2/marknad/7/redigera") return before(path);
      return {
        fields: fields(),
        underlag: underlag(),
      };
    }) as typeof fetchApi);
    render(await AdPage(params("7")));
    expect(
      screen
        .getByRole("link", { name: "Registrera försäljningen" })
        .getAttribute("href"),
    ).toBe("/stamboken/individ/G9001-2601?salj=1&miljo=prod&kanin=1");
  });

  it("shows the ad when the reader's account cannot be fetched, and no outsider's form", async () => {
    reader = viewer({ signed_in: true, is_member: true });
    const down = () => {
      throw new ApiError({ status: 503, title: "", detail: "" });
    };
    for (const fail of ["account", "sender"] as const) {
      account = fail === "account" ? down : () => ({ id: 5 });
      senderAnswer = down;
      render(await AdPage(params("7")));
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Testa",
      );
      expect(screen.queryByLabelText("Meddelande")).toBeNull();
      expect(screen.queryByLabelText("Din e-post")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
      expect(refresh).toHaveBeenCalled();
      refresh.mockClear();
      cleanup();
    }
  });

  it("offers Byt e-post only to an account with access to the real Stamboken", async () => {
    reader = viewer({ signed_in: true, is_member: true });
    account = () => ({ id: 5, v2_prod_access: false });
    render(await AdPage(params("7")));
    expect(screen.queryByRole("link", { name: "Byt e-post" })).toBeNull();
    expect(screen.getByText(/Fel adress\?/)).toBeTruthy();
  });

  it("gives the association the removal and no Anmäl", async () => {
    reader = viewer({ signed_in: true, removes_as: "forening" });
    render(await AdPage(params("7")));
    expect(
      screen.getByRole("button", { name: "Ta bort annonsen" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Anmäl annonsen" })).toBeNull();
  });

  it("leaves only the receipt of the owner's banner after the removal", async () => {
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    render(await AdPage(params("7")));
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    fireEvent.click(screen.getByRole("button", { name: "Ta bort annonsen" }));
    await screen.findByText("Annonsen är borttagen.");
    expect(screen.queryByText("Det här är din annons.")).toBeNull();
    expect(screen.queryByRole("link", { name: "Ändra annonsen" })).toBeNull();
  });

  it("has the link's page also when the server does not answer", async () => {
    api.mockRejectedValue(new TypeError("fetch failed"));
    await expect(LinkPage()).resolves.toBeTruthy();
  });
});

describe("the seller's pages", () => {
  it("answers not found for an ended ad", async () => {
    api.mockImplementation((async (path: string) => {
      if (path === "/v2/marknad/status") return { enabled: true };
      if (path === "/user") return { id: 5 };
      return { state: "borttagen", fields: fields(), underlag: underlag() };
    }) as typeof fetchApi);
    await expect(EditPage(params("7"))).rejects.toThrow("NOT_FOUND");
  });

  it("asks the host's database for the form's underlag and the edit view", async () => {
    api.mockImplementation((async (path: string) => {
      if (path === "/v2/marknad/status") return { enabled: true };
      if (path === "/user") return { id: 5 };
      return { state: "utkast", fields: fields(), underlag: underlag() };
    }) as typeof fetchApi);
    await EditPage(params("7"));
    await NewPage({
      searchParams: Promise.resolve({ kanin: "G9001-2601", id: "1" }),
    });
    const calls = api.mock.calls.filter(([path]) =>
      /redigera|underlag/.test(path),
    );
    expect(calls).toHaveLength(2);
    for (const [, options] of calls) expect(options?.byHost).toBe(true);
  });

  it("offers no sale link on the seller's draft", async () => {
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    const before = api.getMockImplementation()!;
    api.mockImplementation((async (path: string) => {
      if (path === "/v2/marknad/7/redigera")
        return { fields: fields(), underlag: underlag() };
      if (path === "/v2/marknad/7")
        return { ...listing({ published_at: null }), viewer: reader };
      return before(path);
    }) as typeof fetchApi);
    render(await AdPage(params("7")));
    expect(
      screen.queryByRole("link", { name: "Registrera försäljningen" }),
    ).toBeNull();
  });
});
