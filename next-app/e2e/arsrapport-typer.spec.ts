import {
  expect,
  type BrowserContext,
  test,
  type Locator,
  type Page,
} from "../e2e-shared/test";
import {
  changeReport,
  inboxItemsForHerd,
  takePaperForm,
} from "../e2e-shared/arsrapport";
import { loginInline as loginOnce } from "../e2e-shared/auth";

// The yearly report 2025 as different kinds of users, on the synthetic Mellerud herds of `flask seed arsrapport`
// (M9001-M9006, M9101, M9102), at 375 px. The Gotland round of arsrapport-runda.spec.ts is never touched: the two
// files use different genebanks and can run side by side.
//
// The steps change shared state and depend on each other, so the file runs serially and never retries. It assumes a
// freshly seeded database, as CI's is. To run it again locally, `docker compose down -v` and seed again.
test.describe.configure({ mode: "serial", retries: 0 });
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });
test.setTimeout(120_000);

const API_URL = process.env.E2E_API_URL ?? "http://localhost:9090";
const USERS = {
  manager: { username: "seed-mk-mgr@test.local", password: "seed-mk-pass" },
  owner: {
    username: "seed-mk-uppfodare@test.local",
    password: "seed-mk-uppfodare-pass",
  },
  helper: {
    username: "seed-mk-hjalp@test.local",
    password: "seed-mk-hjalp-pass",
  },
};
// SUBMIT_TIMEOUT_MS in arsrapport/lib.ts: Skicka answers within it.
const SUBMIT_TIMEOUT_MS = 30_000;
const NO_DISEASE = "Inga sjukdomsfall eller defekter";
const SEND = /^Skicka (årsrapporten|ändringarna)$/;

// CI turns the login limit off (RATELIMIT_ENABLED=false); a local stack allows 5 logins a minute, and this file
// logs in more often than that. A refused login waits for the minute to pass.
async function loginInline(
  page: Page,
  context: BrowserContext,
  user: (typeof USERS)[keyof typeof USERS],
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await loginOnce(page, context, user);
    } catch (e) {
      if (attempt >= 4 || !String(e).includes("failed: 429")) throw e;
      await page.waitForTimeout(20_000);
    }
  }
}

const rows = (page: Page) => page.locator('fieldset[id^="rabbit-"]');
const rabbit = (page: Page, number: string) =>
  rows(page).filter({ hasText: number });
const row = (page: Page, herd: string) =>
  page.getByRole("row").filter({ hasText: herd });
const numbers = (herd: string, ...suffixes: number[]) =>
  suffixes.map((n) => `${herd}-${n}`);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const kvar = (r: Locator) => r.getByRole("radio", { name: "Finns kvar" });
const weight = (r: Locator) => r.getByLabel("Vikt", { exact: true });
const submitted = (page: Page) =>
  expect(page.getByText(/^Inskickad/)).toBeVisible({
    timeout: SUBMIT_TIMEOUT_MS,
  });
const shot = async (page: Page, name: string) => {
  if (process.env.TYPER_SHOTS)
    await page.screenshot({
      path: `${process.env.TYPER_SHOTS}/${name}.png`,
      fullPage: true,
    });
};
// A tap before React has hydrated the page is lost, and on a slow net hydration comes late: wait for it.
const hydrated = (page: Page) =>
  page.waitForFunction(
    () =>
      Object.keys(document.querySelector('fieldset[id^="rabbit-"]') ?? {}).some(
        (k) => k.startsWith("__reactFiber"),
      ),
    undefined,
    { timeout: 90_000 },
  );
const noSideScroll = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth + 1,
  );

// Type A counts taps: every action on a control goes through here. A fill is one tap; goto, login and scrolling
// are none.
let taps = 0;
const tap = {
  click: (l: Locator) => (taps++, l.click()),
  check: (l: Locator) => (taps++, l.check()),
  select: (l: Locator, v: string) => (taps++, l.selectOption(v)),
  fill: (l: Locator, v: string) => (taps++, l.fill(v)),
  press: (l: Locator, k: string) => (taps++, l.press(k)),
};

// All rows "Finns kvar" and a weight on every adult (rabbits born in 2025 need none), then Skicka.
async function reportAllKvar(page: Page, herd: string) {
  await page.goto(`/stamboken/arsrapport/${herd}/2025`);
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  for (const n of range(2411, 2415)) {
    const r = rabbit(page, `${herd}-${n}`);
    await kvar(r).check();
    await weight(r).fill("2,8");
  }
  await kvar(rabbit(page, `${herd}-2520`)).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
}

// The stored report of a herd, read as the genebank manager straight from Flask.
async function storedReport(page: Page, herd: string) {
  const res = await page.request.get(
    `${API_URL}/api/v2/arsrapport/besattning/${herd}/2025`,
  );
  expect(res.ok()).toBe(true);
  return res.json();
}

// Paper entry: the number goes in the search box, Enter makes a row; then its choice and weight.
async function enterPaperRow(
  page: Page,
  herd: string,
  index: number,
  suffix: number,
  weightText: string | null,
) {
  const number = page.getByLabel(`Nummer efter ${herd}-`);
  await number.fill(String(suffix));
  await number.press("Enter");
  const r = rows(page).nth(index);
  await kvar(r).check();
  if (weightText) await weight(r).fill(weightText);
}

// Dead and sold rows of a big herd: the dead one in October, the sold ones to a buyer outside the genebank.
async function markDead(r: Locator, month: string) {
  await r.getByRole("radio", { name: "Död", exact: true }).check();
  await r.getByLabel(/^År/).selectOption("2025"); // none preselected
  await r.locator('select[id^="month-"]').selectOption(month);
}
async function markSold(
  page: Page,
  r: Locator,
  to: { outside: string } | { herd: string },
  when: { ar: string; manad: string; dag?: string } = {
    ar: "2025",
    manad: "8",
  },
) {
  await r.getByRole("radio", { name: "Såld" }).click(); // opens the dialog; the radio is set when it is saved
  const dialog = page.getByRole("dialog");
  if ("herd" in to) {
    await dialog
      .getByRole("combobox", { name: "Köparens besättning" })
      .fill(to.herd);
    await page
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- to.herd is a seeded herd number, not user input
      .getByRole("option", { name: new RegExp(`^${to.herd} `) })
      .click();
  } else {
    await dialog.getByRole("radio", { name: "Utanför genbanken" }).check();
    // a sale before 2027 had no försäljningsbevis: the buyer is kept with an e-mail for the notice (#273)
    await dialog.getByRole("radio", { name: "Ja" }).check();
    await dialog.getByLabel("Köparens namn").fill(to.outside);
    await dialog.getByLabel(/^Gatuadress/).fill("Testgatan 1");
    await dialog.getByLabel(/^Postnummer/).fill("999 99");
    await dialog.getByLabel(/^Postort/).fill("Mellerud");
    await dialog
      .getByLabel(/^E-post/)
      .fill(`${to.outside.replace(/\W+/g, "").toLowerCase()}@example.org`);
  }
  await dialog.getByLabel(/^År/).selectOption(when.ar);
  await dialog.getByLabel(/^Månad/).selectOption(when.manad);
  if (when.dag) await dialog.getByLabel("Dag (frivillig)").fill(when.dag);
  // Before the first Skicka the sale is registered at once, after Sälj's tick box (Jonas 2026-11-26).
  const ack = dialog.getByRole("checkbox", {
    name: /^Jag har tagit del av informationen/,
  });
  if (await ack.count()) await ack.check();
  await dialog.getByRole("button", { name: "Spara försäljningen" }).click();
  await expect(dialog).toBeHidden();
}

test("1. Genbanksansvarig aktiverar rundan för Mellerudskanin", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.manager);
  await page.goto("/stamboken/arsrapport/status/2025");
  await expect(
    page.getByRole("heading", {
      name: "Rundan 2025 är inte aktiverad för Mellerudskanin",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Aktivera", exact: true }).click();
  await expect(page.getByText(/^Aktiverad /)).toBeVisible();

  // Nobody has reported: the manager sees the herds with the phone numbers of their main members. Spec 5.14:
  // "Att ringa" holds bounced mail, drafts after 29 January and unstated rabbits that decide the support, so a herd
  // that has not started is in the full list and not in "Att ringa" (not even M9002 and M9005).
  await page.goto("/stamboken/arsrapport/status/2025");
  await expect(row(page, "M9002")).toContainText("0700000002");
  await expect(row(page, "M9005")).toContainText("0700000005");
  await expect(row(page, "M9001")).toContainText("Ej rapporterad");
  await shot(page, "status-fore-rapporter");
  await page.goto("/stamboken/arsrapport/status/2025?filter=att_ringa");
  await expect(page.getByText("Inga besättningar att ringa.")).toBeVisible();
});

test("2. Hjälparen ser inte telefonnummer", async ({ page, context }) => {
  await loginInline(page, context, USERS.helper);
  const phones = ["0700000002", "0700000005"];
  for (const path of [
    "/stamboken/arsrapport/status/2025",
    "/stamboken/arsrapport/status/2025?filter=alla",
    "/stamboken/inkorg",
  ]) {
    await page.goto(path);
    // The page has loaded with the herds on it, so the missing numbers mean something.
    await expect(
      page.getByText("M9002").or(page.getByText("M9005")).first(),
    ).toBeVisible();
    for (const phone of phones)
      await expect(page.locator("body")).not.toContainText(phone);
  }
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
});

test("3. Typ A: medianbesättning i mobilen", async ({ page, context }) => {
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9001/2025");
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  taps = 0;
  const start = Date.now(); // the first tap follows at once

  for (const n of range(2411, 2415)) {
    const r = rabbit(page, `M9001-${n}`);
    await tap.check(kvar(r));
    await tap.fill(weight(r), "2,8");
  }
  await tap.check(kvar(rabbit(page, "M9001-2520")));
  await tap.check(page.getByRole("radio", { name: NO_DISEASE }));
  await shot(page, "typ-a-formular");
  await tap.click(page.getByRole("button", { name: SEND }));
  await submitted(page);
  const seconds = Number(((Date.now() - start) / 1000).toFixed(1));
  await shot(page, "typ-a-kvitto");

  test
    .info()
    .annotations.push(
      { type: "tryck", description: String(taps) },
      { type: "sekunder", description: String(seconds) },
    );
  expect(taps).toBeLessThanOrEqual(20);
});

// Back from the profile used to show the page as it was before the save, and the next save met "ändrad på en
// annan enhet" (Jonas 2026-11-26). Only a real browser has Next's router cache. M9006 is reported in full later.
test("3b. Tillbaka från profilen behåller det sparade", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9006/2025");
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  const saveOf = () =>
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/stamboken/arsrapport/M9006/2025"),
    );
  let saved = saveOf();
  await kvar(rabbit(page, "M9006-2411")).check();
  await saved;
  // "Dina uppgifter" are in the report now (step 5): the menu's profile link leaves it the same way.
  // The tests run at phone width, where the menu sits behind its button.
  await page.getByRole("button", { name: "Meny" }).click();
  await page.locator('a[href="/stamboken/profil"]:visible').first().click();
  await page.waitForURL("**/stamboken/profil");
  await page.goBack();
  await expect(kvar(rabbit(page, "M9006-2411"))).toBeChecked();
  saved = saveOf();
  await kvar(rabbit(page, "M9006-2412")).check();
  await saved;
  await expect(page.getByText(/annan enhet/)).toHaveCount(0);
  await page.reload();
  await expect(kvar(rabbit(page, "M9006-2411"))).toBeChecked();
  await expect(kvar(rabbit(page, "M9006-2412"))).toBeChecked();
});

test("4. Typ B: ovan användare, långsamt nät och smal skärm", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000); // two page loads over Slow 3G
  await loginInline(page, context, USERS.owner);
  // 320 px is the WCAG reflow width and a small phone. Large text is tested on a real phone
  // (docs/arsrapport/testmanus-anvandartyper.md in stamboken-drift): the report's CSS is in px, so a root font
  // size does not grow it.
  await page.setViewportSize({ width: 320, height: 640 });
  // Side scroll is noted, not asserted at once, so the later steps still run and test 11 finds M9002 submitted.
  let overflow = 0;
  const checkScroll = async () => {
    if (!(await noSideScroll(page))) overflow++;
  };
  // Slow 3G: 400 ms latency, about 500 kbit/s each way.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 400,
    downloadThroughput: (500 * 1024) / 8,
    uploadThroughput: (500 * 1024) / 8,
  });

  const t0 = Date.now();
  await page.goto("/stamboken/arsrapport/M9002/2025");
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  test.info().annotations.push({
    type: "sekunder till användbar sida",
    description: String((Date.now() - t0) / 1000),
  });
  await checkScroll();

  const first = rabbit(page, "M9002-2411");
  await kvar(first).check();
  await weight(first).fill("72");
  await expect(page.getByText("Menade du 7,2 kg?")).toBeVisible();
  await shot(page, "typ-b-grammhint");
  await page.getByRole("button", { name: "Ja, 7,2 kg" }).click();
  await expect(weight(first)).toHaveValue("7,2");
  const second = rabbit(page, "M9002-2412");
  await kvar(second).check();
  await weight(second).fill("2,9");

  // The autosave has reached the server: the draft holds both weights.
  await expect
    .poll(
      async () => {
        const draft = JSON.stringify(
          (await storedReport(page, "M9002")).draft?.data ?? {},
        );
        return draft.includes('"7,2"') && draft.includes('"2,9"');
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.reload();
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  await expect(kvar(rabbit(page, "M9002-2411"))).toBeChecked();
  await expect(weight(rabbit(page, "M9002-2411"))).toHaveValue("7,2");
  await expect(kvar(rabbit(page, "M9002-2412"))).toBeChecked();
  await expect(weight(rabbit(page, "M9002-2412"))).toHaveValue("2,9");

  for (const n of range(2413, 2415)) {
    const r = rabbit(page, `M9002-${n}`);
    await kvar(r).check();
    await weight(r).fill("2,8");
  }
  await kvar(rabbit(page, "M9002-2520")).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await checkScroll();
  await shot(page, "typ-b-formular");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await checkScroll();
  await shot(page, "typ-b-kvitto");
  expect(overflow, "side scroll at 320 px (WCAG 1.4.10)").toBe(0);
});

test("5. Typ C: stor besättning med döda och sålda", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9003/2025");
  await expect(rows(page)).toHaveCount(30);
  await hydrated(page);
  const r = (n: number) => rabbit(page, `M9003-${n}`);

  // 4 dead: three in October and the 2025 kit M9003-2551, first with a death in March, before its birth in May.
  for (const n of [2311, 2312, 2313]) await markDead(r(n), "10");
  await markDead(r(2551), "3");
  // 6 sold: five to a buyer outside the genebank and one to another herd of the genebank.
  const outside = [2321, 2322, 2441, 2442, 2555];
  for (const n of outside)
    await markSold(page, r(n), { outside: `Köpare ${n}` });
  await markSold(page, r(2556), { herd: "M1220" });
  // Registered at once and sold in 2025: off the list, under "Sålda under 2025".
  await expect(rows(page)).toHaveCount(24);
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: /^M9003-2556 Testkanin 56 till M1220/ }),
  ).toBeVisible();
  // 20 stay: 17 adults with a weight, 3 kits.
  for (const n of [...range(2314, 2320), ...range(2431, 2440)]) {
    await kvar(r(n)).check();
    await weight(r(n)).fill("2,8");
  }
  for (const n of [2552, 2553, 2554]) await kvar(r(n)).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await shot(page, "typ-c-formular");

  // The wide layout (issue 75). The viewport goes back to 375 px afterwards.
  await test.step("bred skärm", async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await rows(page).last().scrollIntoViewIfNeeded();
    await expect(page.getByText(/av 24 klara/)).toBeInViewport();
    await expect(page.getByLabel("Hitta en kanin")).toBeInViewport();
    await expect(page.getByRole("button", { name: SEND })).toBeInViewport();

    await page.setViewportSize({ width: 1440, height: 900 });
    await r(2314).scrollIntoViewIfNeeded();
    const box = await r(2314).boundingBox();
    expect(box!.height).toBeLessThanOrEqual(80);

    // A long name is seen whole (#536), in the row's two columns and in its three: both ends of each of its lines
    // are the name's own, not cut or covered.
    const name = r(2432).getByText(
      "Exempelbackagårdens Lilla Midsommarstjärna",
    );
    for (const width of [1000, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await name.scrollIntoViewIfNeeded();
      expect(
        await name.evaluate((el) =>
          [...el.getClientRects()].every((b) =>
            [b.left + 2, b.right - 2].every((x) =>
              el.contains(document.elementFromPoint(x, b.top + b.height / 2)),
            ),
          ),
        ),
        `the whole name at ${width} px`,
      ).toBe(true);
    }

    // Lägg till kanin: Far stands beside Mor, also when Mor's own button is shown (#536).
    await page
      .getByRole("button", { name: "Lägg till en kanin som saknas" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Kaninens nummer").fill("M9003-2599");
    await dialog.getByRole("button", { name: "Fortsätt" }).click();
    const mother = dialog.getByRole("combobox", { name: /^Mor\b/ });
    await mother.fill("M9003-2399");
    await expect(
      dialog.getByRole("button", { name: /^Lägg till modern/ }),
    ).toBeVisible();
    const mor = (await mother.boundingBox())!;
    const far = (await dialog
      .getByRole("combobox", { name: /^Far\b/ })
      .boundingBox())!;
    expect(far.y).toBeCloseTo(mor.y, 0);
    expect(far.x).toBeGreaterThan(mor.x + mor.width);
    // Escape in Mor closes its search list first; from a plain field it closes the dialog.
    await dialog.getByLabel("Intygsnummer").focus();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Släng", exact: true }).click();

    // A short window: Tab from the search field reaches a filter that nothing covers.
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByLabel("Hitta en kanin").focus();
    await page.keyboard.press("Tab");
    const unobscured = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const b = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        b.x + b.width / 2,
        b.y + b.height / 2,
      );
      return { name: el.textContent, ok: !!hit && el.contains(hit) };
    });
    expect(unobscured.name).toMatch(/^Inte klara/);
    expect(unobscured.ok).toBe(true);
    await page.setViewportSize({ width: 375, height: 812 });
  });

  await page.getByRole("button", { name: SEND }).click();
  const box = page.getByRole("alert").filter({ hasText: "inte klar" });
  await expect(box).toContainText("1 kanin är inte klar");
  await expect(box).toContainText(
    "Dödsdatumet kan inte vara före födelsen eller senare än i dag.",
  );
  await shot(page, "typ-c-fel-dodsdatum");
  await r(2551).locator('select[id^="month-"]').selectOption("6");
  await expect(box).toBeHidden();
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await expect(page.getByText("Klart. Årsrapporten för M9003")).toBeVisible();
  await shot(page, "typ-c-kvitto");

  // Change one row after the submission and send again.
  await page.getByRole("button", { name: "Ändra", exact: true }).click();
  await weight(r(2314)).fill("3,1");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  const changed = await storedReport(page, "M9003");
  expect(changed.report.revision).toBeGreaterThan(1);

  // Withdraw and send again. The receipt comes before the refreshed view: Dra tillbaka stays disabled until the view
  // has the new revision (the old one gave a false "ändrats på en annan enhet"), and the click waits for that.
  await page.getByRole("button", { name: "Dra tillbaka", exact: true }).click();
  await page.getByRole("button", { name: "Dra tillbaka rapporten" }).click();
  // The form is back and the report is gone.
  await expect(page.getByText(/^Dragen tillbaka/)).toBeVisible();
  await expect(page.getByRole("button", { name: SEND })).toBeVisible();
  await expect(page.getByText(/^Inskickad/)).toHaveCount(0);
  expect((await storedReport(page, "M9003")).report).toBeNull();
  await shot(page, "typ-c-dragen-tillbaka");
  // The six sales are the register's, not the report's: Dra tillbaka leaves them, and the rabbits stay off the list.
  await expect(rows(page)).toHaveCount(24);
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await shot(page, "typ-c-kvitto-igen");
});

test("6. Typ D: avslutar besättningen", async ({ page, context }) => {
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9004/2025");
  await expect(rows(page)).toHaveCount(3);
  await hydrated(page);
  await page
    .getByRole("checkbox", { name: "Jag avslutar min besättning" })
    .check();
  // The owner is not M9004's main member: only the main member chooses whether the membership ends (#330)
  await expect(
    page.getByRole("radio", { name: "Jag vill även avsluta mitt medlemskap" }),
  ).toBeDisabled();
  await expect(
    page.getByText(
      "Bara huvudmedlemmen väljer vad som händer med medlemskapet.",
    ),
  ).toBeVisible();
  await shot(page, "typ-d-formular");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await shot(page, "typ-d-kvitto");
});

test("7. Typ E: pappersblankett som hjälparen matar in", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.helper);
  await takePaperForm(page, "M9005");

  // The page reads no phone number from the register: the field is empty and the number is nowhere on it.
  await expect(page.locator("body")).not.toContainText("0700000005");
  for (const [k, n] of range(2411, 2415).entries())
    await enterPaperRow(page, "M9005", k, n, "2,8");
  await enterPaperRow(page, "M9005", 5, 2520, null);
  await expect(page.getByText("6 inmatade, 0 kvar")).toBeVisible();

  await page
    .getByRole("radiogroup", { name: "Publicering i Koharen" })
    .getByLabel("Nej", { exact: true })
    .check();
  await expect(page.getByLabel("Telefon", { exact: true })).toHaveValue("");
  await page.getByLabel("Telefon", { exact: true }).fill("0700000555");
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await shot(page, "typ-e-inmatning");
  await page.getByRole("button", { name: "Skicka och nästa blankett" }).click();
  await submitted(page);
  await expect(page.getByText(/Sparat i matrikeln: .*telefon/)).toBeVisible();
  await shot(page, "typ-e-kvitto");
  await page.getByRole("button", { name: "Nästa blankett" }).click();
  await expect(page).toHaveURL(/\/arsrapport\/M9006\/2025\?post=\d+$/);
});

test("8. Typ F: rapporterad både digitalt och på papper", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.owner);
  await reportAllKvar(page, "M9006");

  // Spec 5.5 (Blankett efter digital rapport): the form says "redan rapporterad den ..." and the helper
  // archives the form, or changes the report with a reason. M9006 sent two forms: one is archived, one changes.
  await loginInline(page, context, USERS.helper);
  await takePaperForm(page, "M9006");
  await expect(page.getByText(/^Redan rapporterad den /)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ändra rapporten" }),
  ).toBeDisabled();
  await page.getByLabel("Varför ändras rapporten?").fill("Pappret skiljer sig");
  await expect(
    page.getByRole("button", { name: "Ändra rapporten" }),
  ).toBeEnabled();
  await page.getByLabel("Varför ändras rapporten?").fill("");
  await shot(page, "typ-f-redan-rapporterad");
  await page.getByRole("button", { name: "Arkivera blanketten" }).click();
  await page.waitForURL(/\/stamboken\/inkorg/);
  await expect(
    page.getByText("Blanketten för M9006 är arkiverad."),
  ).toBeVisible();
  await expect(inboxItemsForHerd(page, "M9006")).toHaveCount(1); // the second form
  // The digital report stands.
  await loginInline(page, context, USERS.manager);
  expect((await storedReport(page, "M9006")).report.revision).toBe(1);

  // The second form says something else: 2415 died in October. The helper changes the report with a reason.
  await loginInline(page, context, USERS.helper);
  await takePaperForm(page, "M9006");
  await page.getByLabel("Varför ändras rapporten?").fill("Pappret skiljer sig");
  await page.getByRole("button", { name: "Ändra rapporten" }).click();
  await expect(rows(page).first()).toBeVisible();
  await hydrated(page);
  // The rows of the digital report are filled in; the paper differs on one rabbit.
  await markDead(rabbit(page, "M9006-2415"), "10");
  await shot(page, "typ-f-andra-rapporten");
  await page.getByRole("button", { name: "Skicka och nästa blankett" }).click();
  await expect(page).toHaveURL(/\/arsrapport\/M9102\/2025\?post=\d+$/, {
    timeout: SUBMIT_TIMEOUT_MS,
  });
  await expect(
    page.getByText("M9006 inskickad: 5 finns kvar, 1 död."),
  ).toBeVisible();
  await expect(page.getByLabel("Nummer efter M9102-")).toBeVisible();

  await loginInline(page, context, USERS.manager);
  const changed = await storedReport(page, "M9006");
  expect(changed.report.revision).toBe(2);
  const suffix = (id: string) =>
    changed.rabbits.find((r: { id: number }) => r.id === Number(id)).number;
  const entries = Object.fromEntries(
    Object.entries(changed.report.submitted.rabbits).map(([id, e]) => [
      suffix(id),
      e,
    ]),
  );
  expect(entries["M9006-2415"]).toMatchObject({
    val: "dod",
    dod: { ar: 2025, manad: 10 },
  });
  const rabbit2415 = await page.request.get(
    `${API_URL}/api/v2/individual/M9006-2415`,
  );
  expect((await rabbit2415.json()).death_date).toMatch(/^2025-10-/);
});

test("9. Typ G: död och försäljning vid årsskiftet", async ({
  page,
  context,
}) => {
  const villkor = async () =>
    (await storedReport(page, "M9007")).report.villkor;
  // Alive on 31 December is an ATTESTATION on that day, which the report view shows as last_reported.
  const alive = async () =>
    (await storedReport(page, "M9007")).rabbits
      .filter(
        (r: { last_reported: string | null }) =>
          r.last_reported === "2025-12-31",
      )
      .map((r: { number: string }) => r.number);
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9007/2025");
  await expect(rows(page)).toHaveCount(2);
  await hydrated(page);
  const male = rabbit(page, "M9007-2411");
  const female = rabbit(page, "M9007-2412");

  // a) Both leave on 1 January 2026: they lived on 31 December, so the herd has a male and a female.
  await male.getByRole("radio", { name: "Död", exact: true }).check();
  await male.getByLabel(/^År/).selectOption("2026");
  await male.locator('select[id^="month-"]').selectOption("1");
  await male.getByLabel("Dag (frivillig)").fill("1");
  await markSold(
    page,
    female,
    { herd: "M9001" },
    { ar: "2026", manad: "1", dag: "1" },
  );
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await shot(page, "typ-g-formular");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await loginInline(page, context, USERS.manager);
  expect(await villkor()).toMatchObject({ hane: true, hona: true });
  // The female's sale was registered at once: she counts by her move, without the report's attestation.
  expect(await alive()).toEqual(["M9007-2411"]);

  // b) The same on 31 December 2025: both were gone on 31 December.
  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9007/2025");
  await changeReport(page);
  await male.getByLabel(/^År/).selectOption("2025");
  await male.locator('select[id^="month-"]').selectOption("12");
  await male.getByLabel("Dag (frivillig)").fill("31");
  // Her sale is the register's: Ångra it, then sell her in the report, which goes with Skicka now.
  await female.getByRole("button", { name: "Ångra" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Ångra försäljning" })
    .click(); // Ångra asks first
  await expect(female.getByRole("radio", { name: "Såld" })).toBeVisible();
  await markSold(
    page,
    female,
    { herd: "M9001" },
    { ar: "2025", manad: "12", dag: "31" },
  );
  await shot(page, "typ-g-andrad");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  await loginInline(page, context, USERS.manager);
  expect(await villkor()).toMatchObject({ hane: false, hona: false });
  expect(await alive()).toEqual([]);
});

test("10. Paritet: samma svar på papper och digitalt ger samma data", async ({
  page,
  context,
}) => {
  const weights: Record<number, string> = {
    2411: "2,8",
    2412: "3,1",
    2413: "2,9",
    2414: "3,0",
  };

  await loginInline(page, context, USERS.owner);
  await page.goto("/stamboken/arsrapport/M9101/2025");
  await expect(rows(page)).toHaveCount(6);
  await hydrated(page);
  for (const [n, w] of Object.entries(weights)) {
    const r = rabbit(page, `M9101-${n}`);
    await kvar(r).check();
    await weight(r).fill(w);
  }
  await markDead(rabbit(page, "M9101-2415"), "10");
  await kvar(rabbit(page, "M9101-2520")).check();
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);

  await loginInline(page, context, USERS.helper);
  await takePaperForm(page, "M9102");
  const order = [2415, 2411, 2412, 2413, 2414, 2520];
  const number = page.getByLabel("Nummer efter M9102-");
  await number.focus();
  for (const [k, n] of order.entries()) {
    await expect(number).toBeFocused();
    await page.keyboard.type(String(n));
    await page.keyboard.press("Enter");
    const r = rows(page).nth(k);
    await expect(kvar(r)).toBeFocused();
    if (n === 2415) {
      await page.keyboard.press("2");
      const year = r.getByLabel(/^År/); // the year first, none preselected
      await expect(year).toBeFocused();
      await year.selectOption("2025");
      const month = r.getByLabel("Månad");
      await month.selectOption("10");
      await month.press("Enter");
    } else {
      await page.keyboard.press("1");
      if (weights[n]) {
        await weight(r).fill(weights[n]);
        await weight(r).press("Enter");
      }
    }
  }
  await page.getByRole("radio", { name: NO_DISEASE }).check();
  await shot(page, "paritet-papper");
  await page.getByRole("button", { name: "Skicka och nästa blankett" }).click();
  await expect(page).toHaveURL(/\/stamboken\/inkorg$/, {
    timeout: SUBMIT_TIMEOUT_MS,
  });

  await expect(
    page.getByText("M9102 inskickad: 5 finns kvar, 1 död."),
  ).toBeVisible();

  // Both stored reports, read as the manager. Dropped before the comparison, because they differ by design or by
  // the moment: ids (report, rabbits, inbox item), `received_at` and `report_date` (the day the form came in on
  // paper, the minute of the submit digitally), `source` and `inbox_item_id` (the channel), `received_on` and
  // `signed_on` (paper only), `withdraw_until`, and the herd code, which is cut from each rabbit's number.
  await loginInline(page, context, USERS.manager);
  const normalise = (
    herd: string,
    view: Awaited<ReturnType<typeof storedReport>>,
  ) => {
    type Rabbit = {
      id: number;
      number: string;
      state: string;
      death_date: string | null;
      last_reported: string | null;
    };
    const rabbits: Rabbit[] = view.rabbits;
    const suffix = (id: string) =>
      rabbits.find((r) => r.id === Number(id))!.number.replace(`${herd}-`, "");
    const {
      submitted,
      villkor,
      on_time,
      revision,
      status,
      can_change,
      can_withdraw,
    } = view.report;
    const {
      rabbits: entries,
      inbox_item_id,
      received_on,
      signed_on,
      ...body
    } = submitted;
    void [inbox_item_id, received_on, signed_on];
    return {
      report: { villkor, on_time, revision, status, can_change, can_withdraw },
      body,
      entries: Object.fromEntries(
        Object.entries(entries).map(([id, e]) => [suffix(id), e]),
      ),
      // what the report did to the register
      register: Object.fromEntries(
        rabbits.map((r) => [
          r.number.replace(`${herd}-`, ""),
          {
            state: r.state,
            death_date: r.death_date,
            last_reported: r.last_reported,
          },
        ]),
      ),
    };
  };
  // The register itself, per rabbit: the report's view hides a death before year-end (death_date is null for
  // both "none" and "before 31 December"), so the individual's own record is read, with its stored weights.
  const individuals = async (herd: string) =>
    Object.fromEntries(
      await Promise.all(
        [...range(2411, 2415), 2520].map(async (n) => {
          const res = await page.request.get(
            `${API_URL}/api/v2/individual/${herd}-${n}`,
          );
          expect(res.ok()).toBe(true);
          const { death_date, weights } = await res.json();
          return [String(n), { death_date, weights }];
        }),
      ),
    );
  const digital = {
    ...normalise("M9101", await storedReport(page, "M9101")),
    individuals: await individuals("M9101"),
  };
  const paper = {
    ...normalise("M9102", await storedReport(page, "M9102")),
    individuals: await individuals("M9102"),
  };
  // Equal is not enough: both channels could miss the same attestation. The five that stay are alive on 31
  // December in the register (an ATTESTATION that day, shown as last_reported), and the dead one is not.
  for (const view of [digital, paper]) {
    for (const n of ["2411", "2412", "2413", "2414", "2520"])
      expect(view.register[n].last_reported).toBe("2025-12-31");
    expect(view.register["2415"].last_reported).not.toBe("2025-12-31");
  }
  // Rabbit 2415 is dead in the register, in October 2025, in both herds.
  expect(digital.individuals["2415"].death_date).toMatch(/^2025-10-/);
  expect(paper.individuals["2415"].death_date).toMatch(/^2025-10-/);
  expect(digital.individuals["2412"].weights).toHaveLength(1);
  expect(Object.keys(digital.entries)).toHaveLength(6);
  expect(digital.entries["2415"]).toMatchObject({
    val: "dod",
    dod: { ar: 2025, manad: 10 },
  });
  expect(paper).toEqual(digital);
});

test("11. Genbanksansvarig ser rätt status för alla typer", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.manager);
  await page.goto("/stamboken/arsrapport/status/2025");
  for (const herd of [
    "M9001",
    "M9002",
    "M9003",
    "M9005",
    "M9006",
    "M9007",
    "M9101",
    "M9102",
  ])
    await expect(row(page, herd)).toContainText("Inskickad");
  for (const herd of ["M9001", "M9002", "M9003", "M9007", "M9101"])
    await expect(row(page, herd)).toContainText("inloggad");
  // M9006 was reported digitally and then changed from its second paper form: its report is now a paper one.
  for (const herd of ["M9005", "M9006", "M9102"])
    await expect(row(page, herd)).toContainText(/Inskickad\s*blankett/);
  await expect(row(page, "M9004")).toContainText("Avslutar");
  // test 6's owner is not M9004's main member, so the report holds no membership choice (#330)
  await expect(row(page, "M9004")).not.toContainText("Medlemskapet");
  await shot(page, "status-efter-rapporter");

  await page.goto("/stamboken/arsrapport/status/2025?filter=att_ringa");
  await expect(page.getByText("Inga besättningar att ringa.")).toBeVisible();
});

test("12. Dina uppgifter: huvudmedlemmen ändrar i rapporten, andra ser vem som gör det", async ({
  page,
  context,
}) => {
  await loginInline(page, context, USERS.owner);
  // M9001's main member is this account (5.11, D1): the details are filled in and saved when a field is left
  await page.goto("/stamboken/arsrapport/M9001/2025");
  await changeReport(page);
  await expect(page.getByText(/^E-post: /)).toBeVisible();
  await page.getByLabel("Telefon").fill("0709-555 666");
  await page.getByLabel("Telefon").blur();
  await expect(page.getByText("Kontaktuppgifter sparade")).toBeVisible();
  // test 9 sold M9007-2412 to M9001 on 31 December, so the report now asks about her too
  const bought = rabbit(page, "M9007-2412");
  await kvar(bought).check();
  await weight(bought).fill("2,8");
  await page.getByRole("button", { name: SEND }).click();
  await submitted(page);
  // saved already: the receipt lists only what Skicka itself wrote
  await expect(page.getByText("Sparat i matrikeln: telefon.")).toHaveCount(0);
  // M9002 is the account's herd, but its main member is someone else
  await page.goto("/stamboken/arsrapport/M9002/2025");
  await changeReport(page);
  await expect(
    page.getByText(
      "Huvudmedlemmen ändrar kontaktuppgifterna, kontot för stödet och svaret om Koharen.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Telefon")).toHaveCount(0);
});

test("13. En väntande kull finns kvar efter omladdning och slutförs efter köpet", async ({
  page,
  context,
}) => {
  // Typ C sold this doe outside the genebank in August. The manager answers for that seller.
  const mother = "M9003-2441";
  const father = "M9001-2412";
  const herd = "M9001";
  const dialog = page.getByRole("dialog");
  await loginInline(page, context, USERS.owner);
  await page.goto(`/stamboken/arsrapport/${herd}/2025`);
  await changeReport(page);
  await page
    .getByRole("button", { name: "Lägg till en kanin som saknas" })
    .click();
  await dialog.getByLabel("Kaninens nummer").fill(mother);
  await dialog.getByRole("button", { name: "Fortsätt" }).click();
  await dialog.getByLabel("Säljdatum").fill("2025-09-01");
  await dialog
    .getByRole("button", { name: "Skicka begäran till genbanksansvarig" })
    .click();
  await expect(dialog.getByRole("status")).toContainText(
    "Begäran har gått till genbanksansvarig",
  );
  await dialog.getByText("Stäng", { exact: true }).click();

  await page.getByRole("button", { name: "Lägg till kull" }).click();
  await dialog.getByRole("combobox", { name: "Mor" }).fill(mother);
  const option = page.getByRole("option", {
    name: /M9003-2441.*Väntar på köpet/,
  });
  await expect(option.getByText(/M9003-2441/)).toHaveCSS("opacity", "1");
  const badgeSize = await option
    .getByText("Väntar på köpet")
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(badgeSize).toBeGreaterThanOrEqual(12);
  await option.click();
  await dialog.getByRole("combobox", { name: "Far" }).fill(father);
  await page.getByRole("option", { name: /M9001-2412/ }).click();
  await dialog.getByLabel("Född", { exact: true }).fill("2025-10-06");
  await dialog.getByLabel("Antal födda").fill("5");
  await dialog.getByRole("button", { name: "Spara kullen" }).click();
  await expect(dialog.getByRole("status")).toContainText("Kullen är sparad");
  await dialog.getByRole("button", { name: "Klart" }).click();

  const litter = page
    .getByRole("row")
    .filter({ hasText: mother })
    .filter({ hasText: father });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await page.reload();
    await changeReport(page);
    const cells = litter.getByRole("cell");
    await expect(cells).toHaveCount(6);
    await expect(
      cells.nth(0).getByText("Väntar på köpet", { exact: true }),
    ).toBeVisible();
    await expect(cells.nth(1)).toContainText("6 oktober 2025");
    await expect(cells.nth(2)).toContainText(mother);
    await expect(cells.nth(2)).toContainText("Testkanin 41");
    await expect(cells.nth(3)).toContainText(father);
    await expect(cells.nth(3)).toContainText("Testkanin 12");
    await expect(cells.nth(4)).toHaveText("Födda: 5");
    await expect(cells.nth(5)).toContainText("5 (preliminärt)");
    expect(await noSideScroll(page), `sidled vid ${width} px`).toBe(true);
  }

  await loginInline(page, context, USERS.manager);
  const report = await storedReport(page, herd);
  const request = report.kopbegaranden.find(
    (r: { number: string }) => r.number === mother,
  );
  expect(request).toMatchObject({ state: "vantar", escalated: true });
  const approval = await page.request.post(
    `${API_URL}/api/v2/forsaljningsbegaran/${request.id}/godkann`,
    {
      data: { manager: true },
    },
  );
  expect(await approval.json()).toMatchObject({ state: "godkand" });

  await loginInline(page, context, USERS.owner);
  await page.goto(`/stamboken/arsrapport/${herd}/2025`);
  await changeReport(page);
  await expect(litter.getByText("Kan slutföras")).toBeVisible();
  await litter
    .getByRole("button", { name: "Slutför kullen född 6 oktober 2025" })
    .click();
  await dialog.getByLabel("Levande vid 6 veckor").fill("4");
  await dialog.getByRole("button", { name: "Spara kullen" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Kullen är registrerad",
  );
  await dialog.getByRole("button", { name: "Klart" }).click();
  await page.reload();
  await changeReport(page);
  await expect(litter.getByRole("cell").nth(5)).toHaveText(
    "Levande vid 6 veckor: 4",
  );
  await expect(litter.getByRole("button")).toHaveCount(0);
});

// #858: a litter without a 6-week count is said to lack it, never added as 0. Registered without one as the
// app does outside the report: a mating and then its birth with only the count born.
test("14. Kullen utan antal vid 6 veckor sägs sakna det", async ({
  page,
  context,
}) => {
  const herd = "M9002";
  const url = `/stamboken/arsrapport/${herd}/2025`;
  await loginInline(page, context, USERS.owner);
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`/api/v2/breeding${path}`, { data });
    expect(res.ok(), await res.text()).toBe(true);
    return res.json();
  };
  const mating = await post("", {
    breeding_herd: herd,
    mother: `${herd}-2413`,
    father: `${herd}-2414`,
    date: "2025-07-01",
  });
  await post(`/${mating.id}/birth`, { date: "2025-08-01", litter_size: 6 });

  const summary = page.getByText(/Antalet vid 6 veckor saknas för 1 kull\./);
  for (const who of [USERS.owner, USERS.manager]) {
    await loginInline(page, context, who);
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto(url);
      await changeReport(page);
      await expect(summary).toBeVisible();
      await expect(summary).not.toContainText("0 levande");
      expect(await noSideScroll(page), `sidled vid ${width} px`).toBe(true);
      await shot(
        page,
        `saknat-antal-${who === USERS.owner ? "uppfodare" : "ansvarig"}-${width}`,
      );
    }
  }

  // The owner of another genebank's herds gets neither the report nor the line.
  await loginInline(page, context, {
    username: "seed-gk-arsrapport@test.local",
    password: "seed-gk-arsrapport-pass",
  });
  await page.goto(url);
  await expect(
    page.getByRole("heading", { name: "Sidan kunde inte hittas" }),
  ).toBeVisible();
  await expect(summary).toHaveCount(0);
});

test("15. Bakåt stänger rutan och rapporten står kvar (#689)", async ({
  page,
  context,
}) => {
  const dialog = page.getByRole("dialog");
  await loginInline(page, context, USERS.owner);
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/stamboken/alla-kaniner");
    await page.goto("/stamboken/arsrapport/M9001/2025");
    await changeReport(page);
    const url = page.url();
    const add = page.getByRole("button", { name: "Lägg till kull" });
    await add.click();
    await expect(dialog).toBeVisible();
    const scrolled = await page.evaluate(() => window.scrollY);
    await page.goBack();
    await expect(dialog).toBeHidden();
    expect(page.url()).toBe(url);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    // the report is still open for changes: the page was not loaded again
    await add.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/\/stamboken\/alla-kaniner$/);
  }
});
