import { execFileSync } from "node:child_process";
import * as fs from "fs";
import * as path from "path";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "../e2e-shared/test";
import { changeReport } from "../e2e-shared/arsrapport";
import { loginInline } from "../e2e-shared/auth";
import { shortWait } from "../e2e-shared/newVersion";

// The yearly report through the personal link /rapport#<token> (step 3), on the Mellerud herds M9201, M9202 and M9203
// of `flask seed arsrapport`, whose links `flask seed arsrapport-lankar` writes to e2e/.auth/arsrapport-lankar.json.
// Nobody is signed in. Serial, and it assumes a freshly seeded database, as CI's is.
test.describe.configure({ mode: "serial", retries: 0 });
test.use({
  viewport: { width: 375, height: 812 },
  hasTouch: true,
  storageState: { cookies: [], origins: [] },
});
test.setTimeout(120_000);

const FIXTURE = path.join(
  process.cwd(),
  "e2e",
  ".auth",
  "arsrapport-lankar.json",
);
const links: Record<string, string> = fs.existsSync(FIXTURE)
  ? JSON.parse(fs.readFileSync(FIXTURE, "utf8"))
  : {};
if (!fs.existsSync(FIXTURE) && process.env.CI)
  throw new Error(`${FIXTURE} is missing: seed it with arsrapport-lankar`);
test.skip(
  !fs.existsSync(FIXTURE),
  "no links fixture: run `flask seed arsrapport-lankar`",
);

const tokenOf = (herd: string) => links[herd].split("#")[1];
const SEND = /^Skicka (årsrapporten|ändringarna)$/;
const NO_DISEASE = "Inga sjukdomsfall eller defekter";
const rows = (page: Page) => page.locator('fieldset[id^="rabbit-"]');
const kvar = (r: Locator) => r.getByRole("radio", { name: "Finns kvar" });
const weight = (r: Locator) => r.getByLabel("Vikt", { exact: true });
const hydrated = (page: Page) =>
  page.waitForFunction(
    () =>
      Object.keys(document.querySelector('fieldset[id^="rabbit-"]') ?? {}).some(
        (k) => k.startsWith("__reactFiber"),
      ),
    undefined,
    { timeout: 90_000 },
  );

// Every request of the page: neither its URL nor its Referer may carry a token.
function watchRequests(page: Page, tokens: string[]) {
  const urls: string[] = [];
  const leaks: string[] = [];
  page.on("request", (req) => {
    urls.push(req.url());
    const seen = `${req.url()} ${req.headers()["referer"] ?? ""}`;
    if (tokens.some((t) => seen.includes(t) || seen.includes(t.split(".")[1])))
      leaks.push(req.url());
  });
  return { urls, leaks };
}

async function fillAllAndSend(page: Page) {
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  // #654: Ej vägd without a reason asks for it and marks the reason buttons; the weights below untick it
  const first = rows(page).filter({ hasText: "M9201-2411" });
  await kvar(first).check();
  await weight(first).fill("2,8"); // unticks Ej vägd from the report before (step 3)
  await weight(first).fill("");
  await first.getByRole("button", { name: "Ej vägd" }).click();
  await page.getByRole("button", { name: SEND }).click();
  await expect(
    first.getByText("Välj varför kaninen inte är vägd."),
  ).toBeVisible();
  await expect(first.getByRole("button", { name: "Har ingen våg" })).toHaveCSS(
    "border-top-color",
    "rgb(162, 58, 42)",
  ); // --sb-danger
  await first.getByRole("button", { name: "Har ingen våg" }).click();
  for (const n of [2412, 2413, 2414, 2415]) {
    const r = rows(page).filter({ hasText: `M9201-${n}` });
    await kvar(r).check();
    await weight(r).fill("2,8");
  }
  await kvar(rows(page).filter({ hasText: "M9201-2520" })).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  // #654: at 375 px the receipt shows Anmärkning without scrolling sideways. boundingBox scrolls nothing.
  const note = page.locator("#rapport-kvar ~ div td", {
    hasText: "Har ingen våg",
  });
  const box = (await note.last().boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  // a total leads to its list, and is not taken for a new report link
  await page.locator('a[href="#rapport-kvar"]').click();
  await expect(page.locator("#rapport-kvar")).toBeFocused();
  await expect(page.locator("#rapport-kvar")).toBeInViewport();
  expect(new URL(page.url()).pathname).toBe("/rapport");
  await expect(page.getByText(/^Inskickad/)).toBeVisible();
}

// Steps 1-5 are one browser: the code session lives in its cookie.
let shared: Page;
test.beforeAll(async ({ browser }) => {
  shared = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await shared.context().close();
});

test("0. The genebank manager has activated the round", async ({
  page,
  context,
}) => {
  await loginInline(page, context, {
    username: "seed-mk-mgr@test.local",
    password: "seed-mk-pass",
  });
  await page.goto("/stamboken/arsrapport/status/2025");
  const activate = page.getByRole("button", { name: "Aktivera", exact: true });
  if (await activate.isVisible()) await activate.click();
  await expect(page.getByText(/^Aktiverad /)).toBeVisible();
  await context.clearCookies(); // the rest is anonymous
});

test("1. The link opens the report and the token leaves the address bar", async () => {
  const page = shared;
  const seen = watchRequests(page, [tokenOf("M9201")]);
  // The token is out of the address bar by the end of parsing, before the application starts.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      (window as unknown as { __hashAtParse: string }).__hashAtParse =
        location.hash;
    });
  });
  await page.goto(links["M9201"]);
  await expect(page.getByText("Besättning M9201")).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __hashAtParse: string }).__hashAtParse,
    ),
  ).toBe("");
  expect(
    await page.evaluate(
      () => (window as unknown as { __rapportToken?: string }).__rapportToken,
    ),
  ).toBeUndefined();
  await expect(page.getByText("Besättning M9201")).toBeVisible(); // no redirect to sign-in: the middleware leaves /rapport alone
  expect(page.url()).not.toContain("#");
  expect(new URL(page.url()).pathname).toBe("/rapport");
  expect(await page.evaluate(() => location.hash)).toBe("");
  await expect(page.getByText("Besättning M9201")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(seen.leaks).toEqual([]);
  expect(
    seen.urls.filter((u) => u.includes("/api/v2/rapport/oppna")),
  ).toHaveLength(1);
  // The report is the herd's own, with no link into the signed-in app.
  await expect(page.locator('a[href^="/stamboken"]')).toHaveCount(0);
});

test("2. Fill in the rows as Typ A and send", async () => {
  const page = shared;
  await page.goto("/rapport"); // the session from step 1, no hash
  await fillAllAndSend(page);
});

test("3. Withdraw, then send again", async () => {
  const page = shared;
  await page.goto("/rapport");
  await expect(page.getByText(/^Inskickad/)).toBeVisible();
  await page.getByRole("button", { name: "Dra tillbaka", exact: true }).click();
  await page.getByRole("button", { name: "Dra tillbaka rapporten" }).click();
  await expect(page.getByRole("button", { name: SEND })).toBeVisible();
  await expect(page.getByText(/^Inskickad/)).toHaveCount(0);
  await fillAllAndSend(page);
});

test("4. A link that does not work shows the page for it", async () => {
  const page = shared;
  // shortcut: a forged token stands in for a revoked one; no route revokes a code before step 9.
  // From the open /rapport of step 3: a hash change alone, no new load.
  await page.goto("/rapport#1.AAAAAAAAAAAAAAAAAAAAAA");
  await expect(page.getByText("Länken gäller inte längre.")).toBeVisible();
  expect(page.url()).not.toContain("#");
  expect(new URL(page.url()).pathname).toBe("/rapport/ogiltig");
});

test("5. Two links open: /rapport lists both", async () => {
  const page = shared;
  await page.goto(links["M9202"]); // the session holds M9201 already
  await expect(page.getByText("Besättning M9202")).toBeVisible();
  await page.goto("/rapport");
  await expect(
    page.getByRole("heading", { name: "Välj besättning" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /^M9201/ })).toBeVisible();
  await page.getByRole("link", { name: /^M9202/ }).click();
  await expect(page.getByText("Besättning M9202")).toBeVisible();
});

test("5b. A link opened inside the open page is exchanged too", async () => {
  const page = shared; // on M9202's report: only the hash changes
  await hydrated(page); // a slow dev server has not hydrated yet when the previous step ends
  await page.evaluate((hash) => (location.hash = hash), tokenOf("M9201"));
  await expect(page.getByText("Besättning M9201")).toBeVisible();
  expect(page.url()).not.toContain("#");
});

test("5c. The clearing script is the first inline script, in the head (it is not claimed to precede framework chunks)", async ({
  request,
}) => {
  const html = await (await request.get("/rapport")).text();
  const clear = html.indexOf("__rapportToken");
  expect(clear).toBeGreaterThan(-1);
  expect(clear).toBeLessThan(html.indexOf("</head>"));
  // Before every other inline script (the framework's data and bootstrap code) ...
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>/g)].map(
    (m) => m.index,
  );
  expect(inline[0]).toBeLessThan(clear);
  expect(html.slice(inline[0], clear)).toContain("location.hash");
  // ... and anything above it is an async chunk by src: those may run first when the page is slow, so the order is
  // only checked to be as described, not claimed to be guaranteed.
  const before = html.slice(0, inline[0]).match(/<script[^>]*>/g) ?? [];
  for (const tag of before) expect(tag).toMatch(/\ssrc=.*\sasync/);
});

test("6. The test mail's link #prov opens nothing", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen = watchRequests(page, []);
  await page.goto("/rapport#prov");
  await expect(
    page.getByText(
      "Det här var ett provmejl. Länken fungerar. I medlemmarnas mejl öppnar den deras årsrapport.",
    ),
  ).toBeVisible();
  expect(page.url()).not.toContain("#");
  expect(seen.urls.filter((u) => u.includes("/api/v2/rapport/oppna"))).toEqual(
    [],
  );
  await context.close();
});

test("7. A browser that drops cookies gets the cookie text", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/api/v2/rapport/oppna", async (route) => {
    const response = await route.fetch(); // route.fetch keeps the cookie in the context: take it out again
    await context.clearCookies();
    const headers = { ...response.headers() };
    delete headers["set-cookie"];
    await route.fulfill({ response, headers });
  });
  await page.goto(links["M9203"]);
  await expect(
    page.getByText(/Din webbläsare tog inte emot inloggningen/),
  ).toBeVisible();
  await context.close();
});

test("8. The session ends in the middle of input and the link continues", async ({
  browser,
}) => {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9203"]);
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  const first = rows(page).filter({ hasText: "M9203-2411" });
  await kvar(first).check();
  await weight(first).fill("2,8");
  await expect(page.getByText(/Sparat \d/).first()).toBeVisible({
    timeout: 30_000,
  });
  await context.clearCookies(); // the two hours are over
  const second = rows(page).filter({ hasText: "M9203-2412" });
  await kvar(second).check();
  await weight(second).fill("2,9");
  await expect(
    page.getByText(/Sidan stängdes efter två timmar/).first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(links["M9203"]); // the same link again
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  await expect(
    kvar(rows(page).filter({ hasText: "M9203-2411" })),
  ).toBeChecked();
  await expect(
    weight(rows(page).filter({ hasText: "M9203-2412" })),
  ).toHaveValue("2,9"); // kept in the browser, and saved again
  // The restored value reaches the server again: the draft behind the link holds it.
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          "/api/v2/arsrapport/besattning/M9203/2025",
        );
        return JSON.stringify((await res.json()).draft?.data ?? {});
      },
      { timeout: 30_000 },
    )
    .toContain('"2,9"');
  await context.close();
});

// 4b Task 4 (L10): through the link, with no account, a kit and its mother are added from photos of their
// certificates, and the report is sent. On M9202, which nothing after step 5 counts. The photo is drawn here.
test("9. A kit and its mother from their certificates, then the report", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9202"]);
  await expect(page.getByText("Besättning M9202")).toBeVisible();
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#f4f1e6";
    g.fillRect(0, 0, 800, 600);
    g.fillStyle = "#1b1b24";
    g.font = "32px sans-serif";
    g.fillText("Härstamningsbevis (prov)", 40, 80);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const photo = {
    name: "intyg.png",
    mimeType: "image/png",
    buffer: Buffer.from(drawn, "base64"),
  };
  const dialog = page.getByRole("dialog", {
    name: "Registrera kanin från intyget",
  });
  const field = (label: RegExp) => dialog.getByLabel(label);
  const mother = dialog.getByRole("combobox", { name: /^Mor\b/ });
  const father = dialog.getByRole("combobox", { name: /^Far\b/ });
  const sendPhoto = async () => {
    await dialog.getByLabel("Ta foto av intyget").setInputFiles(photo);
    await expect(dialog.getByText("Fotot är uppladdat.")).toBeVisible({
      timeout: 30_000,
    });
  };

  // #756: a rabbit born elsewhere, its certificate written off; closed again with nothing sent
  await page
    .getByRole("button", { name: "Lägg till en kanin som saknas" })
    .click();
  const bought = page.getByRole("dialog", {
    name: "Lägg till en kanin som saknas",
  });
  await bought.getByLabel("Kaninens nummer").fill("M9201-2599");
  await bought.getByRole("button", { name: "Fortsätt" }).click();
  await bought.locator('input[type="file"]').first().setInputFiles(photo);
  await expect(bought.getByText("Fotot är uppladdat.")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    bought.getByText("Det går bra att skicka bara fotot."),
  ).toBeVisible();
  await bought.getByRole("button", { name: "Skriv av intyget" }).click();
  await expect(bought.locator('input[name="genbanksnr"]')).toHaveValue(
    "M9201-2599",
  );
  await bought.getByLabel("Ögonfärg").fill("Röd");
  // #786: the parents are looked up through the link when a number is left
  await bought.locator('input[name="far-genbanksnr"]').fill("M9202-2412");
  await bought.locator('input[name="mor-genbanksnr"]').fill("M9202-9999");
  await bought.locator('input[name="mor-genbanksnr"]').blur();
  await expect(bought.getByText("Finns i Stamboken.")).toBeVisible();
  await expect(
    bought.getByText("Hittades inte. Kontrollera numret."),
  ).toBeVisible();
  // #786: the link has its genebank's list too, without the atlas, which needs a login
  await bought.getByLabel("Kön", { exact: true }).selectOption("Okänt");
  await expect(
    bought.getByRole("group", { name: "Födelsedatum" }),
  ).toBeVisible();
  await bought.getByRole("combobox", { name: "Färg", exact: true }).click();
  // the list's options, not those of the Kön select
  const listed = page.getByRole("listbox").getByRole("option").first();
  await expect(listed).toBeVisible();
  await listed.click();
  await expect(
    bought.getByRole("button", { name: /Visa färgen|Hjälp mig/ }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await bought.getByRole("button", { name: "Avbryt" }).click();
  await bought
    .getByRole("button", { name: "Stäng", exact: true })
    .last()
    .click();
  await expect(bought).toBeHidden();

  await page
    .getByRole("button", { name: "Lägg till en kanin som saknas" })
    .click();
  await page.getByLabel("Kaninens nummer").fill("M9202-2521");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Fortsätt" })
    .click();
  await sendPhoto();
  await field(/^Intygsnummer/).fill("E2E-2521");
  await field(/^Namn/).fill("Ungen");
  await dialog.getByLabel("Hona", { exact: true }).check();
  await dialog.getByRole("combobox", { name: /^Färg/ }).fill("Albino");
  await page.getByRole("option", { name: "Albino", exact: true }).click();
  await field(/^Födelsedatum/).fill("2025-06-20");
  await father.fill("M9202-2412");
  await page.getByRole("option", { name: /M9202-2412/ }).click();
  await field(/^Antal födda/).fill("4");
  await field(/^Levande i kullen/).fill("3");
  // the number typed before followed along, once the birth date gave the year (#927)
  await expect(dialog.getByRole("textbox", { name: /^Kull/ })).toHaveValue("2");
  await expect(field(/^Unge/)).toHaveValue("1");
  await mother.fill("M9202-2421");
  await expect(dialog.getByText("Finns inte i Stamboken.")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Lägg till modern från hennes intyg nu" })
    .click();

  // the mother, from her own certificate
  await sendPhoto();
  await field(/^Intygsnummer/).fill("E2E-2421");
  await dialog.getByRole("combobox", { name: /^Färg/ }).fill("Albino");
  await page.getByRole("option", { name: "Albino", exact: true }).click();
  await field(/^Födelsedatum/).fill("2024-12-01");
  // the number typed before followed along, once the birth date gave the year (#927)
  await expect(dialog.getByRole("textbox", { name: /^Kull/ })).toHaveValue("2");
  await expect(field(/^Unge/)).toHaveValue("1");
  await mother.fill("M9202-2411");
  await page.getByRole("option", { name: /M9202-2411/ }).click();
  await father.fill("M9202-2412");
  await field(/^Antal födda/).fill("4");
  await field(/^Levande i kullen/).fill("4");
  await dialog.getByLabel("Finns kvar").check();
  await dialog.getByRole("button", { name: "Spara", exact: true }).click();

  // the kit's form again, as it was typed
  await expect(field(/^Namn/)).toHaveValue("Ungen", { timeout: 30_000 });
  await expect(mother).toHaveValue("M9202-2421");
  await expect(dialog.getByText(/^Registret:/).first()).toBeVisible();
  await dialog.getByLabel("Finns kvar").check();
  await dialog.getByRole("button", { name: "Spara", exact: true }).click();

  await expect(
    page.getByText(
      "M9202-2421 och M9202-2521 är registrerade. De finns kvar även om du drar tillbaka rapporten.",
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveCount(8, { timeout: 30_000 });
  for (const n of [2411, 2412, 2413, 2414, 2415, 2421, 2521]) {
    const r = rows(page).filter({ hasText: `M9202-${n}` });
    await kvar(r).check();
    if (await weight(r).isVisible()) await weight(r).fill("2,8");
  }
  await kvar(rows(page).filter({ hasText: "M9202-2520" })).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  await context.close();
});

// A fixture script's answer, run in the test API's container.
function testApi<T>(script: string, ...args: string[]): T {
  return JSON.parse(
    execFileSync(
      "docker",
      ["exec", "-i", "test-api", "python3", "-", ...args],
      {
        input: fs.readFileSync(new URL(`fixtures/${script}`, import.meta.url)),
        encoding: "utf8",
      },
    ),
  );
}

// The receipt mail's confirmation link (5.11), read from the test API's mail queue as the mailbox would get it.
const receiptMail = (herd: string) =>
  testApi<{ subject: string; fragment: string }>(
    "arsrapport_andringar.py",
    herd,
  );

test("10. Har något ändrats? The link asks, and the receipt mail confirms in another browser", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9201"]);
  await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  // a total opened in a new tab is the page's own anchor, not a report link (#820)
  const tab = await context.newPage();
  await tab.goto(
    await page
      .locator('a[href="#rapport-kvar"]')
      .evaluate((a) => (a as HTMLAnchorElement).href),
  );
  await expect(tab.locator("#rapport-kvar")).toBeInViewport();
  await expect(tab.getByText("Besättning M9201")).toBeAttached();
  expect(new URL(tab.url()).hash).toBe("#rapport-kvar");
  await tab.close();
  await changeReport(page);
  await expect(page.getByText("Har något ändrats?")).toBeVisible();
  await expect(
    page.getByText(
      "Av säkerhetsskäl visar vi inte dina uppgifter här. Har inget ändrats behöver du inte göra något.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ny adress eller telefon" }).click();
  await expect(page.getByLabel("Gatuadress")).toHaveValue(""); // never the stored value
  await page.getByLabel("Telefon").fill("0709-123 456");
  await page.getByRole("button", { name: "Nytt konto för stödet" }).click();
  await page.getByRole("radio", { name: "Bankgiro" }).check();
  await page.getByLabel("Kontonummer").fill("1234567");
  await page.getByRole("button", { name: SEND }).click();
  await expect(
    page.getByText(
      /^Du har ändringar att bekräfta i mejlet \(telefon, konto\)/,
    ),
  ).toBeVisible({ timeout: 30_000 });
  // the private fields are in no browser storage
  const stored = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(stored).not.toContain("0709-123");
  await context.close();

  const mail = receiptMail("M9201");
  expect(mail.subject).toBe(
    "Årsrapporten är inskickad, bekräfta dina ändringar",
  );
  const mailbox = await (await browser.newContext()).newPage();
  const seen = watchRequests(mailbox, [mail.fragment.slice(1)]);
  await mailbox.goto(`/rapport/andringar${mail.fragment}`);
  await expect(
    mailbox.getByRole("heading", { name: "Bekräfta dina ändringar" }),
  ).toBeVisible();
  expect(mailbox.url()).not.toContain("#");
  await expect(mailbox.getByText("Nytt: 0709-123 456")).toBeVisible();
  const tick = mailbox.getByRole("checkbox", {
    name: "Jag bekräftar det nya kontot för stödet.",
  });
  await expect(tick).not.toBeChecked();
  await mailbox.getByRole("button", { name: "Bekräfta" }).click();
  await expect(
    mailbox.getByText(
      "Klart. Ändringarna är sparade. Kontot ändras inte förrän du har kryssat i rutan.",
    ),
  ).toBeVisible();
  await tick.check();
  await mailbox.getByRole("button", { name: "Bekräfta" }).click();
  await expect(mailbox.getByText(/^Redan bekräftat/)).toHaveCount(2);
  await expect(mailbox.getByRole("button", { name: "Bekräfta" })).toHaveCount(
    0,
  );
  expect(seen.leaks).toEqual([]);
  await mailbox.context().close();
});

test("11. Få hjälp sends a question to the genebank's manager, also after the report went in", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9201"]);
  await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Få hjälp" }).click();
  const dialog = page.getByRole("dialog", { name: "Få hjälp" });
  await expect(
    dialog.getByText(
      "Har du en fråga om din rapport eller dina kaniner? Skriv den här. Genbanksansvarig läser den och svarar dig via mejl.",
    ),
  ).toBeVisible();
  await dialog.getByLabel("Din fråga").fill("Hur räknar jag ungarna?");
  await dialog.getByRole("button", { name: "Skicka" }).click();
  await expect(dialog.getByRole("status")).toHaveText(
    /^Tack! Vi har fått din fråga \(ärende \d+\)\. Genbanksansvarig svarar dig via mejl\.$/,
  );
  await dialog.getByRole("button", { name: "Stäng" }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Få hjälp" }).click();
  await expect(
    page.getByRole("dialog", { name: "Få hjälp" }).getByLabel("Din fråga"),
  ).toHaveValue("");
  await context.close();
});

// #897: the link's sale is registered by Skicka, and the link may change it and take it back.
test("11b. A sale through the link is registered, changed and taken back", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9201"]);
  await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  const sold = rows(page).filter({ hasText: "M9201-2413" });
  const dialog = page.getByRole("dialog");
  const waits = page.getByText(/^Försäljningen väntar på genbanksansvarig/);
  const send = async () => {
    await page.getByRole("button", { name: SEND }).click();
    await expect(page.getByText(/^Inskickad/)).toBeVisible({ timeout: 30_000 });
  };

  await changeReport(page);
  await sold.getByRole("radio", { name: "Såld" }).click();
  await dialog
    .getByRole("combobox", { name: "Köparens besättning" })
    .fill("M9202");
  await page.getByRole("option", { name: /^M9202 / }).click();
  await dialog.getByLabel(/^År/).selectOption("2025");
  await dialog.getByLabel(/^Månad/).selectOption("9");
  await dialog.getByRole("button", { name: "Spara försäljningen" }).click();
  await expect(dialog).toBeHidden();
  await expect(sold.getByText(/^Såld till M9202/)).toBeVisible();
  await expect(waits).toHaveCount(0);
  await send();
  await page.reload();
  await expect(page.locator("#rapport-salda ~ div")).toContainText(
    "Registrerad",
  );
  await expect(waits).toHaveCount(0);

  // taken back with the rest of the report only after the question, which says what goes
  await page.getByRole("button", { name: "Dra tillbaka", exact: true }).click();
  await expect(dialog).toContainText(
    "Försäljningar som rapporterades via länken ångras, och de som väntar tas bort. Övriga försäljningar står kvar.",
  );
  await dialog.getByRole("button", { name: "Avbryt" }).click();

  await changeReport(page);
  await sold.getByRole("button", { name: "Ändra" }).click();
  await dialog.getByLabel(/^Månad/).selectOption("10");
  await dialog.getByRole("button", { name: "Spara försäljningen" }).click();
  await send();
  await page.reload();
  await expect(page.locator("#rapport-salda ~ div")).toContainText("oktober");

  await changeReport(page);
  await kvar(sold).check();
  await weight(sold).fill("2,8");
  await send();
  await page.reload();
  await expect(page.getByText(/^Inskickad/)).toBeVisible();
  await expect(page.locator("#rapport-salda")).toHaveCount(0);
  await context.close();
});

// #686: the open page after a deploy. CI has one build, so the server's answer about its version and its refusal of an
// older page's calls are mocked, as in ny-version.spec.ts.
test("12. The open report gets the new version and keeps the answers", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const isOld = () =>
    page.evaluate(() => !!(window as unknown as { old?: boolean }).old);
  const markOld = () =>
    page.evaluate(() => {
      (window as unknown as { old: boolean }).old = true;
    });
  await shortWait(page);
  await page.goto(links["M9203"]);
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);

  await markOld();
  await page.route("**/stamboken/version.json", (route) =>
    route.fulfill({ json: { version: "nästa" } }),
  );
  // Untouched: it reloads, and the session opens it without the link's token. Again until it takes: the page may not
  // listen yet. Never on the page that comes: see comeBack in ny-version.spec.ts.
  await expect(async () => {
    await page.evaluate(() => {
      if ((window as unknown as { old?: boolean }).old)
        document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await isOld()).toBe(false);
  }).toPass();
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);

  await markOld();
  await page.route("**/rapport?*", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          contentType: "text/plain",
          headers: { "x-nextjs-action-not-found": "1" },
          body: "Server Action unavailable.",
        })
      : route.fallback(),
  );
  const third = rows(page).filter({ hasText: "M9203-2413" });
  await kvar(third).check();
  await weight(third).fill("3,1");
  const row = page
    .getByRole("alert")
    .filter({ hasText: "Ladda om sidan innan du fortsätter" });
  await expect(row).toBeVisible();
  await expect(
    page.getByText(/Offline, sparas i/).filter({ visible: true }),
  ).toBeVisible({ timeout: 30_000 }); // refused

  // The report's own bar sticks under the row.
  await rows(page).last().scrollIntoViewIfNeeded();
  const counter = page.getByText(/^\d+ av \d+ klara$/);
  const [rowBox, counterBox] = [
    (await row.boundingBox())!,
    (await counter.boundingBox())!,
  ];
  expect(rowBox.y).toBe(0);
  expect(counterBox.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height);
  expect(counterBox.y).toBeLessThan(200);

  await page.unroute("**/rapport?*"); // the page that loads now is the new build's
  await row.getByRole("button", { name: "Ladda om" }).click();
  await expect.poll(() => isOld().catch(() => true)).toBe(false);
  await expect(weight(third)).toHaveValue("3,1");
  await expect(kvar(third)).toBeChecked();
  await context.close();
});

// #303: the last test, since it closes the round for the whole database while it runs.
test("closed personal link shows the receipt after reopening", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(links["M9201"]);
  await expect(page.getByText("Besättning M9201")).toBeVisible();
  // sent in step 3, or in an earlier run
  await expect(page.getByText(/^Inskickad/)).toBeVisible();

  const anonymous = await browser.newContext();
  const closed = await anonymous.newPage();
  const seen = watchRequests(closed, [tokenOf("M9201")]);
  const dates = testApi<string[]>("arsrapport_runda.py", "stang");
  try {
    await closed.goto(links["M9201"]);
    await expect(
      closed.getByText(/^Rundan är stängd\. Du kan läsa din årsrapport här/),
    ).toBeVisible();
    await expect(
      closed.getByRole("heading", { name: /^Klart\. Årsrapporten för M9201/ }),
    ).toBeVisible();
    await expect(closed.getByText("Det här rapporterades")).toBeVisible();
    await expect(
      closed.getByRole("button", {
        name: /Ändra|Dra tillbaka|Skicka|Få hjälp|Lägg till/,
      }),
    ).toHaveCount(0);
    await expect(closed.getByRole("radio")).toHaveCount(0);
    expect(closed.url()).not.toContain("#");
    expect(seen.leaks).toEqual([]);
    expect(
      await closed.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375);
    const write = await closed.request.post(
      "/api/v2/arsrapport/besattning/M9201/2025/hjalp",
      { data: { text: "Prov" } },
    );
    expect([write.status(), (await write.json()).code]).toEqual([
      409,
      "rundan_stangd",
    ]);
    // no report sent: the text for that, and no receipt
    await closed.goto(links["M9203"]);
    await expect(
      closed.getByText(/Det finns ingen inskickad årsrapport/),
    ).toBeVisible();
    await expect(closed.getByText("Det här rapporterades")).toHaveCount(0);
  } finally {
    testApi("arsrapport_runda.py", "aterstall", ...dates);
  }
  await Promise.all([context, anonymous].map((c) => c.close()));
});
