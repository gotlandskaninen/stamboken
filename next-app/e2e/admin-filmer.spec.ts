import * as fs from "fs";
import * as path from "path";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// The films in the manual (#753): an editor's uploads in the CMS (as test-admin, the CMS admin), what a member
// and a logged-out reader then see. One file, serial: the films are the same for the whole site.
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(180_000);

const BASE = "http://localhost:3000";
const MANUAL = "/stamboken-online/manual/hela-manualen";
const NAME = "sa-gor-du-arsrapporten";
const LINK = "Se filmen: så gör du årsrapporten";
const ALT = "e2e-film";
const FIXTURE = path.join(
  process.cwd(),
  "e2e",
  ".auth",
  "arsrapport-lankar.json",
);

// The player gets its file once the page has hydrated, which a busy dev server can take its time over.
const HYDRATED = { timeout: 45_000 };

// Enough of each file for the CMS to know its type; nothing here is played.
const mp4 = (name: string) => ({
  name: `${name}.mp4`,
  mimeType: "video/mp4",
  buffer: Buffer.from(
    "\0\0\0\x18ftypisom\0\0\x02\0isomiso2\0\0\0\x08mdat",
    "latin1",
  ),
});
const png = (name: string) => ({
  name: `${name}.png`,
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
});

type Media = { id: number; url: string };

async function save(
  request: APIRequestContext,
  id: number | null,
  data: Record<string, unknown>,
  file?: ReturnType<typeof mp4>,
) {
  const multipart = {
    _payload: JSON.stringify(data),
    ...(file ? { file } : {}),
  };
  // The dev server drops a connection now and then. maxRetries repeats on ECONNRESET only; a PATCH may run twice.
  return id
    ? request.patch(`${BASE}/cms-api/media/${id}`, { multipart, maxRetries: 2 })
    : request.post(`${BASE}/cms-api/media`, { multipart });
}

async function upload(
  request: APIRequestContext,
  data: Record<string, unknown>,
  file: ReturnType<typeof mp4>,
): Promise<Media> {
  const res = await save(request, null, { alt: ALT, ...data }, file);
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).doc;
}

const removeFilms = async (request: APIRequestContext) => {
  const res = await request.delete(
    `${BASE}/cms-api/media?where[alt][equals]=${ALT}`,
  );
  expect(res.ok(), await res.text()).toBe(true);
};

const fetched = async (request: APIRequestContext, url: string) =>
  (await request.get(new URL(url, BASE).href)).status();

async function anonymous(browser: Browser, width: number) {
  const context = await browser.newContext({
    baseURL: BASE,
    storageState: { cookies: [], origins: [] },
    viewport: { width, height: 900 },
  });
  return { context, page: await context.newPage() };
}

async function member(browser: Browser) {
  const session = await anonymous(browser, 375);
  await loginInline(session.page, session.context, TEST_USERS.member);
  await session.page.goto("/stamboken/arsrapport");
  await expect(session.page.getByRole("heading", { level: 1 })).toBeVisible();
  return session;
}

async function personalLink(page: Page) {
  const links: Record<string, string> = JSON.parse(
    fs.readFileSync(FIXTURE, "utf8"),
  );
  await page.goto(`/rapport#${links.M9202.split("#")[1]}`);
  await expect(page.getByText("Besättning M9202")).toBeVisible({
    timeout: 90_000,
  });
}

/** The manual's player for the report film at a width: its file, and the stills the page asked for. */
async function manual(browser: Browser, width: number) {
  const { context, page } = await anonymous(browser, width);
  const stills: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/cms-api/media/file/e2e-still")) stills.push(r.url());
  });
  await page.goto(MANUAL);
  return { context, page, stills, video: page.locator(`#film-${NAME} video`) };
}

async function checkReportPages(browser: Browser, links: 0 | 1) {
  const m = await member(browser);
  await expect(m.page.getByRole("link", { name: LINK })).toHaveCount(links);
  await m.context.close();
  if (!fs.existsSync(FIXTURE) && !process.env.CI) return;
  const l = await anonymous(browser, 375);
  await personalLink(l.page);
  await expect(l.page.getByRole("link", { name: LINK })).toHaveCount(links);
  await l.context.close();
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({
    storageState: "e2e/.auth/admin.json",
  });
  await removeFilms(context.request);
  await context.close();
});
test.afterAll(async ({ browser }) => {
  const context = await browser.newContext({
    storageState: "e2e/.auth/admin.json",
  });
  await removeFilms(context.request);
  await context.close();
});

test("without a film: no link and no player, but the anchor", async ({
  browser,
}) => {
  await checkReportPages(browser, 0);
  const m = await manual(browser, 375);
  await expect(m.page.locator(`#film-${NAME}`)).toBeAttached();
  await expect(m.page.locator("video")).toHaveCount(0);
  await m.context.close();
});

test("with one format, then both, and a changed file", async ({
  browser,
  request,
}) => {
  const still = await upload(request, {}, png("e2e-still-staende"));
  const standing = await upload(
    request,
    { film: NAME, filmFormat: "staende", filmStill: still.id },
    mp4("e2e-staende"),
  );

  await test.step("one format is shown at every width", async () => {
    await checkReportPages(browser, 1);
    for (const width of [375, 1280]) {
      const m = await manual(browser, width);
      await expect(m.video).toHaveAttribute("src", standing.url, HYDRATED);
      await expect(m.video).toHaveAttribute("poster", still.url);
      await expect(m.page.locator(`#film-${NAME}`)).toHaveCSS(
        "scroll-margin-top",
        "96px",
      );
      await m.context.close();
    }
  });

  const wide = await upload(request, {}, png("e2e-still-liggande"));
  const lying = await upload(
    request,
    { film: NAME, filmFormat: "liggande", filmStill: wide.id },
    mp4("e2e-liggande"),
  );

  await test.step("a computer gets the lying one and only its still", async () => {
    const m = await manual(browser, 1280);
    await expect(m.video).toHaveAttribute("src", lying.url, HYDRATED);
    await m.page.waitForLoadState("networkidle");
    expect(m.stills.map((u) => new URL(u).pathname)).toEqual([wide.url]);
    // Turning or resizing never swaps the file under the viewer.
    await m.page.setViewportSize({ width: 375, height: 812 });
    await expect(m.video).toHaveAttribute("src", lying.url, HYDRATED);
    await m.context.close();
  });

  await test.step("a film's file is never replaced", async () => {
    for (const [data, file] of [
      [{}, mp4("e2e-ny")],
      [{}, png("e2e-bild-i-stallet")],
      [{ film: "", alt: "" }, mp4("e2e-utan-namn")],
    ] as const) {
      const res = await save(request, standing.id, data, file);
      expect(res.status(), `${file.name}: ${await res.text()}`).toBe(400);
      expect(await fetched(request, standing.url), file.name).toBe(200);
    }
    // Also after the name is taken off it, and an image's post takes no video.
    expect((await save(request, standing.id, { film: "" })).status()).toBe(200);
    for (const [id, url, file] of [
      [standing.id, standing.url, png("e2e-utan-filmnamn")],
      [still.id, still.url, mp4("e2e-video-i-bild")],
    ] as const) {
      const res = await save(request, id, {}, file);
      expect(res.status(), `${file.name}: ${await res.text()}`).toBe(400);
      expect(await fetched(request, url), file.name).toBe(200);
    }
    expect((await save(request, standing.id, { film: NAME })).status()).toBe(
      200,
    );
    const bulk = await request.patch(
      `${BASE}/cms-api/media?where[id][equals]=${standing.id}`,
      { multipart: { _payload: "{}", file: png("e2e-mass") } },
    );
    expect(bulk.status(), await bulk.text()).toBe(400);
    expect(await fetched(request, standing.url)).toBe(200);
  });

  await test.step("a new post is shown at once, and a removed film is gone", async () => {
    const changed = await upload(
      request,
      { film: NAME, filmFormat: "staende", filmStill: still.id },
      mp4("e2e-ny"),
    );
    const m = await manual(browser, 375);
    await expect(m.video).toHaveAttribute("src", changed.url, HYDRATED);
    expect(await fetched(request, standing.url)).toBe(200);
    await removeFilms(request);
    await m.page.reload();
    await expect(m.page.locator("video")).toHaveCount(0);
    await m.context.close();
  });
});
