import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "../e2e-shared/test";
import sharp from "sharp";
import { loginInline, TEST_USERS, type TestRole } from "../e2e-shared/auth";

// The public rabbit ads (#60). The API runs with ANNONSER=true and log-only mail. test-member sells from G1274; each
// rabbit here is one no other spec uses. Its ads are ended and its sale, photos and certificate taken away before and
// after, so the spec can run again on the same database. Each flow runs at both widths.
const RABBIT = {
  seller: { number: "G1274-2368", name: "Visby Test-19" },
  breeders: { number: "G1274-2469", name: "Visby Test-20" },
  removed: { number: "G1274-2267", name: "Visby Test-18" },
  edited: { number: "G1274-2166", name: "Visby Test-17" },
};
type Rabbit = (typeof RABBIT)[keyof typeof RABBIT];
const HERD = "G1274";
const BUYER_HERD = "G9960";
const PHONE = 375;
const WIDTHS = [1280, PHONE];
// a run by hand names its API container, as for mutation-rabbit-photos
const container = process.env.E2E_API_CONTAINER ?? "test-api";

test.describe.configure({ timeout: 180_000 });

const open: BrowserContext[] = [];
test.afterEach(async () => {
  for (const context of open.splice(0)) await context.close();
});

/** A reader of their own: signed in as `role`, or without an account. */
async function as(browser: Browser, role: TestRole | null, width = 1280) {
  const context = await browser.newContext({
    // the project's state is test-gk-owner's
    storageState: { cookies: [], origins: [] },
    viewport: { width, height: width === PHONE ? 812 : 900 },
  });
  open.push(context);
  const page = await context.newPage();
  if (role) {
    await loginInline(page, context, TEST_USERS[role]);
    // the seller's pages are in riktiga stamboken, where the host's ads are
    await context.addCookies([
      { name: "sb_mode", value: "prod", url: test.info().project.use.baseURL! },
    ]);
  }
  return page;
}

function fixture(
  argument:
    | { number: string; certificate: string | null }
    | { from: string; kind: "annons.kod" | "annons.svar" }
    | { removed: number }
    | { remind: number },
): { text: string } | null {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify(argument)],
    {
      input: readFileSync(new URL("fixtures/annonser.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

/** The mail's text; the queue is written after the answer, so it is waited for. */
async function mailText(argument: Parameters<typeof fixture>[0]) {
  let text = "";
  await expect(() => {
    const queued = fixture(argument);
    expect(queued).not.toBeNull();
    text = queued!.text;
  }).toPass({ timeout: 15_000 });
  return text;
}

async function individual(page: Page, number: string) {
  const response = await page.request.get(`/api/v2/individual/${number}`);
  expect(response.ok()).toBeTruthy();
  return response.json();
}

/**
 * Takes back a sale to the buyer, ends the rabbit's ads and removes its photos. The seed's rabbits have no certificate,
 * and only a rabbit with one may be advertised.
 */
async function reset(
  browser: Browser,
  { number }: Rabbit,
  certificate: string | null = `E2E-${number}`,
) {
  const admin = (await as(browser, "admin")).request;
  const history = await admin.get(`/api/v2/individual/${number}/herd-tracking`);
  expect(history.ok()).toBeTruthy();
  for (const row of (await history.json()).rows) {
    if (row.voided_at || row.herd?.herd !== BUYER_HERD) continue;
    const voided = await admin.post(`/api/v2/herd-tracking/${row.id}/void`, {
      data: { reason: "Testet återställer", operation_id: randomUUID() },
    });
    expect(voided.ok()).toBeTruthy();
  }
  const seller = await as(browser, "member");
  await expect(async () => {
    const { ad } = await individual(seller, number);
    if (ad?.id) {
      const ended = await seller.request.post(
        `/api/v2/marknad/${ad.id}/avsluta`,
        { data: {} },
      );
      expect(ended.ok()).toBeTruthy();
    }
    // an older ad of the same rabbit shows when the newer is gone
    expect((await individual(seller, number)).ad).toMatchObject({ id: null });
  }).toPass({ timeout: 30_000 });
  const photos = await admin.get(`/api/v2/individual/${number}/foton`);
  for (const { id } of (await photos.json()).photos)
    expect((await admin.delete(`/api/v2/foton/${id}`)).status()).toBe(204);
  fixture({ number, certificate });
}

async function addPhoto(page: Page, number: string) {
  const buffer = await sharp({
    create: { width: 800, height: 600, channels: 3, background: "#7a9e7e" },
  })
    .jpeg()
    .toBuffer();
  const response = await page.request.post(
    `/api/v2/individual/${number}/foton`,
    {
      multipart: {
        file: { name: "kanin.jpg", mimeType: "image/jpeg", buffer },
        id: randomUUID(),
        individual_id: String((await individual(page, number)).id),
        allowed: "false",
        photographer: "",
      },
    },
  );
  expect(response.status()).toBe(201);
}

/** The account as a draft says who wrote it. */
async function konto(page: Page) {
  const user = await (await page.request.get("/api/user")).json();
  return `konto-${user.id}`;
}

/** A published ad, made through the API by the seller. */
async function publish(
  seller: Page,
  number: string,
  fields: Record<string, unknown> = {},
) {
  const created = await seller.request.post("/api/v2/marknad", {
    data: {
      konto: await konto(seller),
      individuals: [(await individual(seller, number)).id],
      body: "Lugn och social.",
      town: "Visby",
      region: "Gotland",
      price: 500,
      audience: "alla",
      ...fields,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id, updated_at } = await created.json();
  const published = await seller.request.post(
    `/api/v2/marknad/${id}/publicera`,
    { data: { seen_updated_at: updated_at } },
  );
  expect(published.status(), await published.text()).toBe(200);
  return id as number;
}

/** Waits until React has taken over the element: what is typed or clicked before that is lost. */
async function hydrated(element: Locator) {
  await expect
    .poll(
      () =>
        element.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps")),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
}

/** No sideways scrolling, and nothing serious or critical for axe. */
async function check(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    )
    .toBeLessThanOrEqual(0);
  // Again until it holds: a fade ends, and after a server action Next streams the title in a moment behind the page
  await expect(async () => {
    const { violations } = await new AxeBuilder({ page })
      // the shell's top bar has its own fault (label-content-name-mismatch), not the ads'
      .exclude("header")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`),
    ).toEqual([]);
  }).toPass({ timeout: 15_000 });
}

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const gone = (page: Page) => heading(page, "Annonsen finns inte längre");
const contact = (page: Page) =>
  page.getByRole("button", { name: /^(Skicka|Fortsätt)$/ });

/** The reply form of someone without an account, up to the code. Returns the address written. */
async function writeAsOutsider(page: Page, id: number, message: string) {
  const email = `pw-annons-${randomUUID().slice(0, 12)}@example.org`;
  await page.goto(`/annonser/${id}`);
  const send = page.getByRole("button", { name: "Fortsätt" });
  await hydrated(send);
  await page.getByLabel("Meddelande").fill(message);
  await page.getByLabel("Din e-post").fill(email);
  await send.click();
  await expect(
    page.getByRole("heading", { name: "Skriv koden" }),
  ).toBeVisible();
  return email;
}

async function typeCode(page: Page, email: string) {
  const text = await mailText({ from: email, kind: "annons.kod" });
  await page
    .getByLabel("Kod", { exact: true })
    .fill(/^\d{4} \d{4}$/m.exec(text)![0]);
  await page.getByRole("button", { name: "Skicka meddelandet" }).click();
}

/** A member has opened the ad: without an account no address of it holds the numbers. */
async function expectNoNumber(
  browser: Browser,
  id: number,
  { number, name }: Rabbit,
) {
  const member = await as(browser, "newcomer");
  await member.goto(`/annonser/${id}`);
  // the control: the number is there to be leaked
  await expect(member.getByText(number, { exact: true })).toBeVisible();

  const { request } = await as(browser, null);
  const answers = [
    ["text/html", await request.get(`/annonser/${id}`)],
    [
      "text/x-component",
      await request.get(`/annonser/${id}`, { headers: { RSC: "1" } }),
    ],
  ] as const;
  let image = "";
  for (const [type, answer] of answers) {
    expect(answer.status()).toBe(200);
    expect(answer.headers()["content-type"]).toContain(type);
    const text = await answer.text();
    expect(text).toContain(name);
    // the herd is the first half of the number
    expect(text).not.toContain(HERD);
    image ||= /property="og:image" content="([^"]+)"/.exec(text)?.[1] ?? "";
  }
  const url = new URL(image, test.info().project.use.baseURL);
  const picture = await request.get(url.pathname + url.search);
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/jpeg");
  expect((await picture.body()).includes(HERD)).toBe(false);
  expect(image).not.toContain(HERD);
  expect(picture.headers()["content-disposition"] ?? "").not.toContain(HERD);
}

for (const width of WIDTHS) {
  test(`säljaren annonserar från kaninens sida, och en utomstående läser och svarar med kod vid ${width} px`, async ({
    browser,
  }) => {
    const rabbit = RABBIT.seller;
    await reset(browser, rabbit);
    try {
      const seller = await as(browser, "member", width);
      await addPhoto(seller, rabbit.number);
      await seller.goto(`/stamboken/individ/${rabbit.number}`);
      const advertise = seller.getByRole("link", {
        name: `Annonsera ${rabbit.name}`,
      });
      await expect(advertise).toBeVisible({ timeout: 60_000 });
      await check(seller);
      await advertise.click();

      await expect(heading(seller, "Skriv annonsen")).toBeVisible({
        timeout: 60_000,
      });
      const preview = seller.getByRole("button", { name: "Förhandsgranska" });
      await hydrated(preview);
      await seller
        .getByLabel(`Berätta om ${rabbit.name}`)
        .fill("Lugn hona som är van vid barn.");
      await seller.getByRole("combobox", { name: "Ort" }).fill("Visby");
      await seller.getByRole("option", { name: "Visby, Gotland" }).click();
      await seller.getByLabel("Pris i kronor (om du vill)").fill("600");
      await check(seller);
      await preview.click();

      await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible();
      await expect(seller.getByText("Säljes i Visby")).toBeVisible();
      await expect(
        seller.getByText(rabbit.number, { exact: true }),
      ).toHaveCount(0);
      await seller.getByRole("button", { name: "Medlem", exact: true }).click();
      await expect(
        seller.getByText(rabbit.number, { exact: true }),
      ).toBeVisible();
      await check(seller);
      await seller.getByRole("button", { name: "Publicera" }).click();

      await expect(seller.getByText("Det här är din annons.")).toBeVisible({
        timeout: 60_000,
      });
      const id = Number(new URL(seller.url()).pathname.split("/").at(-1));
      await check(seller);
      await seller.goto(`/stamboken/individ/${rabbit.number}`);
      await expect(seller.getByText(/^Annonserad till /)).toBeVisible();
      await check(seller);

      await expectNoNumber(browser, id, rabbit);

      const outsider = await as(browser, null, width);
      await outsider.goto("/annonser");
      const card = outsider.locator(`a[href="/annonser/${id}"]`);
      await expect(card).toContainText(rabbit.name);
      await check(outsider);
      await outsider.goto("/annonser/regler");
      await expect(heading(outsider, "Regler för annonser")).toBeVisible();
      await check(outsider);
      // the reminder's page, here without the mail's token
      await outsider.goto("/annonser/forlang");
      await expect(
        outsider.getByText("Öppna länken i mejlet för att förlänga annonsen."),
      ).toBeVisible();
      await check(outsider);

      const message = `Finns hon kvar? ${randomUUID()}`;
      const email = await writeAsOutsider(outsider, id, message);
      await check(outsider);
      await typeCode(outsider, email);
      await expect(
        outsider.getByRole("heading", { name: "Meddelandet är skickat" }),
      ).toBeVisible();
      await check(outsider);
      const mail = await mailText({ from: email, kind: "annons.svar" });
      expect(mail).toContain(message);
      expect(mail).toContain("E-postadressen är bekräftad med kod.");
    } finally {
      await reset(browser, rabbit, null);
    }
  });

  test(`en annons för besättningar nekar medlemmen utan besättning och tar emot den som har en vid ${width} px`, async ({
    browser,
  }) => {
    const rabbit = RABBIT.breeders;
    await reset(browser, rabbit);
    try {
      const seller = await as(browser, "member");
      const id = await publish(seller, rabbit.number, {
        audience: "besattning",
      });

      const newcomer = await as(browser, "newcomer", width);
      await newcomer.goto(`/annonser/${id}`);
      await expect(
        newcomer.getByRole("heading", {
          name: "Säljs till genbanksbesättningar",
        }),
      ).toBeVisible();
      await expect(
        newcomer.getByRole("link", { name: "Så blir du en besättning" }),
      ).toBeVisible();
      await expect(newcomer.getByLabel("Meddelande")).toHaveCount(0);
      await check(newcomer);
      const refused = await newcomer.request.post(
        `/api/v2/marknad/${id}/kontaktuppgifter`,
        { data: {} },
      );
      expect(refused.status()).toBe(403);

      const buyer = await as(browser, "buyer", width);
      await buyer.goto(`/annonser/${id}`);
      await expect(
        buyer.getByText(`Har genbanksbesättningen ${BUYER_HERD}`, {
          exact: false,
        }),
      ).toBeVisible();
      await hydrated(contact(buyer));
      const message = `Jag har plats i min besättning. ${randomUUID()}`;
      await buyer.getByLabel("Meddelande").fill(message);
      await check(buyer);
      await contact(buyer).click();
      // signed in with an address in the register: no code
      await expect(
        buyer.getByRole("heading", { name: "Meddelandet är skickat" }),
      ).toBeVisible();
      const mail = await mailText({
        from: TEST_USERS.buyer.username + "@example.org",
        kind: "annons.svar",
      });
      expect(mail).toContain(message);
      expect(mail).toContain(BUYER_HERD);
    } finally {
      await reset(browser, rabbit, null);
    }
  });

  test(`genbanksansvarig tar bort en annons med motivering vid ${width} px`, async ({
    browser,
  }) => {
    const rabbit = RABBIT.removed;
    await reset(browser, rabbit);
    try {
      const seller = await as(browser, "member", width);
      const id = await publish(seller, rabbit.number);

      const manager = await as(browser, "manager", width);
      await manager.goto(`/annonser/${id}`);
      const remove = manager.getByRole("button", { name: "Ta bort annonsen" });
      await hydrated(remove);
      await remove.click();
      const why = manager.getByLabel("Varför tas annonsen bort?");
      await expect(why).toBeVisible();
      await check(manager);
      await remove.click();
      await expect(why).toHaveAccessibleDescription(
        /Skriv varför annonsen tas bort\./,
      );
      const note = `Texten hör inte hemma här. ${randomUUID()}`;
      await why.fill(note);
      await remove.click();
      await expect(manager.getByText("Annonsen är borttagen.")).toBeVisible();
      await expect(remove).toHaveCount(0);
      await expect(why).toHaveCount(0);
      await check(manager);

      const outsider = await as(browser, null, width);
      await outsider.goto(`/annonser/${id}`);
      await expect(gone(outsider)).toBeVisible();
      await check(outsider);
      await seller.goto("/stamboken/annonser");
      const row = seller.locator(`section[aria-labelledby="rad-${id}"]`);
      await expect(row).toContainText("Borttagen av föreningen");
      await expect(row).toContainText(note);
      await check(seller);
      expect(await mailText({ removed: id })).toContain(note);
    } finally {
      await reset(browser, rabbit, null);
    }
  });

  test(`säljaren ändrar och förlänger en publicerad annons från Mina annonser vid ${width} px`, async ({
    browser,
  }) => {
    const rabbit = RABBIT.edited;
    await reset(browser, rabbit);
    try {
      const seller = await as(browser, "member", width);
      const id = await publish(seller, rabbit.number, { body: "Före." });
      const outsider = await as(browser, null, width);

      await seller.goto("/stamboken/annonser");
      const row = seller.locator(`section[aria-labelledby="rad-${id}"]`);
      await expect(row).toContainText("Publicerad till");
      await check(seller);
      await row.getByRole("link", { name: "Ändra" }).click();
      await expect(heading(seller, "Ändra annonsen")).toBeVisible({
        timeout: 60_000,
      });
      const preview = seller.getByRole("button", { name: "Förhandsgranska" });
      await hydrated(preview);
      await seller.getByLabel(`Berätta om ${rabbit.name}`).fill("Efter.");
      await preview.click();
      await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible();
      await expect(seller.getByText("Efter.", { exact: true })).toBeVisible();
      await check(seller);
      // previewed, not saved
      await outsider.goto(`/annonser/${id}`);
      await expect(outsider.getByText("Före.", { exact: true })).toBeVisible();
      await seller.getByRole("button", { name: "Spara ändringarna" }).click();
      await expect(seller.getByText("Det här är din annons.")).toBeVisible({
        timeout: 60_000,
      });
      await outsider.reload();
      await expect(outsider.getByText("Efter.", { exact: true })).toBeVisible();

      const expires = async () => {
        const view = await seller.request.get(`/api/v2/marknad/${id}/redigera`);
        return Date.parse((await view.json()).expires_at);
      };
      const before = await expires();
      await seller.goto("/stamboken/annonser");
      const extend = row.getByRole("button", { name: "Förläng 90 dagar" });
      await hydrated(extend);
      await extend.click();
      await expect(row.getByRole("status").first()).toContainText(
        "Annonsen ligger uppe till",
      );
      expect(await expires()).toBeGreaterThan(before);
      await check(seller);
    } finally {
      await reset(browser, rabbit, null);
    }
  });

  test(`kaninen säljs medan en kod väntar, och annonsen försvinner vid ${width} px`, async ({
    browser,
  }) => {
    const rabbit = RABBIT.seller;
    await reset(browser, rabbit);
    try {
      const seller = await as(browser, "member", width);
      const id = await publish(seller, rabbit.number);
      const outsider = await as(browser, null, width);
      const email = await writeAsOutsider(outsider, id, "Finns hon kvar?");

      await seller.goto(`/annonser/${id}`);
      await seller
        .getByRole("link", { name: "Registrera försäljningen" })
        .click();
      const sale = seller.getByRole("dialog", { name: /^Sälj / });
      await expect(sale).toBeVisible({ timeout: 60_000 });
      await sale
        .getByRole("combobox", { name: "Ny besättning" })
        .fill(BUYER_HERD);
      await seller.getByRole("option", { name: BUYER_HERD }).click();
      await sale.getByRole("checkbox", { name: /^Jag har tagit del/ }).check();
      await sale.getByRole("button", { name: "Bekräfta försäljning" }).click();
      await expect(seller.getByText(/ är såld till /).first()).toBeVisible({
        timeout: 30_000,
      });

      await typeCode(outsider, email);
      await expect(
        outsider.getByText("Annonsen går inte längre att svara på."),
      ).toBeVisible();
      await check(outsider);
      expect(fixture({ from: email, kind: "annons.svar" })).toBeNull();
      await outsider.reload();
      await expect(gone(outsider)).toBeVisible();
      await outsider.goto("/annonser");
      await expect(heading(outsider, "Annonser")).toBeVisible();
      await expect(outsider.locator(`a[href="/annonser/${id}"]`)).toHaveCount(
        0,
      );
      await check(outsider);
    } finally {
      await reset(browser, rabbit, null);
    }
  });
}

test("länken i påminnelsen förlänger annonsen en gång, utan inloggning", async ({
  browser,
}) => {
  await reset(browser, RABBIT.edited);
  try {
    const seller = await as(browser, "member", PHONE);
    const id = await publish(seller, RABBIT.edited.number);
    const mail = await mailText({ remind: id });
    const link = /\/annonser\/forlang#\S+/.exec(mail)![0];
    const reader = await as(browser, null, PHONE);
    await reader.goto(link);
    const extend = reader.getByRole("button", { name: "Förläng 90 dagar" });
    await expect(extend).toBeVisible({ timeout: 60_000 });
    await check(reader);
    await shot(reader, "forlang");
    await extend.click();
    await expect(reader.getByText("Annonsen är förlängd.")).toBeVisible();
    // the token is out of the address, and the mail's link is used up
    expect(new URL(reader.url()).hash).toBe("");
    const again = await as(browser, null, PHONE);
    await again.goto(link);
    await expect(again.getByText("Länken gäller inte längre.")).toBeVisible();
    await check(again);
  } finally {
    await reset(browser, RABBIT.edited, null);
  }
});

test("två kaniner i en annons, den ena lämnar den, och koden spärras efter tre fel", async ({
  browser,
}) => {
  const [first, second] = [RABBIT.seller, RABBIT.breeders];
  await reset(browser, first);
  await reset(browser, second);
  try {
    const seller = await as(browser, "member", PHONE);
    const ids = [];
    for (const { number } of [first, second])
      ids.push((await individual(seller, number)).id);
    const id = await publish(seller, first.number, { individuals: ids });
    const outsider = await as(browser, null, PHONE);
    const email = await writeAsOutsider(outsider, id, "Finns båda kvar?");
    const code = outsider.getByLabel("Kod", { exact: true });
    const confirm = outsider.getByRole("button", {
      name: "Skicka meddelandet",
    });
    const right = /^\d{4} \d{4}$/m.exec(
      await mailText({ from: email, kind: "annons.kod" }),
    )![0];
    const wrong = right === "0000 0000" ? "1111 1111" : "0000 0000";
    for (let n = 0; n < 3; n++) {
      await code.fill(wrong);
      await confirm.click();
      await expect(confirm).toBeEnabled();
      await expect(
        outsider.getByText("Koden stämmer inte. Läs i mejlet och försök igen."),
      ).toBeVisible();
    }
    await code.fill(right);
    await confirm.click();
    await expect(
      outsider.getByText("Koden gäller inte längre.", { exact: false }),
    ).toBeVisible();
    await check(outsider);
    await shot(outsider, "kod-sparrad");
    await outsider.getByRole("button", { name: "Skicka koden igen" }).click();
    await expect(
      outsider.getByText("Vi har mejlat en ny kod.", { exact: false }),
    ).toBeVisible();
    await typeCode(outsider, email);
    await expect(
      outsider.getByRole("heading", { name: "Meddelandet är skickat" }),
    ).toBeVisible();

    const reader = await as(browser, null, PHONE);
    await reader.goto(`/annonser/${id}`);
    await expect(
      heading(reader, `${first.name} och ${second.name}`),
    ).toBeVisible();
    await check(reader);
    await shot(reader, "tva-kaniner");
    fixture({ number: second.number, certificate: null });
    await reader.reload();
    await expect(heading(reader, first.name)).toBeVisible();
    await expect(reader.getByText(second.name)).toHaveCount(0);
  } finally {
    await reset(browser, first, null);
    await reset(browser, second, null);
  }
});

test("den som bara har den äldre ägarrollen får inte annonsera", async ({
  browser,
}) => {
  const { number, name } = RABBIT.edited;
  const owner = await as(browser, "owner", PHONE);
  // Mina annonser says the same as the rabbit's page
  await owner.goto("/stamboken/annonser");
  await expect(
    owner.getByText("Ditt konto är inte kopplat till medlemsregistret.", {
      exact: false,
    }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(owner.getByText("Börja på kaninens sida")).toHaveCount(0);
  await check(owner);
  await owner.goto(`/stamboken/individ/${number}`);
  await expect(
    owner.getByText("Ditt konto är inte kopplat till medlemsregistret.", {
      exact: false,
    }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    owner.getByRole("link", { name: `Annonsera ${name}` }),
  ).toHaveCount(0);
  await check(owner);
  const refused = await owner.request.post("/api/v2/marknad", {
    data: {
      konto: await konto(owner),
      individuals: [(await individual(owner, number)).id],
    },
  });
  expect(refused.status()).toBe(400);
});

test("skötaren med tillgång till besättningen erbjuds att annonsera, när kaninen har intyg", async ({
  browser,
}) => {
  const { number, name } = RABBIT.edited;
  await reset(browser, RABBIT.edited);
  const keeper = await as(browser, "keeper", PHONE);
  const advertise = keeper.getByRole("link", { name: `Annonsera ${name}` });
  await keeper.goto(`/stamboken/individ/${number}`);
  await expect(advertise).toBeVisible({ timeout: 60_000 });
  await check(keeper);
  await reset(browser, RABBIT.edited, null);
  await keeper.reload();
  await expect(
    keeper.getByText("Kaninen behöver ett intyg innan du kan annonsera den."),
  ).toBeVisible({ timeout: 60_000 });
  await expect(advertise).toHaveCount(0);
  await check(keeper);
});

/** The wanted ads a spec run has made: the member without a herd has no rabbit to reset by. */
async function endWanted(page: Page) {
  const { ads } = await (await page.request.get("/api/v2/marknad/mina")).json();
  for (const ad of ads)
    if (ad.kind === "sok" && !["borttagen", "nekad"].includes(ad.state)) {
      const ended = await page.request.post(
        `/api/v2/marknad/${ad.id}/avsluta`,
        { data: {} },
      );
      expect(ended.ok(), await ended.text()).toBeTruthy();
    }
}

/** Screenshots for a look by hand; nothing without the variable. */
async function shot(page: Page, name: string) {
  const dir = process.env.E2E_SHOTS;
  if (dir)
    await page.screenshot({
      path: `${dir}/${name}-${page.viewportSize()!.width}.png`,
      fullPage: true,
    });
}

const koharenCount = async (page: Page) =>
  (await (await page.request.get("/api/v2/marknad/koharen")).json())
    .count as number;

for (const width of WIDTHS) {
  test(`en medlem utan besättning skriver vad hen söker, och bara en medlem kan svara vid ${width} px`, async ({
    browser,
  }) => {
    const writer = await as(browser, "newcomer", width);
    const manager = await as(browser, "manager", width);
    await endWanted(writer);
    try {
      const before = await koharenCount(manager);
      await writer.goto("/annonser");
      const write = writer.getByRole("link", { name: "Skriv en sökes-annons" });
      await expect(write).toBeVisible({ timeout: 60_000 });
      await shot(writer, "lista-medlem");
      await writer.goto("/stamboken/annonser");
      await expect(write).toBeVisible({ timeout: 60_000 });
      if (width === 1280)
        await expect(
          writer.getByRole("link", { name: "Annonser", exact: true }).first(),
        ).toBeVisible();
      await write.click();

      // 80 characters, one of them a long word, as the title may be
      const title =
        `Hona till min besättning ${randomUUID().slice(0, 8)} avelsdjursbesättningsönskemål`.padEnd(
          80,
          "önskemål",
        );
      expect(title).toHaveLength(80);
      const preview = writer.getByRole("button", { name: "Förhandsgranska" });
      await hydrated(preview);
      // the server's refusals, each at its field
      await preview.click();
      await expect(writer.locator("#falt-breed-error")).toHaveText(
        "Välj en ras.",
      );
      await writer.getByRole("radio", { name: "Båda raserna" }).check();
      await writer.getByLabel("Vad söker du?").fill(title);
      await writer.getByLabel("Berätta mer").fill("Gärna viltgrå.");
      await writer.getByLabel("Ort", { exact: true }).fill("Visby, Gotland");
      await writer.keyboard.press("Escape");
      await writer.getByRole("checkbox", { name: /Koharen/ }).check();
      // a draft left and reopened
      await writer.reload();
      await expect(writer.getByLabel("Vad söker du?")).toHaveValue(title);
      await hydrated(preview);
      await preview.click();
      await expect(writer.locator("#falt-koharen-error")).toHaveText(
        "Koharens läsare behöver ditt telefonnummer eller din e-post. Kryssa för något av dem.",
      );
      await shot(writer, "formular-nekat");
      await writer.getByRole("checkbox", { name: /Min e-post/ }).check();
      await preview.click();
      await expect(writer.getByText(`Sökes i Visby`)).toBeVisible();
      await check(writer);
      await shot(writer, "forhandsgranskning");
      await writer.getByRole("button", { name: "Publicera" }).click();
      await expect(heading(writer, title)).toBeVisible({ timeout: 60_000 });
      const id = Number(writer.url().split("/").at(-1));
      await check(writer);

      const outsider = await as(browser, null, width);
      await outsider.goto(`/annonser/${id}`);
      await expect(
        outsider.getByRole("heading", {
          name: "Bara medlemmar kan svara på den här annonsen.",
        }),
      ).toBeVisible();
      await expect(contact(outsider)).toHaveCount(0);
      await check(outsider);
      await shot(outsider, "annons-utomstaende");
      await outsider.goto("/annonser");
      const kind = outsider.getByRole("group", { name: "Säljes eller sökes" });
      await hydrated(kind.getByRole("button", { name: "Sökes" }));
      await kind.getByRole("button", { name: "Sökes" }).click();
      await outsider
        .getByRole("group", { name: "Ras" })
        .getByRole("button", { name: "Mellerudskanin" })
        .click();
      await expect(
        outsider.getByRole("heading", { level: 2, name: title }),
      ).toBeVisible();
      await check(outsider);
      await shot(outsider, "lista-utan-konto");

      const member = await as(browser, "member", width);
      await member.goto(`/annonser/${id}`);
      const send = member.getByRole("button", { name: "Skicka" });
      await hydrated(send);
      await shot(member, "annons-medlem");
      await member.getByLabel("Meddelande").fill("Jag har en hona.");
      await send.click();
      await expect(
        member.getByRole("heading", { name: "Meddelandet är skickat" }),
      ).toBeVisible();

      const reply = await mailText({
        from: "test-member@test.local",
        kind: "annons.svar",
      });
      expect(reply).toContain(title);
      expect(reply).not.toMatch(/säljar|köpar|kanin(en)? såld/i);

      await expect.poll(() => koharenCount(manager)).toBe(before + 1);
      await manager.goto("/stamboken/annonser");
      await expect(
        manager.getByRole("link", { name: "Ladda ner annonserna" }),
      ).toBeVisible({ timeout: 60_000 });
      await check(manager);
      await shot(manager, "koharen-genbanksansvarig");
      const file = await manager.request.get("/api/v2/marknad/koharen/fil");
      expect(file.status()).toBe(200);
      expect(file.headers()["content-type"]).toBe("application/zip");

      await member.goto("/stamboken/annonser");
      await expect(
        member.getByRole("heading", { level: 1, name: "Mina annonser" }),
      ).toBeVisible({ timeout: 60_000 });
      await expect(member.getByText("Annonser till Koharen")).toHaveCount(0);
      await writer.goto("/stamboken/annonser");
      await expect(writer.getByRole("heading", { name: title })).toBeVisible();
      await check(writer);
      await shot(writer, "mina-annonser");
    } finally {
      await endWanted(writer);
    }
  });
}

test("ett konto utan medlemskap får ingen knapp för sökes-annons och nekas på adressen", async ({
  browser,
}) => {
  const owner = await as(browser, "owner", PHONE);
  await owner.goto("/annonser");
  await expect(
    owner.getByRole("heading", { level: 1, name: "Annonser" }),
  ).toBeVisible();
  const write = owner.getByRole("link", { name: "Skriv en sökes-annons" });
  await expect(write).toHaveCount(0);
  await owner.goto("/stamboken/annonser/ny?typ=sok");
  await expect(
    owner.getByText("Bara medlemmar kan skriva en annons."),
  ).toBeVisible({ timeout: 60_000 });
  await check(owner);
  await shot(owner, "nekad-utan-medlemskap");
});

// a litter of its own, born on a day no other spec uses; removing it takes its ads and photos with it
const LITTER = {
  breeding_herd: HERD,
  mother: "G1274-2112",
  father: "G1274-2111",
};
const born = () =>
  new Date(Date.now() - 56 * 86_400_000).toISOString().slice(0, 10);

async function removeLitters(seller: Page) {
  const { breedings } = await (
    await seller.request.get(`/api/breeding/${HERD}`)
  ).json();
  for (const litter of breedings) {
    if (litter.mother !== LITTER.mother || !(litter.birth_date > "2026-09-01"))
      continue; // an open mating has no date
    const { roster } = await (
      await seller.request.get(`/api/v2/breeding/${litter.id}/roster`)
    ).json();
    const removed = await seller.request.delete(
      `/api/v2/breeding/${litter.id}?roster=${roster.length}&mating=delete`,
    );
    expect(removed.status(), await removed.text()).toBe(204);
  }
}

async function addLitter(seller: Page) {
  const post = async (path: string, data: object) => {
    const answer = await seller.request.post(`/api/v2/breeding${path}`, {
      data,
    });
    expect(answer.ok(), await answer.text()).toBeTruthy();
    return answer.json();
  };
  const mated = new Date(Date.parse(born()) - 31 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const { id } = await post("", { ...LITTER, date: mated });
  await post(`/${id}/birth`, {
    date: born(),
    litter_size: 3,
    litter_size6w: 3,
  });
  return id as number;
}

for (const width of WIDTHS) {
  test(`säljaren annonserar en kull från Kullar och parningar, och en utomstående läser vid ${width} px`, async ({
    browser,
  }) => {
    const seller = await as(browser, "member", width);
    await removeLitters(seller);
    try {
      const litter = await addLitter(seller);
      const list = `/stamboken/min-besattning?tab=breeding&breeding=${litter}`;
      const card = seller.locator(`#breeding-${litter}`);
      await seller.goto(list);
      const advertise = card.getByRole("link", { name: "Annonsera kullen" });
      await expect(advertise).toBeVisible({ timeout: 90_000 });
      await hydrated(card.getByRole("button", { name: "Detaljer" }));

      // a photo of the litter, on its card; the card stays open through the dialog
      const chooser = seller.waitForEvent("filechooser");
      await card.getByRole("button", { name: "Lägg till bilder" }).click();
      const buffer = await sharp({
        create: {
          width: 800,
          height: 600,
          channels: 3,
          background: "#7a9e7e",
        },
      })
        .jpeg()
        .toBuffer();
      await (
        await chooser
      ).setFiles({ name: "kull.jpg", mimeType: "image/jpeg", buffer });
      const dialog = seller.getByRole("dialog");
      await expect(dialog).toContainText("Bilderna hör till kullen");
      await check(seller);
      await shot(seller, "kull-bild-dialog");
      await dialog.getByRole("button", { name: "Ladda upp" }).click();
      await expect(card.getByAltText("Bild 1 av 1 på kullen")).toBeVisible({
        timeout: 60_000,
      });
      await check(seller);
      await shot(seller, "kull-kort");

      await advertise.click();
      await expect(heading(seller, "Skriv annonsen")).toBeVisible({
        timeout: 60_000,
      });
      const preview = seller.getByRole("button", { name: "Förhandsgranska" });
      await hydrated(preview);
      const kits = seller
        .getByRole("group", { name: "Vilka ungar är till salu?" })
        .getByRole("checkbox");
      await expect(kits).toHaveCount(3);
      await kits.first().uncheck();
      await seller.getByLabel("Berätta om ungarna").fill("Nyfikna och tama.");
      await seller.getByRole("combobox", { name: "Ort" }).fill("Visby");
      await seller.getByRole("option", { name: "Visby, Gotland" }).click();
      await seller
        .getByLabel("Pris i kronor per unge (om du vill)")
        .fill("300");
      await check(seller);
      await shot(seller, "kull-formular");
      await preview.click();
      await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible({
        timeout: 60_000,
      });
      await check(seller);
      await shot(seller, "kull-forhandsgranskning");
      // Back leaves the form: what was written is there when the litter is advertised again
      await seller.goBack();
      await card
        .getByRole("link", {
          name: /^(Annonsera kullen|Fortsätt på annonsen)$/,
        })
        .click();
      await expect(seller.getByLabel("Berätta om ungarna")).toHaveValue(
        "Nyfikna och tama.",
        { timeout: 60_000 },
      );
      await hydrated(preview);
      await expect(kits.first()).not.toBeChecked();
      await preview.click();
      await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible({
        timeout: 60_000,
      });
      await seller.getByRole("button", { name: "Publicera" }).click();
      await expect(seller.getByText("Det här är din annons.")).toBeVisible({
        timeout: 60_000,
      });
      const id = Number(new URL(seller.url()).pathname.split("/").at(-1));

      await seller.goto(list);
      await expect(card.getByText(/^Annonserad till /)).toBeVisible({
        timeout: 60_000,
      });
      await check(seller);
      await shot(seller, "kull-kort-annonserad");
      // the saved ad opens with its own ticks
      await seller.goto(list);
      await card.getByRole("link", { name: "Ändra annonsen" }).click();
      await expect(heading(seller, "Ändra annonsen")).toBeVisible({
        timeout: 60_000,
      });
      await hydrated(preview);
      await expect(kits.first()).not.toBeChecked();
      await expect(kits.nth(1)).toBeChecked();
      await kits.first().check();
      await check(seller);
      await preview.click();
      await seller.getByRole("button", { name: "Spara ändringarna" }).click();
      await expect(
        seller.getByText("3 ungar till salu", { exact: true }),
      ).toBeVisible({ timeout: 60_000 });

      // the keeper of the herd reads whose ad it is, and may not change it
      const keeper = await as(browser, "keeper", width);
      await keeper.goto(`${list}&herd=${HERD}`);
      const theirs = keeper.locator(`#breeding-${litter}`);
      await expect(theirs.getByText(/^Annonsen står på /)).toBeVisible({
        timeout: 90_000,
      });
      await expect(
        theirs.getByRole("link", { name: "Ändra annonsen" }),
      ).toHaveCount(0);
      await check(keeper);
      await shot(keeper, "kull-kort-skotare");

      await seller.goto("/stamboken/annonser");
      await expect(
        seller.getByRole("heading", { name: /^Kull efter G1274-2112 / }),
      ).toBeVisible({ timeout: 60_000 });
      await check(seller);
      await shot(seller, "kull-mina-annonser");

      const outsider = await as(browser, null, width);
      await outsider.goto("/annonser");
      const listed = outsider.locator(`a[href="/annonser/${id}"]`);
      await expect(listed).toContainText("3 ungar till salu");
      await expect(listed).toContainText("8 veckor");
      await expect(listed).toContainText("300 kr per unge");
      await check(outsider);
      await shot(outsider, "kull-listan");
      await listed.click();
      await expect(
        outsider.getByRole("list", { name: "Ungar till salu" }),
      ).toBeVisible();
      await expect(
        outsider.getByText(
          "Träffa ungarna, och gärna mamman, innan du betalar.",
        ),
      ).toBeVisible();
      // the parents' numbers are for members only
      await expect(outsider.getByText(HERD)).toHaveCount(0);
      await check(outsider);
      await shot(outsider, "kull-annons");

      // another member has no right to the litter
      const stranger = await as(browser, "newcomer", width);
      await stranger.goto(`/stamboken/annonser/ny?kull=${litter}`);
      await expect(stranger.getByText("Kullen finns inte.")).toBeVisible({
        timeout: 60_000,
      });
    } finally {
      await removeLitters(seller);
    }
  });
}

// #841: the seller chooses which photos the ad shows
test(`säljaren väljer annonsens bilder, och en bortvald går inte att hämta`, async ({
  browser,
}) => {
  const rabbit = RABBIT.edited;
  await reset(browser, rabbit);
  try {
    const seller = await as(browser, "member", PHONE);
    await addPhoto(seller, rabbit.number);
    await addPhoto(seller, rabbit.number);
    const id = await publish(seller, rabbit.number);
    const outsider = await as(browser, null, PHONE);
    const pictures = async () => {
      const ad = await outsider.request.get(`/api/v2/marknad/${id}`);
      return (await ad.json()).rabbits[0].photos.map(
        (p: { id: string }) => p.id,
      ) as string[];
    };
    const [first, second] = await pictures();

    await seller.goto(`/stamboken/annonser/${id}`);
    const box = seller.getByRole("checkbox", { name: "Bild 2" });
    await expect(box).toBeChecked({ timeout: 60_000 });
    await hydrated(box);
    await box.uncheck();
    await check(seller);
    await seller.getByRole("button", { name: "Förhandsgranska" }).click();
    await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible();
    await seller.getByRole("button", { name: "Spara ändringarna" }).click();
    await expect.poll(pictures, { timeout: 60_000 }).toEqual([first]);
    const picture = (photo: string) =>
      outsider.request.get(`/api/v2/marknad/${id}/bild/${photo}`);
    expect((await picture(first)).status()).toBe(200);
    expect((await picture(second)).status()).toBe(404);

    // one added on the rabbit's page does not come by itself
    await addPhoto(seller, rabbit.number);
    await seller.goto(`/stamboken/annonser/${id}`);
    await expect(
      seller.getByRole("checkbox", { name: "Bild 3" }),
    ).not.toBeChecked({ timeout: 60_000 });
    expect(await pictures()).toEqual([first]);
  } finally {
    await reset(browser, rabbit, null);
  }
});

test(`en bild som laddas upp i en annan flik medan annonsen skrivs publiceras inte av sig själv`, async ({
  browser,
}) => {
  const rabbit = RABBIT.edited;
  await reset(browser, rabbit);
  try {
    const seller = await as(browser, "member", PHONE);
    await addPhoto(seller, rabbit.number);
    await seller.goto(`/stamboken/individ/${rabbit.number}`);
    await seller
      .getByRole("link", { name: `Annonsera ${rabbit.name}` })
      .click();
    await expect(seller.getByRole("checkbox", { name: "Bild 1" })).toBeChecked({
      timeout: 60_000,
    });
    const town = seller.getByRole("combobox", { name: "Ort" });
    await hydrated(town);
    await town.fill("Visby");
    await seller.getByRole("option", { name: "Visby, Gotland" }).click();

    // the other tab
    await addPhoto(await seller.context().newPage(), rabbit.number);

    await seller.getByRole("button", { name: "Förhandsgranska" }).click();
    await expect(heading(seller, "Så här ser annonsen ut")).toBeVisible();
    await seller.getByRole("button", { name: "Publicera" }).click();
    await expect(seller.getByText("Det här är din annons.")).toBeVisible({
      timeout: 60_000,
    });
    const id = Number(new URL(seller.url()).pathname.split("/").at(-1));
    const ad = await (
      await as(browser, null)
    ).request.get(`/api/v2/marknad/${id}`);
    expect((await ad.json()).rabbits[0].photos).toHaveLength(1);
  } finally {
    await reset(browser, rabbit, null);
  }
});
