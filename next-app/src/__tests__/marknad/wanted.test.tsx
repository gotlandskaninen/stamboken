import "@testing-library/jest-dom/vitest";
import React, { type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@/i18n";
import AdPage from "@/app/(app)/(public)/annonser/[id]/page";
import ListPage from "@/app/(app)/(public)/annonser/page";
import EditPage from "@/app/(app)/stamboken/(dashboard)/annonser/[id]/page";
import NewPage from "@/app/(app)/stamboken/(dashboard)/annonser/ny/page";
import MinePage from "@/app/(app)/stamboken/(dashboard)/annonser/page";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import { ListingList } from "@/components/marknad/ListingList";
import { navItemsFor } from "@/components/shell/nav-items";
import { ApiError, fetchApi } from "@/lib/api";
import { ModeProvider } from "@/lib/mode-context";
import {
  listing,
  preview,
  underlag,
  viewer,
  wanted,
  wantedFields,
} from "./fixtures";

const actions = vi.hoisted(() => ({
  createListing: vi.fn(),
  updateListing: vi.fn(),
  previewListing: vi.fn(),
  publishListing: vi.fn(),
  extendListing: vi.fn(),
  isPublished: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/annonser/actions", () => actions);
vi.mock("@/app/(app)/(public)/annonser/actions", () => ({}));
vi.mock("@/components/individual/RabbitPhotos", () => ({
  RabbitPhotos: () => null,
}));
vi.mock("@/components/shell/ModeSwitch.client", () => ({
  useModeSwitch: () => ({ label: "Byt" }),
  ModeSwitchButton: () => null,
  switchMode: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
let host = "example.test";
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host }),
  cookies: async () => ({ get: () => ({ value: "prod" }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));

const refuse = (status: number, detail: string) => {
  throw new ApiError({ status, title: "Nej", detail });
};
let account: object | null;
let member: boolean;
let count: number;
let mine: object[];
let reader: ReturnType<typeof viewer>;
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  host = "example.test";
  account = { id: 5, is_owner: null, is_manager: null, is_admin: false };
  member = true;
  count = 3;
  mine = [];
  reader = viewer();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ towns: [] }) })),
  );
  vi.mocked(fetchApi).mockImplementation((async (path: string) => {
    if (path === "/v2/marknad/status") return { enabled: true };
    if (path === "/user") return account ?? refuse(401, "");
    if (path === "/v2/marknad") return { ads: [wanted()] };
    if (path === "/v2/marknad/mina") return { ads: mine, sale: null };
    if (path === "/v2/marknad/underlag?typ=sok")
      return member
        ? underlag({ rabbits: [] })
        : refuse(403, "Bara medlemmar kan skriva en annons.");
    if (path === "/v2/marknad/koharen") return { count };
    if (path === "/v2/marknad/7/avsandare")
      return { lines: ["Medlem."], reply_to: "m@example.com" };
    if (path === "/v2/marknad/7/redigera")
      return {
        kind: "sok",
        state: "publik",
        reason: null,
        updated_at: "x",
        expires_at: "2027-03-01T10:00:00+00:00",
        fields: wantedFields({ koharen: true }),
        underlag: underlag({ rabbits: [] }),
      };
    return { ...wanted(), viewer: reader };
  }) as typeof fetchApi);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = async (page: Promise<ReactElement> | ReactElement) =>
  render(<ModeProvider mode="prod">{await page}</ModeProvider>);
const write = () =>
  screen.queryByRole("link", { name: "Skriv en sökes-annons" });
const publicAd = () => AdPage({ params: Promise.resolve({ id: "7" }) });
const NEW = "/stamboken/annonser/ny?typ=sok";
const LOGIN_LINE =
  "Redan medlem? Har du inget konto än skapar du ett när du loggar in.";

describe("who may write a wanted ad", () => {
  it("a member without a herd has the button on both pages and the menu item", async () => {
    await show(ListPage());
    expect(write()).toHaveAttribute("href", NEW);
    cleanup();
    await show(MinePage());
    expect(write()).toHaveAttribute("href", NEW);
    expect(navItemsFor(false, false, false, true).map((i) => i.key)).toContain(
      "annonser",
    );
  });

  it("an account without membership gets no button and is refused at the address", async () => {
    member = false;
    await show(ListPage());
    expect(write()).toBeNull();
    cleanup();
    await show(MinePage());
    expect(write()).toBeNull();
    cleanup();
    await show(NewPage({ searchParams: Promise.resolve({ typ: "sok" }) }));
    expect(
      screen.getByText("Bara medlemmar kan skriva en annons."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Vad söker du?")).toBeNull();
  });

  it("signed out reads that a member may write what they search for", async () => {
    account = null;
    await show(ListPage());
    expect(write()).toBeNull();
    expect(
      screen.getByText(
        "Annonserna är en medlemsförmån. Som medlem kan du skriva vad du söker. Har du en besättning kan du också annonsera dina kaniner.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(LOGIN_LINE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Logga in" })).toBeTruthy();
  });

  it("the new wanted form has no rabbits, price, audience or number", async () => {
    await show(NewPage({ searchParams: Promise.resolve({ typ: "sok" }) }));
    expect(screen.getByLabelText("Vad söker du?")).toBeTruthy();
    expect(screen.getByLabelText("Berätta mer")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Båda raserna" })).toBeTruthy();
    expect(screen.queryByText("Det här hämtas från Stamboken")).toBeNull();
    expect(screen.queryByLabelText("Pris i kronor (om du vill)")).toBeNull();
    expect(screen.queryByText("Vem vill du sälja till?")).toBeNull();
    expect(screen.queryByText("Individnumret")).toBeNull();
    expect(
      screen.getByRole("checkbox", { name: /Ta med annonsen i Koharen också/ }),
    ).toHaveAccessibleName(
      /Genbanksansvarig hämtar annonserna när nästa nummer görs. Då trycks ditt namn, orten och de kontaktuppgifter du har kryssat för./,
    );
  });

  it("goes on with an unfinished draft instead of making another", async () => {
    const open = () =>
      NewPage({ searchParams: Promise.resolve({ typ: "sok" }) });
    const draft = { id: 7, kind: "sok", state: "utkast", mine: true };
    mine = [
      { ...draft, id: 4, kind: "salj" },
      { ...draft, id: 5, state: "publik" },
      { ...draft, id: 6, mine: false },
    ];
    await show(open());
    expect(screen.getByLabelText("Vad söker du?")).toBeTruthy();
    mine.push(draft);
    await expect(open()).rejects.toThrow("REDIRECT /stamboken/annonser/7");
  });

  it("the advertiser edits with the saved values", async () => {
    await show(EditPage({ params: Promise.resolve({ id: "7" }) }));
    expect(screen.getByLabelText("Vad söker du?")).toHaveValue(
      "Hona till min besättning",
    );
    expect(screen.getByRole("radio", { name: "Båda raserna" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Koharen/ })).toBeChecked();
  });
});

describe("the wanted form", () => {
  const form = (ad?: boolean) =>
    render(
      <ModeProvider mode="prod">
        <ListingForm
          account={5}
          host="prod"
          underlag={underlag({ rabbits: [] })}
          {...(ad
            ? {
                ad: {
                  id: 7,
                  state: "utkast",
                  updated_at: "x",
                  fields: wantedFields(),
                },
              }
            : { wanted: true })}
        />
      </ModeProvider>,
    );
  const title = () => screen.getByLabelText("Vad söker du?");

  it("sends only the fields of a wanted ad", async () => {
    actions.createListing.mockResolvedValue({
      ok: true,
      id: 7,
      state: "utkast",
      updated_at: "y",
    });
    actions.previewListing.mockResolvedValue({
      ok: true,
      ...preview(wanted()),
    });
    form();
    fireEvent.change(title(), { target: { value: "Hona" } });
    fireEvent.click(screen.getByRole("radio", { name: "Mellerudskanin" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Koharen/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Min e-post/ }));
    fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    await waitFor(() => expect(actions.createListing).toHaveBeenCalled());
    expect(actions.createListing).toHaveBeenCalledWith("konto-5", {
      kind: "sok",
      title: "Hona",
      breed: "mellerudskanin",
      body: "",
      town: "Testby",
      region: "Testlän",
      show_phone: false,
      show_email: true,
      koharen: true,
    });
  });

  it("says all that is left out at once, and saves nothing until it is there", async () => {
    render(
      <ModeProvider mode="prod">
        <ListingForm
          account={5}
          host="prod"
          underlag={underlag({ rabbits: [], town: null, region: null })}
          wanted
        />
      </ModeProvider>,
    );
    const said = () =>
      screen.queryAllByRole("alert").map((alert) => alert.textContent);
    const submit = () =>
      fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    submit();
    expect(said()).toEqual([
      "Skriv vad du söker.",
      "Välj en ras.",
      "Välj en ort.",
    ]);
    expect(title()).toHaveFocus();
    fireEvent.click(screen.getByRole("radio", { name: "Mellerudskanin" }));
    expect(said()).toEqual(["Skriv vad du söker.", "Välj en ort."]);
    fireEvent.change(title(), { target: { value: "Hona" } });
    expect(said()).toEqual(["Välj en ort."]);
    submit();
    expect(said()).toEqual(["Välj en ort."]);
    await waitFor(() => expect(screen.getByLabelText("Ort")).toHaveFocus());
    expect(actions.createListing).not.toHaveBeenCalled();
  });

  it("asks for a way to be reached together with the rest", () => {
    render(
      <ModeProvider mode="prod">
        <ListingForm
          account={5}
          host="prod"
          underlag={underlag({
            rabbits: [],
            town: null,
            region: null,
            email: null,
            phone: "070-000 00 00",
          })}
          wanted
        />
      </ModeProvider>,
    );
    const said = () =>
      screen.queryAllByRole("alert").map((alert) => alert.textContent);
    const noMail =
      "Vi har ingen e-postadress till dig. Kryssa i att telefonnumret ska visas. Numret måste finnas i dina medlemsuppgifter.";
    const koharen =
      "Koharens läsare behöver ditt telefonnummer eller din e-post. Kryssa för något av dem.";
    fireEvent.click(screen.getByRole("checkbox", { name: /Koharen/ }));
    fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    expect(said()).toEqual([
      "Skriv vad du söker.",
      "Välj en ras.",
      "Välj en ort.",
      noMail,
      koharen,
    ]);
    fireEvent.click(screen.getByRole("checkbox", { name: /telefon/i }));
    expect(said()).toEqual([
      "Skriv vad du söker.",
      "Välj en ras.",
      "Välj en ort.",
    ]);
    expect(actions.createListing).not.toHaveBeenCalled();
  });

  it("with a tick the server decides, as the number may be newer than the page", async () => {
    const error = "Vi har ingen e-postadress till dig.";
    actions.createListing.mockResolvedValue({
      ok: true,
      id: 7,
      state: "utkast",
      updated_at: "y",
    });
    actions.previewListing.mockResolvedValue({
      ok: false,
      status: 400,
      field: "show_phone",
      error,
    });
    render(
      <ModeProvider mode="prod">
        <ListingForm
          account={5}
          host="prod"
          underlag={underlag({ rabbits: [], email: null, phone: null })}
          wanted
        />
      </ModeProvider>,
    );
    fireEvent.change(title(), { target: { value: "Hona" } });
    fireEvent.click(screen.getByRole("radio", { name: "Mellerudskanin" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Koharen/ }));
    const phone = screen.getByRole("checkbox", { name: /telefon/i });
    fireEvent.click(phone);
    fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    await waitFor(() => expect(phone).toHaveAccessibleDescription(error));
    expect(actions.createListing).toHaveBeenCalled();
  });

  it("keeps its draft apart from a sale ad's, and brings it back", () => {
    sessionStorage.setItem(
      "marknad:5:prod:kanin1",
      JSON.stringify({ body: "säljtext" }),
    );
    form();
    expect(screen.getByLabelText("Berätta mer")).toHaveValue("");
    fireEvent.change(title(), { target: { value: "Hane" } });
    cleanup();
    form();
    expect(title()).toHaveValue("Hane");
    expect(sessionStorage.getItem("marknad:5:prod:sok")).toContain("Hane");
  });

  it.each([
    ["title", "Skriv en rubrik på en rad, högst 80 tecken."],
    ["breed", "Välj en ras."],
    ["koharen", "Koharens läsare behöver ditt telefonnummer eller din e-post."],
  ])("shows the server's refusal at %s", async (field, error) => {
    actions.updateListing.mockResolvedValue({
      ok: false,
      status: 400,
      field,
      error,
    });
    form(true);
    fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(error);
    expect(alert.id).toBe(`falt-${field}-error`);
    await waitFor(() =>
      expect(document.activeElement?.id).toBe(`falt-${field}`),
    );
  });
});

it("a sale ad's form has the Koharen tick, and sends it", async () => {
  actions.createListing.mockResolvedValue({
    ok: false,
    status: 500,
    error: "Nej",
  });
  render(
    <ModeProvider mode="prod">
      <ListingForm account={5} host="prod" underlag={underlag()} rabbitId={1} />
    </ModeProvider>,
  );
  const tick = screen.getByRole("checkbox", { name: /Koharen/ });
  expect(tick).toHaveAccessibleName(
    "Ta med annonsen i Koharen också Genbanksansvarig hämtar annonserna när nästa nummer görs. Då trycks ditt namn, ditt besättningsnummer, orten och de kontaktuppgifter du har kryssat för. Kaninens nummer och födelsedatum och föräldrarnas namn trycks också. De valda bilderna, med fotografens namn, är med om föreningen får använda dem.",
  );
  fireEvent.click(tick);
  fireEvent.click(screen.getByRole("button", { name: "Förhandsgranska" }));
  await waitFor(() =>
    expect(actions.createListing).toHaveBeenCalledWith(
      "konto-5",
      expect.objectContaining({ koharen: true, individuals: [1] }),
    ),
  );
});

describe("the public wanted ad", () => {
  it("says Sökes, the breeds and the title, with no picture", async () => {
    const { container } = await show(publicAd());
    expect(screen.getByText("Sökes i Testby")).toBeTruthy();
    expect(screen.getByText("gotlandskanin och mellerudskanin")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("Foto saknas")).toBeNull();
  });

  it("tells who is not a member that only members can answer", async () => {
    reader = viewer({ may_contact: false });
    await show(publicAd());
    expect(
      screen.getByRole("heading", {
        name: "Bara medlemmar kan svara på den här annonsen.",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Bli medlem" })).toBeTruthy();
    expect(screen.getByText(LOGIN_LINE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Logga in" })).toBeTruthy();
    expect(screen.queryByText(/sälj/i)).toBeNull();
  });

  it("lets another member write to the advertiser", async () => {
    reader = viewer({ signed_in: true, is_member: true, has_email: true });
    await show(publicAd());
    expect(
      screen.getByRole("heading", { name: "Kontakta annonsören" }),
    ).toBeTruthy();
    expect(screen.queryByText(/sälj|innan du betalar/i)).toBeNull();
  });
});

describe("the list", () => {
  const listings = [
    listing({ id: 1, title: "Säljes gotland", lat: 63.8, lon: 20.3 }),
    wanted({ id: 2 }),
    wanted({ id: 3, title: "Söker mellerud", breed: "mellerudskanin" }),
  ];
  const titles = () =>
    screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const press = (group: string, name: string) =>
    fireEvent.click(
      within(screen.getByRole("group", { name: group })).getByRole("button", {
        name,
      }),
    );
  const KIND = "Säljes eller sökes";

  it("filters on kind and breed; both breeds show under each", () => {
    render(<ListingList listings={listings} onTestHost={false} />);
    press(KIND, "Sökes");
    expect(titles()).toEqual(["Hona till min besättning", "Söker mellerud"]);
    press("Ras", "Gotlandskanin");
    expect(titles()).toEqual(["Hona till min besättning"]);
    press("Ras", "Mellerudskanin");
    expect(titles()).toEqual(["Hona till min besättning", "Söker mellerud"]);
    press(KIND, "Säljes");
    expect(titles()).toEqual([]);
    expect(screen.getByText("Inga annonser här just nu.")).toBeTruthy();
    expect(screen.getByText("0 annonser")).toBeTruthy();
  });

  it("a wanted card says Sökes, without picture, price or who it is sold to", () => {
    render(<ListingList listings={[wanted()]} onTestHost={false} />);
    const card = screen.getByRole("link");
    expect(within(card).getByText("Sökes")).toBeTruthy();
    expect(card).toHaveTextContent("gotlandskanin och mellerudskanin i Testby");
    expect(card).not.toHaveTextContent(/Foto saknas|Säljs|kaniner/);
  });

  it("nearest first also with wanted ads", () => {
    const position = vi.fn((ok) =>
      ok({ coords: { latitude: 57.6, longitude: 18.3 } }),
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition: position },
    });
    render(<ListingList listings={listings} onTestHost={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Nära mig" }));
    expect(titles()[2]).toBe("Säljes gotland");
  });
});

describe("Stamboken's Annonser page", () => {
  const download = () =>
    screen.queryByRole("link", { name: "Ladda ner annonserna" });

  it("names a draft that has no title yet", async () => {
    mine = [
      {
        id: 7,
        kind: "sok",
        title: null,
        state: "utkast",
        reason: null,
        expires_at: null,
        extendable: false,
        advertiser_name: "Testa",
        mine: true,
      },
    ];
    await show(MinePage());
    expect(
      screen.getByRole("region", { name: "Sökes-annons utan rubrik" }),
    ).toBeTruthy();
  });

  it("says when the membership has lapsed", async () => {
    member = false;
    mine = [
      {
        id: 7,
        kind: "sok",
        title: "Hona",
        ended_note: null,
        state: "vilar",
        reason: "ratt",
        expires_at: "2027-03-01T10:00:00+00:00",
        extendable: false,
        advertiser_name: "Testa",
        mine: true,
      },
    ];
    await show(MinePage());
    expect(
      screen.getByText(
        "Ditt medlemskap är inte aktivt. Du kan bara ta bort annonsen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/besättningen/)).toBeNull();
  });

  it.each([{ is_manager: [2] }, { is_admin: true }])(
    "%o fetches the ticked ads",
    async (role) => {
      account = { ...account, ...role };
      await show(MinePage());
      expect(
        screen.getByRole("heading", { name: "Annonser till Koharen" }),
      ).toBeTruthy();
      expect(screen.getByText("3 annonser ska med i Koharen.")).toBeTruthy();
      expect(download()).toHaveAttribute("href", "/api/v2/marknad/koharen/fil");
    },
  );

  it("counts one and none", async () => {
    account = { ...account, is_admin: true };
    count = 1;
    await show(MinePage());
    expect(screen.getByText("1 annons ska med i Koharen.")).toBeTruthy();
    cleanup();
    count = 0;
    await show(MinePage());
    expect(
      screen.getByText("Inga annonser är kryssade för Koharen just nu."),
    ).toBeTruthy();
    expect(download()).toBeNull();
  });

  it("offers no file in the testmiljö", async () => {
    account = { ...account, is_admin: true };
    host = "sb.gotlandskaninen.se";
    await show(MinePage());
    expect(
      screen.getByText("Filen går bara att hämta i riktiga Stamboken."),
    ).toBeTruthy();
    expect(download()).toBeNull();
  });

  it("has no Koharen panel for a member", async () => {
    await show(MinePage());
    expect(screen.queryByText("Annonser till Koharen")).toBeNull();
    expect(fetchApi).not.toHaveBeenCalledWith(
      "/v2/marknad/koharen",
      expect.anything(),
    );
  });
});
