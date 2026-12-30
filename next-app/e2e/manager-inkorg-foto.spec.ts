import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";

// #787: the whole photo shows without scrollbars, stays beside the form while the page scrolls, and is enlarged where
// it is clicked. jsdom lays nothing out, so sizes and stickiness are checked here.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

function fixture(argument: { user: string } | { item: number }) {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify(argument)],
    {
      input: readFileSync(new URL("fixtures/tolkat_intyg.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

async function signedIn(
  browser: Browser,
  baseURL: string,
  role: TestRole,
  width: number,
  height: number,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height },
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", {
    data: TEST_USERS[role],
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  return context.newPage();
}

const photo = (page: Page) => page.getByRole("region", { name: /^Fotot\./ });
const drawn = (page: Page) => page.getByRole("img", { name: "Originalet" });

/** How far the photo reaches outside its box, in px. */
async function outside(page: Page) {
  const box = (await photo(page).boundingBox())!;
  const image = (await drawn(page).boundingBox())!;
  return Math.max(
    box.x - image.x,
    box.y - image.y,
    image.x + image.width - box.x - box.width,
    image.y + image.height - box.y - box.height,
  );
}

for (const [width, height] of [
  [375, 812],
  [1280, 900],
  [1280, 700],
  [1366, 650],
  [1920, 1080],
]) {
  test(`the photo in the working view, at ${width} × ${height} px`, async ({
    browser,
    baseURL,
  }) => {
    const { item } = fixture({ user: TEST_USERS.helper.username });
    try {
      const helper = await signedIn(browser, baseURL!, "helper", width, height);
      const errors: string[] = [];
      helper.on("pageerror", (e) => errors.push(e.message));
      await helper.goto(`/stamboken/inkorg/${item}`);
      await helper.waitForLoadState("networkidle");
      await expect(drawn(helper)).toBeVisible();

      // all of it at 100 %, standing and lying
      expect(await outside(helper)).toBeLessThanOrEqual(1);
      await helper.getByRole("button", { name: "Vrid höger" }).click();
      await expect
        .poll(async () => {
          const box = (await drawn(helper).boundingBox())!;
          return box.width > box.height;
        })
        .toBe(true);
      expect(await outside(helper)).toBeLessThanOrEqual(1);
      await helper.getByRole("button", { name: "Vrid vänster" }).click();

      // a click enlarges it about that point; no scrollbar, no wider page
      await photo(helper).scrollIntoViewIfNeeded();
      const image = (await drawn(helper).boundingBox())!;
      const at = {
        x: image.x + image.width / 2,
        y: image.y + image.height / 3,
      };
      await helper.mouse.click(at.x, at.y);
      await expect(helper.getByText("250 %", { exact: true })).toBeVisible();
      const large = (await drawn(helper).boundingBox())!;
      expect(large.width).toBeCloseTo(image.width * 2.5, -1);
      expect(Math.abs(large.x + large.width / 2 - at.x)).toBeLessThan(3);
      expect(Math.abs(large.y + large.height / 3 - at.y)).toBeLessThan(3);
      const bars = await photo(helper).evaluate((el: HTMLElement) => [
        el.offsetWidth - el.clientWidth,
        el.offsetHeight - el.clientHeight,
      ]);
      expect(Math.max(...bars)).toBeLessThanOrEqual(2); // the borders
      expect(
        await helper.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      // a drag moves it
      await helper.mouse.move(at.x, at.y);
      await helper.mouse.down();
      await helper.mouse.move(at.x - 40, at.y - 30, { steps: 4 });
      await helper.mouse.up();
      const moved = (await drawn(helper).boundingBox())!;
      expect(Math.abs(moved.x - large.x + 40)).toBeLessThan(2);
      expect(Math.abs(moved.y - large.y + 30)).toBeLessThan(2);
      await expect(helper.getByText("250 %", { exact: true })).toBeVisible();
      await helper.getByRole("button", { name: "Visa hela fotot" }).click();
      expect(await outside(helper)).toBeLessThanOrEqual(1);

      if (width >= 1200) {
        // far down the form the whole photo and its tools are still there, below the top bar
        const far = helper.getByLabel("Far", { exact: true });
        await far.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const low = height < 800; // the tools go under the top bar
        for (const seen of [
          photo(helper),
          ...(low
            ? []
            : [
                helper.getByRole("button", { name: "Vrid vänster" }),
                helper.getByRole("slider", { name: "Räta upp" }),
              ]),
          helper.getByRole("combobox", { name: /^Typ/ }),
          helper.getByRole("combobox", { name: /^Format/ }),
          helper.getByRole("button", { name: "Avfärda" }),
        ])
          await expect(seen).toBeInViewport({ ratio: 1 });
        if (!low) {
          // under the row that says there is a new version, too
          const top = async () =>
            (await helper.getByLabel("Fotot", { exact: true }).boundingBox())!
              .y;
          const before = await top();
          await helper.evaluate(() =>
            document.documentElement.style.setProperty(
              "--new-version-height",
              "62px",
            ),
          );
          expect(await top()).toBeCloseTo(before + 62, 0);
          await helper.evaluate(() =>
            document.documentElement.style.removeProperty(
              "--new-version-height",
            ),
          );
        }
        // an angle not saved yet puts a note under the photo: still no button outside the window
        await helper.getByRole("slider", { name: "Räta upp" }).fill("3");
        await far.evaluate((el) => el.scrollIntoView({ block: "center" }));
        for (const name of ["Spara vinkeln", "Avfärda"])
          await expect(helper.getByRole("button", { name })).toBeInViewport({
            ratio: 1,
          });
        await expect(photo(helper)).toBeInViewport({ ratio: 1 });
        // and the photo at the last button of the form
        const last = helper.getByLabel("Registrering").getByRole("button");
        await last.last().scrollIntoViewIfNeeded();
        await expect(photo(helper)).toBeInViewport({ ratio: 1 });
      }
      expect(errors).toEqual([]);
    } finally {
      fixture({ item });
    }
  });
}

test("the frame to send with a message stays put when the enlarged photo is dragged inside it", async ({
  browser,
  baseURL,
}) => {
  const { item } = fixture({ user: TEST_USERS.helper.username });
  try {
    const helper = await signedIn(browser, baseURL!, "helper", 1280, 900);
    await helper.goto(`/stamboken/inkorg/${item}`);
    await helper.waitForLoadState("networkidle");
    await expect(drawn(helper)).toBeVisible();
    await helper
      .getByRole("button", { name: "Fråga någon", exact: true })
      .click();
    await helper.getByText("Skicka med en del av fotot").click();
    const frame = helper.getByRole("button", {
      name: /^Ramen runt utsnittet\./,
    });
    const place = () => frame.getAttribute("style");
    const drag = async () => {
      const box = (await photo(helper).boundingBox())!;
      const x = box.x + box.width / 2; // inside the frame, away from its edges, at 100 and at 300 %
      const y = box.y + box.height * 0.3;
      await helper.mouse.move(x, y);
      await helper.mouse.down();
      await helper.mouse.move(x - 30, y - 20, { steps: 4 });
      await helper.mouse.up();
    };
    await frame.scrollIntoViewIfNeeded();
    const first = await place();
    await drag(); // the whole photo: the frame follows
    expect(await place()).not.toBe(first);

    for (let i = 0; i < 3; i++)
      await helper.getByRole("button", { name: "Zooma in" }).click();
    const [set, before] = [await place(), (await drawn(helper).boundingBox())!];
    await drag();
    expect(await place()).toBe(set);
    const after = (await drawn(helper).boundingBox())!;
    expect(Math.abs(after.x - before.x + 30)).toBeLessThan(2);
  } finally {
    fixture({ item });
  }
});
