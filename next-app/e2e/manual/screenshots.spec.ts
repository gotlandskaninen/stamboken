import {
  test,
  expect,
  type Page,
  type BrowserContext,
} from "../../e2e-shared/test";
import { hideTyckTillWhileClicking } from "./hide-tyck-till";
import { answerTourOffer } from "./answer-tour-offer";

// Skärmbilder till användarmanualen och handboken. Varje post ger två bilder i public/stamboken/manual/ (handboken: content/handbok/)
// (projektet "manual" i playwright.manual-screenshots.config.ts):
// <namn>-mobil.png (375 px) och <namn>-desktop.png (1280 px). Kräver att
// mutation-manual-flows.spec.ts körts först (kull med kullista, utfärdat intyg)
// och att MANUAL_CERT_UUID pekar på ett utfärdat intyg (annars hoppas den bilden).

const USERS = {
  member: { username: "test-member", password: "test-member-pass" },
  owner: { username: "test-gk-owner", password: "test-gk-owner-pass" },
  // The same herd with access to riktiga stamboken, as every member has: the switch to testmiljön shows.
  ownerPromoted: {
    username: "test-gk-owner-promoted",
    password: "test-gk-owner-promoted-pass",
  },
  manager: { username: "test-gk-manager", password: "test-gk-pass" },
  admin: { username: "test-admin", password: "test-admin-pass" },
  buyer: { username: "test-buyer", password: "test-buyer-pass" },
} as const;
type Role = keyof typeof USERS | "anonymous";

// The handbook's pictures (projektet "handbok") are the genbanksansvarigs and
// administratörens sidor; the manual's ("manual") are everyone else's.
const HANDBOOK_ROLES: Role[] = ["manager", "admin"];

// The seed has no litter with two parents in the last closed report year, so the
// tab would have no mean to show (#681). The server says which year that is: it
// moves on 1 April.
// Once for both widths, as the request below.
let litterMade = false;
async function makeLitterToAverage(page: Page, context: BrowserContext) {
  if (litterMade) return;
  await login(page, context, "manager");
  const shown = await page.request.get("/api/v2/genetics/1/litter-inbreeding");
  expect(shown.ok(), await shown.text()).toBeTruthy();
  const { year } = await shown.json();
  const mating = await page.request.post("/api/v2/breeding", {
    data: {
      breeding_herd: "G1398",
      mother: "G1274-2312",
      father: "G1274-2111", // her uncle: a mean above zero
      date: `${year}-04-01`,
    },
  });
  expect(mating.status(), await mating.text()).toBe(201);
  const { id } = await mating.json();
  const birth = await page.request.post(`/api/v2/breeding/${id}/birth`, {
    data: { date: `${year}-05-02`, litter_size: 4, litter_size6w: 4 },
  });
  expect(birth.ok(), await birth.text()).toBeTruthy();
  litterMade = true;
}

// Vill ändra kön (#682): a rabbit born in G1398 is moved to the owner's herd, and
// the owner, who did not breed it, asks for its sex to be changed. Once for both widths.
let sexRequestMade = false;
async function makeSexRequest(page: Page, context: BrowserContext) {
  if (sexRequestMade) return;
  await login(page, context, "manager");
  const moved = await page.request.patch("/api/individual/G1398-2211", {
    data: {
      herd: "G1274",
      selling_date: new Date().toISOString().slice(0, 10),
    },
  });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  await login(page, context, "owner");
  const asked = await page.request.post("/api/v2/individual/G1398-2211/kon", {
    data: {
      sex: "male",
      reason: "Jag har kontrollerat kaninen igen, och det är en hane.",
    },
  });
  expect(asked.status(), await asked.text()).toBe(201);
  sexRequestMade = true;
}

// The public ads (#60), as test-member sells them: one published and one draft, each of a rabbit that is in no other
// picture. Once for both widths, and a run by hand finds them again.
type ListingRabbit = { id: number; ad: { id: number | null } | null };
async function makeListing(
  page: Page,
  context: BrowserContext,
  number: string,
  publish: boolean,
) {
  await login(page, context, "member");
  const shown = await page.request.get(`/api/v2/individual/${number}`);
  expect(shown.ok(), await shown.text()).toBeTruthy();
  const rabbit: ListingRabbit = await shown.json();
  if (rabbit.ad?.id) return rabbit.ad.id;
  const { id: user } = await (await page.request.get("/api/user")).json();
  const created = await page.request.post("/api/v2/marknad", {
    data: {
      konto: `konto-${user}`,
      individuals: [rabbit.id],
      body: "Lugn och social kanin, van vid barn.\nHämtas i Visby.",
      town: "Visby",
      region: "Gotland",
      price: 600,
      audience: "alla",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id, updated_at } = await created.json();
  if (publish) {
    const published = await page.request.post(
      `/api/v2/marknad/${id}/publicera`,
      { data: { seen_updated_at: updated_at } },
    );
    expect(published.status(), await published.text()).toBe(200);
  }
  return id as number;
}
const publishedListing = (page: Page, context: BrowserContext) =>
  makeListing(page, context, "G1274-2311", true);

// The button's and the form's rabbit has no ad.
async function findNewListingForm(page: Page, context: BrowserContext) {
  await login(page, context, "member");
  const shown = await page.request.get("/api/v2/individual/G1274-2353");
  expect(shown.ok(), await shown.text()).toBeTruthy();
  const { id } = await shown.json();
  return `/stamboken/annonser/ny?kanin=G1274-2353&id=${id}`;
}

type Shot = {
  name: string;
  role: Role;
  path: string;
  actions?: string[];
  fullPage?: boolean;
  /** A heading that must be on the page, where a 200 can still be an error page. */
  heading?: string;
  /** What the seed lacks, made through the API before the page is opened. */
  /** A returned string is the path to open instead of `path`. */
  setup?: (page: Page, context: BrowserContext) => Promise<string | void>;
};

const SHOTS: Shot[] = [
  { name: "logga-in", role: "anonymous", path: "/auth/sign-in" },
  {
    name: "min-besattning-oversikt",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning",
    fullPage: true,
  },
  {
    name: "min-besattning-kaniner",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=individuals",
  },
  {
    name: "min-besattning-kullar",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=breeding",
  },
  {
    name: "ny-kull",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=breeding",
    actions: ["click:+ Ny kull"],
  },
  {
    name: "ny-parning",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=breeding",
    actions: ["click:Ny parning"],
  },
  {
    name: "kullista",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=breeding",
    actions: ["click:Jag vet hur det fungerar", "card:Född 2025", "wait:1500"],
  },
  {
    name: "registrera-kanin",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=breeding",
    actions: [
      "click:Jag vet hur det fungerar",
      "card:Född 2025",
      "wait:1500",
      "button:Registrera",
      "wait:1500",
    ],
  },
  {
    name: "min-besattning-slakttrad",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning?tab=pedigree",
  },
  {
    name: "besattningsuppgifter",
    role: "ownerPromoted",
    path: "/stamboken/min-besattning",
    actions: ["click:Redigera", "scroll:Kontakt för besättningen"],
  },
  {
    name: "individ",
    role: "owner",
    path: "/stamboken/individ/G1274-2117",
    fullPage: true,
  },
  {
    name: "individ-fler-atgarder",
    role: "owner",
    path: "/stamboken/individ/G1274-2117",
    actions: ["click:Mer"],
  },
  {
    name: "individ-redigera",
    role: "owner",
    path: "/stamboken/individ/G1274-2117",
    // The page scrolls to the fields.
    actions: ["click:Ändra uppgifter", "wait:1500"],
  },
  {
    name: "rapportera-dod",
    role: "owner",
    path: "/stamboken/individ/G1274-2117",
    actions: ["click:Rapportera död"],
  },
  {
    name: "salj-individ",
    role: "owner",
    path: "/stamboken/individ/G1274-2117",
    actions: ["click:Sälj eller flytta"],
  },
  {
    name: "alla-kaniner",
    role: "owner",
    path: "/stamboken/alla-kaniner",
    actions: ["wait:4000"],
  },
  {
    name: "provparning",
    role: "owner",
    path: "/stamboken/provparning?genebank=1&hona=G1274-2117&hane=G1274-2116",
    actions: ["wait:4000"],
    fullPage: true,
  },
  { name: "profil", role: "owner", path: "/stamboken/profil" },
  {
    name: "lagg-till-person",
    role: "member",
    path: "/stamboken/profil",
    actions: [
      "click:Lägg till person",
      "fill:Förnamn=Anna",
      "fill:Efternamn=Exempel",
      "fill:E-post=anna@example.com",
    ],
  },
  {
    name: "genetik-oversikt",
    role: "manager",
    path: "/stamboken/genetik?genebank=1",
    actions: ["wait:8000"],
  },
  {
    name: "genetik-prioriteringar",
    role: "manager",
    path: "/stamboken/genetik?genebank=1&tab=prioriteringar",
    actions: ["wait:8000"],
  },
  {
    name: "genetik-parningsforslag",
    role: "manager",
    path: "/stamboken/genetik?genebank=1&tab=parningsforslag",
    actions: ["wait:3000", "click:Beräkna", "wait:8000"],
  },
  {
    name: "individ-andringshistorik",
    role: "manager",
    path: "/stamboken/individ/G1274-2117",
    actions: ["open:Ändringshistorik"],
  },
  { name: "admin", role: "admin", path: "/stamboken/admin" },
  {
    name: "admin-anvandare",
    role: "admin",
    path: "/stamboken/admin/anvandare",
  },
  {
    name: "admin-anvandare-detalj",
    role: "admin",
    path: "/stamboken/admin/anvandare/9",
    fullPage: true,
  },
  {
    name: "admin-besattningar",
    role: "admin",
    path: "/stamboken/admin/besattningar",
  },
  {
    name: "admin-besattning-detalj",
    role: "admin",
    path: "/stamboken/admin/besattningar/G1274",
    fullPage: true,
  },
  {
    name: "admin-ny-besattning",
    role: "admin",
    path: "/stamboken/admin/besattningar/ny",
    fullPage: true,
  },
  {
    name: "admin-genbanker",
    role: "admin",
    path: "/stamboken/admin/genbanker",
  },
  {
    name: "admin-genbank-detalj",
    role: "admin",
    path: "/stamboken/admin/genbanker/1",
  },
  { name: "admin-system", role: "admin", path: "/stamboken/admin/system" },
  {
    name: "admin-aktiva-anvandare",
    role: "admin",
    path: "/stamboken/admin/system/online",
  },
  {
    name: "admin-aktivitetslogg",
    role: "admin",
    path: "/stamboken/admin/system/audit",
  },
  {
    name: "admin-demosynk",
    role: "admin",
    path: "/stamboken/admin/system/synk",
  },
  {
    name: "admin-anropsgranser",
    role: "admin",
    path: "/stamboken/admin/system/ratelimit",
  },
  { name: "manager-admin", role: "manager", path: "/stamboken/admin" },
  {
    name: "manager-besattningar",
    role: "manager",
    path: "/stamboken/admin/besattningar",
  },
];
if (process.env.MANUAL_CERT_UUID) {
  SHOTS.push({
    name: "verifiera-intyg",
    role: "anonymous",
    path: `/stamboken/verifiera/${process.env.MANUAL_CERT_UUID}`,
    heading: "Äkta genbanksintyg",
  });
}

// Last: the new litter, the moved rabbit and the waiting case are in no other
// picture (the activity log, the admin pages).
SHOTS.push({
  name: "genetik-inavelsgranser",
  role: "manager",
  path: "/stamboken/genetik?genebank=1&tab=inavelsgranser",
  setup: makeLitterToAverage,
  actions: ["see:Använd som gräns"],
  fullPage: true,
});
SHOTS.push({
  name: "inkorg-kon",
  role: "manager",
  path: "/stamboken/inkorg",
  setup: makeSexRequest,
  // The full-page picture puts the sticky header where the page is scrolled to.
  actions: ["link:Vill ändra kön", "top:"],
  heading: "vill ändra kön på",
  fullPage: true,
});

async function login(page: Page, context: BrowserContext, role: Role) {
  await context.clearCookies();
  if (role === "anonymous") return;
  const { username, password } = USERS[role];
  const res = await page.request.post("/api/login", {
    data: { username, password },
  });
  expect(res.ok(), `login ${username}: ${res.status()}`).toBeTruthy();
  // sb_mode=prod: adminpanelen och "riktiga stamboken"-vyn utan testmiljö-banner.
  await context.addCookies([
    {
      name: "sb_mode",
      value: "prod",
      domain: "localhost",
      path: "/",
      sameSite: "Lax",
    },
  ]);
}

async function act(page: Page, action: string) {
  const i = action.indexOf(":");
  const kind = action.slice(0, i);
  const arg = action.slice(i + 1);
  switch (kind) {
    case "wait":
      await page.waitForTimeout(Number(arg));
      return;
    case "click":
      await page
        .getByRole("button", { name: arg, exact: true })
        .first()
        .click();
      break;
    case "button":
      await page
        .getByRole("button", { name: arg, exact: true })
        .first()
        .click();
      break;
    case "fill": {
      const eq = arg.indexOf("=");
      const label = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      await page.getByRole("dialog").getByLabel(label).fill(value);
      break;
    }
    case "see":
      await expect(page.getByRole("button", { name: arg })).toBeVisible();
      break;
    case "top":
      await page.evaluate(() => window.scrollTo(0, 0));
      break;
    case "link":
      await page.getByRole("link", { name: arg }).first().click();
      break;
    case "menuitem":
      await page.getByRole("menuitem", { name: arg }).click();
      break;
    case "card":
      // Första kullen med texten (nyaste först): testkullen från mutation-manual-flows.
      await page
        .locator('[data-testid="breeding-card"]')
        .filter({ hasText: arg })
        .first()
        .getByRole("button", { name: "Detaljer" })
        .click();
      break;
    case "open":
      await page
        .locator("summary", { hasText: arg })
        .evaluate((summary: HTMLElement) => {
          summary.click();
          summary.scrollIntoView();
        });
      break;
    case "align":
      // to the top, also when a part of it is already in view; the sticky header covers the first 100 px
      await page.getByRole("heading", { name: arg }).evaluate((el) => {
        el.scrollIntoView();
        window.scrollBy(0, -100);
      });
      break;
    case "scroll":
      await page
        .getByRole("heading", { name: arg })
        .first()
        .scrollIntoViewIfNeeded();
      break;
  }
  await page.waitForTimeout(800);
}

test.beforeEach(async ({ page }) => {
  await hideTyckTillWhileClicking(page);
  await answerTourOffer(page);
});

// After the others: the rabbits' pages say "Annonserad till" from here on.
SHOTS.push(
  {
    name: "annons-knapp",
    role: "member",
    path: "/stamboken/individ/G1274-2353",
    heading: "Visby Test-04",
  },
  {
    name: "annons-formular",
    role: "member",
    path: "",
    setup: findNewListingForm,
    heading: "Skriv annonsen",
  },
  {
    name: "annons-forhandsgranskning",
    role: "member",
    path: "",
    setup: async (page, context) =>
      `/stamboken/annonser/${await makeListing(page, context, "G1274-2112", false)}`,
    actions: ["click:Förhandsgranska", "top:"],
    heading: "Så här ser annonsen ut",
  },
  {
    name: "mina-annonser",
    role: "member",
    path: "/stamboken/annonser",
    setup: async (page, context) => {
      await publishedListing(page, context);
      await makeListing(page, context, "G1274-2112", false);
    },
    heading: "Mina annonser",
    fullPage: true,
  },
  {
    name: "annons-publik",
    role: "anonymous",
    path: "",
    setup: async (page, context) =>
      `/annonser/${await publishedListing(page, context)}`,
  },
  {
    name: "annons-kontakt",
    role: "buyer",
    path: "",
    setup: async (page, context) =>
      `/annonser/${await publishedListing(page, context)}`,
    actions: ["align:Kontakta säljaren"],
  },
);

for (const shot of SHOTS) {
  for (const [suffix, viewport] of [
    ["mobil", { width: 375, height: 812 }],
    ["desktop", { width: 1280, height: 800 }],
  ] as const) {
    test(`${shot.name} (${suffix})`, async ({ page, context }, testInfo) => {
      test.skip(
        HANDBOOK_ROLES.includes(shot.role) !==
          (testInfo.project.name === "handbok"),
        "taken by the other project",
      );
      await page.setViewportSize(viewport);
      const path = (await shot.setup?.(page, context)) || shot.path;
      await login(page, context, shot.role);
      const res = await page.goto(path, { waitUntil: "networkidle" });
      // A 404 or a redirect to sign-in must fail, not become a picture.
      expect(res?.status(), path).toBeLessThan(400);
      if (shot.role !== "anonymous")
        expect(new URL(page.url()).pathname).not.toBe("/auth/sign-in");
      await page
        .getByText("Laddar")
        .first()
        .waitFor({ state: "hidden", timeout: 20000 })
        .catch(() => {});
      // Next.js dev-verktygens knapp ska inte med på bilderna.
      await page.addStyleTag({
        content: "nextjs-portal { display: none !important; }",
      });
      for (const a of shot.actions ?? []) await act(page, a);
      if (shot.heading)
        await expect(
          page.getByRole("heading", { name: shot.heading }),
        ).toBeVisible();
      await page.waitForTimeout(500);
      await expect(page).toHaveScreenshot(`${shot.name}-${suffix}.png`, {
        fullPage: shot.fullPage ?? false,
      });
    });
  }
}
