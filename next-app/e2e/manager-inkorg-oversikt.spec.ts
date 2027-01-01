import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #868: the inbox overview has one scroll, the page's. The row on top stays, the open case stands beside the list
// with the whole photo, and "Visa hela ärendet" gives it the width.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

const make = (photo: [number, number] | null, lines: number): number =>
  JSON.parse(
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        container,
        "python3",
        "-",
        JSON.stringify({ user: TEST_USERS.manager.username, photo, lines }),
      ],
      {
        input: readFileSync(
          new URL("fixtures/inkorg_oversikt.py", import.meta.url),
        ),
        encoding: "utf8",
      },
    )
      .trim()
      .split("\n")
      .at(-1)!, // the app logs to stdout too
  ).item;

let tall: number;
let usual: number;
let bare: number;
test.setTimeout(90_000); // the dev server draws a long list slowly
test.beforeAll(() => {
  for (let i = 0; i < 6; i++) make(null, 1); // a list longer than the window
  tall = make([900, 1600], 40);
  usual = make([1200, 1600], 2);
  bare = make(null, 2);
});

async function open(page: Page, path: string) {
  const login = await page.request.post("/api/login", {
    data: TEST_USERS.manager,
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  await page.goto(path);
  await page.waitForLoadState("networkidle"); // a click before hydration does nothing
}

/** Elements under main that scroll up and down on their own. */
const scrollers = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("main *"))
      .filter(
        (el) =>
          el.tagName !== "TEXTAREA" &&
          /auto|scroll/.test(getComputedStyle(el).overflowY) &&
          el.scrollHeight > el.clientHeight + 1,
      )
      .map((el) => el.className),
  );

const top = async (page: Page, id: number) =>
  (await page.locator(`#case-row-${id}`).boundingBox())!.y;

const inbox = `/stamboken/inkorg?order=newest&visa=mina`;

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
]) {
  test.describe(`${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });

    test("only the page scrolls, and the row and the case stay", async ({
      page,
    }) => {
      await open(page, inbox);
      expect(await scrollers(page)).toEqual([]);

      const row = page.locator(`#case-row-${tall}`);
      await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const before = await top(page, tall);
      await row.click();
      const pane = page.locator('article[aria-labelledby="case-subject"]');
      await expect(
        pane.getByRole("heading", { name: new RegExp(`^#${tall} `) }),
      ).toBeVisible({ timeout: 20_000 });
      await expect
        .poll(async () => Math.abs((await top(page, tall)) - before))
        .toBeLessThan(3);
      const photo = pane.locator("canvas");
      await expect
        .poll(async () => (await photo.boundingBox())?.height ?? 0)
        .toBeGreaterThan(200);
      expect(await scrollers(page)).toEqual([]);

      await page.evaluate(() => window.scrollBy(0, 250));
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toBeInViewport({ ratio: 1 });
      const search = page.getByRole("searchbox");
      await expect(search).toBeInViewport({ ratio: 1 });
      const bar = (await title.locator("..").boundingBox())!;
      const box = (await pane.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      // the whole photo, inside the case
      const picture = (await photo.boundingBox())!;
      expect(picture.y).toBeGreaterThanOrEqual(box.y);
      expect(picture.y + picture.height).toBeLessThanOrEqual(
        box.y + box.height,
      );

      const stood = await top(page, tall);
      const scrolled = await page.evaluate(() => window.scrollY);
      await pane.getByRole("button", { name: "Visa hela ärendet" }).click();
      await expect(row).toBeHidden();
      expect(await scrollers(page)).toEqual([]);
      await pane.getByRole("link", { name: "Tillbaka till listan" }).click();
      await expect(row).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`arende=${tall}&`));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBe(scrolled);
      expect(Math.abs((await top(page, tall)) - stood)).toBeLessThan(3);

      // a click on the photo opens the whole case too
      await photo.click();
      await expect(row).toBeHidden();
    });

    test("a shortcut lands under the row, and a draft opens in full", async ({
      page,
    }) => {
      await open(page, `${inbox}&arende=${usual}&grupp=mina`);
      const title = page.getByRole("heading", { level: 1 });
      await page.getByRole("link", { name: /^Nya att ta \(/ }).click();
      const group = page.locator("#grupp-nya h2");
      await expect(group).toBeInViewport({ timeout: 20_000 }); // a long list is slow in the dev server
      await expect
        .poll(async () => {
          const bar = (await title.locator("..").boundingBox())!;
          return (await group.boundingBox())!.y - (bar.y + bar.height);
        })
        .toBeGreaterThanOrEqual(0);

      const pane = page.locator('article[aria-labelledby="case-subject"]');
      const view = page.locator("[data-view]");
      const note = pane.getByRole("textbox", { name: "Anteckning" });
      // the button may lie in the cut part: the keyboard's way to it shows the whole case
      await pane
        .getByRole("button", { name: "Skriv anteckning" })
        .press("Enter");
      await note.fill("Ring upp uppfödaren.");
      await expect(view).toHaveAttribute("data-view", "full");
      // the list is away, and the shortcuts into it
      await expect(
        page.getByRole("link", { name: /^Nya att ta \(/ }),
      ).toBeHidden();
      await page.reload();
      await expect(note).toHaveValue("Ring upp uppfödaren.");
      await expect(view).toHaveAttribute("data-view", "full");
    });

    test("the buttons, the end of the page, and a second row", async ({
      page,
    }) => {
      await open(page, `${inbox}&arende=${tall}&grupp=mina`);
      const pane = page.locator('article[aria-labelledby="case-subject"]');
      const title = page.getByRole("heading", { level: 1 });
      const within = async () => {
        const bar = (await title.locator("..").boundingBox())!;
        const box = (await pane.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      };
      await expect(pane.locator('[data-cut="true"]').first()).toBeVisible({
        timeout: 20_000,
      }); // measured: the page answers
      // 40 lines of mail: the mail is cut, not the buttons under it
      const write = pane.getByRole("button", { name: "Skriv anteckning" });
      const text = (await pane.locator("[data-case-text]").boundingBox())!;
      const button = (await write.boundingBox())!;
      expect(button.y + button.height).toBeLessThanOrEqual(
        text.y + text.height,
      );

      // the way back stays in sight in the whole case
      await pane.getByRole("button", { name: "Visa hela ärendet" }).click();
      await page.mouse.wheel(0, 700);
      const back = pane.getByRole("link", { name: "Tillbaka till listan" });
      await expect(back).toBeInViewport({ ratio: 1 });
      await back.click();
      await expect(page.locator("[data-view]")).toHaveAttribute(
        "data-view",
        "cut",
      );

      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await within();
      const footer = page.locator("footer span").first();
      const words = (await footer.boundingBox())!;
      expect(words.x + words.width).toBeLessThanOrEqual(
        (await pane.boundingBox())!.x,
      );

      // a second row, half under the edge of the window, stays where it was clicked
      const row = page.locator(`#case-row-${usual}`);
      await row.evaluate((el) =>
        window.scrollBy(
          0,
          el.getBoundingClientRect().top - window.innerHeight + 40,
        ),
      );
      const before = await top(page, usual);
      // by hand: click() would scroll the row into view first
      await page.mouse.click((await row.boundingBox())!.x + 200, before + 15);
      await expect(
        pane.getByRole("heading", { name: new RegExp(`^#${usual} `) }),
      ).toBeVisible({ timeout: 20_000 });
      expect(Math.abs((await top(page, usual)) - before)).toBeLessThan(3);
      await within();
    });

    test("the keyboard goes into what is cut, and the reader stays when the window changes", async ({
      page,
    }) => {
      const pane = page.locator('article[aria-labelledby="case-subject"]');
      const write = pane.getByRole("button", { name: "Skriv anteckning" });
      await open(page, `${inbox}&arende=${tall}&grupp=mina`);
      const history = pane.getByRole("link", {
        name: "Visa registrering och historik",
      });
      const view = page.locator("[data-view]");
      await expect(pane.locator('[data-cut="true"]').first()).toBeVisible({
        timeout: 20_000,
      });
      await write.focus();
      for (let i = 0; i < 8; i++) {
        if (await history.evaluate((el) => el === document.activeElement))
          break;
        await page.keyboard.press("Tab");
      }
      await expect(history).toBeFocused();
      await expect(view).toHaveAttribute("data-view", "full");
      await expect(history).toBeInViewport({ ratio: 1 });
      // the window changes: the reader stays
      const y = await page.evaluate(() => window.scrollY);
      await page.setViewportSize({ width, height: height - 40 });
      await page.waitForTimeout(300); // nothing is to happen
      expect(
        Math.abs((await page.evaluate(() => window.scrollY)) - y),
      ).toBeLessThan(60);
    });

    test("a usual photo and no photo", async ({ page }) => {
      for (const id of [usual, bare]) {
        await open(page, `${inbox}&arende=${id}&grupp=mina`);
        const pane = page.locator('article[aria-labelledby="case-subject"]');
        await expect(
          pane.getByRole("heading", { name: new RegExp(`^#${id} `) }),
        ).toBeVisible();
        await expect(page.locator(`#case-row-${id}`)).toBeVisible();
        expect(await scrollers(page)).toEqual([]);
        const box = (await pane.boundingBox())!;
        expect(box.height).toBeLessThanOrEqual(height - 100);
        if (id === usual) {
          const picture = (await pane.locator("canvas").boundingBox())!;
          expect(picture.y + picture.height).toBeLessThanOrEqual(
            box.y + box.height,
          );
        }
      }
    });
  });
}

test.describe("375 × 812", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("only the page scrolls, and not sideways", async ({ page }) => {
    for (const path of [inbox, `${inbox}&arende=${tall}&grupp=mina`]) {
      await open(page, path);
      expect(await scrollers(page)).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
  });
});
