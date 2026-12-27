import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
import { removeListing } from "@/app/(app)/(public)/annonser/actions";
import { fields, listing, rabbit, underlag, viewer } from "./fixtures";

const switchMode = vi.hoisted(() => vi.fn());
vi.mock("@/components/shell/ModeSwitch.client", () => ({ switchMode }));
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({
  removeListing: vi.fn(async () => ({ ok: true })),
}));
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
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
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
    if (path === "/v2/marknad/7/redigera")
      return {
        state: "publik",
        reason: null,
        expires_at: "2027-03-01T10:00:00+00:00",
        fields: fields(),
        underlag: underlag(),
      };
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
    await expect(EditPage(params("7"))).rejects.toThrow("NOT_FOUND");
    await expect(
      NewPage({
        searchParams: Promise.resolve({ kanin: "G9001-2601", id: "1" }),
      }),
    ).rejects.toThrow("NOT_FOUND");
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

  it("the rules say when a kit may leave its mother", async () => {
    render(await RulesPage());
    expect(
      screen.getByText(/tidigast när den är 6 veckor.*runt 8 veckor/),
    ).toBeTruthy();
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

  it("asks only a reader who is not signed in to join and advertise", async () => {
    answer = async () => ({ ads: [] });
    const invitation = () =>
      screen.queryByRole("heading", { name: "Vill du också annonsera här?" });
    render(await ListPage());
    expect(invitation()).toBeNull();
    cleanup();

    const refuse = (status: number) => () => {
      throw new ApiError({ status, title: "", detail: "" });
    };
    account = refuse(503); // not known who it is: the ads are still shown
    render(await ListPage());
    expect(screen.getByRole("heading", { name: "Annonser" })).toBeTruthy();
    expect(invitation()).toBeNull();
    cleanup();

    account = refuse(401);
    render(await ListPage());
    expect(invitation()).toBeTruthy();
    const href = (name: string) =>
      screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Bli medlem")).toBe("/bli-medlem");
    expect(href("Logga in")).toBe("/auth/sign-in?return_to=/annonser");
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

  it("leaves nothing of a guest's code step to a reader who may only phone", async () => {
    sessionStorage.setItem(
      "marknad:svar:ingen:7",
      JSON.stringify({
        body: "Hej",
        email: "gast@example.com",
        step: "code",
        sent: { messageId: 1, replyTo: "gast@example.com" },
        until: Date.now() + 60_000,
        codeUntil: Date.now() + 60_000,
      }),
    );
    const page = render(await AdPage(params("7")));
    expect(screen.getByText(/gast@example\.com/)).toBeTruthy();
    reader = viewer({ signed_in: true, can_message: false, has_phone: true });
    page.rerender(await AdPage(params("7")));
    expect(screen.queryByText(/gast@example\.com/)).toBeNull();
    sessionStorage.clear();
  });

  it("says that the seller's ad has run out also when the edit view is refused", async () => {
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    const before = api.getMockImplementation()!;
    api.mockImplementation((async (path: string) => {
      if (path === "/v2/marknad/7/redigera") return gone();
      if (path === "/v2/marknad/7")
        return {
          ...listing({ expires_at: "2020-01-01T10:00:00+00:00" }),
          viewer: reader,
        };
      return before(path);
    }) as typeof fetchApi);
    render(await AdPage(params("7")));
    expect(
      screen.getByText("Annonsen har gått ut. Ingen annan ser den."),
    ).toBeTruthy();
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

  it.each(["egen", "forening"] as const)(
    "puts the receipt in place of the ad after a removal as %s, and focuses it",
    async (removes_as) => {
      reader = viewer({
        signed_in: true,
        is_advertiser: removes_as === "egen",
        removes_as,
      });
      vi.mocked(removeListing).mockResolvedValue({ ok: true });
      render(await AdPage(params("7")));
      const press = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Ta bort annonsen" }),
        );
      press();
      press();
      const receipt = await screen.findByText("Annonsen är borttagen.");
      // the text is there before the effect that focuses it
      await waitFor(() => expect(document.activeElement).toBe(receipt));
      expect(screen.queryByRole("heading")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByText("Det här är din annons.")).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "Se alla annonser" })
          .getAttribute("href"),
      ).toBe("/annonser");
    },
  );

  const sellers = (view: object = {}) => {
    reader = viewer({
      signed_in: true,
      is_advertiser: true,
      removes_as: "egen",
    });
    const before = api.getMockImplementation()!;
    api.mockImplementation((async (path: string) => {
      if (path !== "/v2/marknad/7/redigera") return before(path);
      return {
        state: "publik",
        reason: null,
        expires_at: "2027-03-01T10:00:00+00:00",
        fields: fields(),
        underlag: underlag(),
        ...view,
      };
    }) as typeof fetchApi);
  };

  it.each([
    [{}, "Publicerad till 1 mars 2027."],
    [{ state: "utgangen" }, "Annonsen har gått ut. Ingen annan ser den."],
    [{ state: "vilar", reason: "sald" }, "Såld. Ingen annan ser annonsen."],
    [
      { state: "vilar", reason: "utan_intyg" },
      "Kaninen saknar intyg. Ingen annan ser annonsen.",
    ],
    [{ state: "vilar", reason: "borta" }, "Annonsen visas inte just nu."],
  ])("tells the seller how the ad is: %o", async (view, line) => {
    sellers(view);
    render(await AdPage(params("7")));
    expect(screen.getByText(line)).toBeTruthy();
  });

  it("offers the change of mode instead of the sale from the testmiljö", async () => {
    sellers();
    jar.set("sb_mode", "demo");
    switchMode.mockResolvedValue("switched");
    render(await AdPage(params("7")));
    expect(
      screen.queryByRole("link", { name: "Registrera försäljningen" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Byt till riktiga stamboken" }),
    );
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(switchMode).toHaveBeenCalledWith("prod");
  });

  it("says where to write when the account cannot leave the testmiljö", async () => {
    sellers();
    jar.set("sb_mode", "demo");
    account = () => ({ id: 5, v2_prod_access: false });
    render(await AdPage(params("7")));
    expect(screen.queryByRole("button", { name: /Byt till/ })).toBeNull();
    expect(
      screen.getByText(/inte tillgång till den riktiga stamboken/),
    ).toBeTruthy();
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

  it("does not call a server that does not answer a missing page", async () => {
    api.mockRejectedValue(new TypeError("fetch failed"));
    await expect(EditPage(params("7"))).rejects.toThrow("fetch failed");
    await expect(
      NewPage({
        searchParams: Promise.resolve({ kanin: "G9001-2601", id: "1" }),
      }),
    ).rejects.toThrow("fetch failed");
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

  it.each([{ kanin: "G9001-2601", id: "1" }, { kull: "12" }])(
    "goes on with the draft there is, from %o",
    async (from) => {
      const before = api.getMockImplementation()!;
      api.mockImplementation((async (path: string) =>
        /underlag/.test(path)
          ? underlag({ draft: 9 })
          : before(path)) as typeof fetchApi);
      await expect(
        NewPage({ searchParams: Promise.resolve(from) }),
      ).rejects.toThrow("REDIRECT /stamboken/annonser/9");
    },
  );

  it("mounts the form anew for another account, which gets nothing of what the first one wrote", async () => {
    const before = api.getMockImplementation()!;
    api.mockImplementation((async (path: string) =>
      /underlag/.test(path) ? underlag() : before(path)) as typeof fetchApi);
    // HostGate > ListingForm
    const formKey = async (id: number, page: () => Promise<ReactElement>) => {
      account = () => ({ id });
      const gate = (await page()) as ReactElement<{ children: ReactElement }>;
      const form = gate.props.children.props as { children: ReactElement };
      return form.children.key;
    };
    const create = () =>
      NewPage({
        searchParams: Promise.resolve({ kanin: "G9001-2601", id: "1" }),
      });
    for (const page of [() => EditPage(params("7")), create]) {
      const first = await formKey(5, page);
      expect(first).toBeTruthy();
      expect(await formKey(6, page)).not.toBe(first);
    }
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
    expect(screen.getByText("Utkast. Ingen annan ser annonsen.")).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Registrera försäljningen" }),
    ).toBeNull();
  });
});
