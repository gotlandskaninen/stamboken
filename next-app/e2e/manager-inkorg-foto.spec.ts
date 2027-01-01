import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  test,
  expect,
  type Browser,
  type Locator,
  type Page,
} from "../e2e-shared/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";

// #787: the whole photo shows without scrollbars, stays beside the form while the page scrolls, and is enlarged where
// it is clicked. jsdom lays nothing out, so sizes and stickiness are checked here.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

type Box = { x: number; y: number; w: number; h: number };
function fixture(
  argument:
    | {
        user: string;
        seller?: boolean;
        rects?: Box[];
        frame?: Box;
        tilt?: number;
        size?: number[];
        red?: number[];
        angle?: number;
        boxes?: Record<string, number[]>;
      }
    | { item: number }
    | { copy: number },
) {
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
  hasTouch = false,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height },
    hasTouch,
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

/** The photo's top edge is not under the top bar, nor under a row of `row` px below it. */
async function belowTopBar(page: Page, row = 0) {
  const bar = (await page.getByRole("banner").first().boundingBox())!;
  const top = (await photo(page).boundingBox())!.y;
  expect(top).toBeGreaterThanOrEqual(bar.y + bar.height + row);
}

const newVersionRow = (page: Page, height: string | null) =>
  page.evaluate(
    (h) =>
      document.documentElement.style.setProperty("--new-version-height", h),
    height,
  );

for (const [width, height] of [
  [375, 812],
  [1280, 900],
  [1280, 560],
  [1280, 700],
  [1366, 650],
  [1920, 560],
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
      await expect(helper.getByText("200 %", { exact: true })).toBeVisible();
      const large = (await drawn(helper).boundingBox())!;
      expect(large.width).toBeCloseTo(image.width * 2, -1);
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

      // a drag moves it, as far as there is more of it that way (in a low window it is not as wide as its box)
      const box = (await photo(helper).boundingBox())!;
      const room = (over: number, by: number) =>
        Math.max(0, Math.min(by, over));
      const right = room(large.x + large.width - box.x - box.width, 40);
      const down = room(large.y + large.height - box.y - box.height, 30);
      expect(down).toBe(30);
      await helper.mouse.move(at.x, at.y);
      await helper.mouse.down();
      await helper.mouse.move(at.x - 40, at.y - 30, { steps: 4 });
      await helper.mouse.up();
      const moved = (await drawn(helper).boundingBox())!;
      expect(Math.abs(moved.x - large.x + right)).toBeLessThan(2);
      expect(Math.abs(moved.y - large.y + 30)).toBeLessThan(2);
      await expect(helper.getByText("200 %", { exact: true })).toBeVisible();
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
        await belowTopBar(helper);
        if (low) {
          // and under the row that says there is a new version
          await newVersionRow(helper, "62px");
          await belowTopBar(helper, 62);
          await newVersionRow(helper, null);
        } else {
          // under the row that says there is a new version, too
          const top = async () =>
            (await helper.getByLabel("Fotot", { exact: true }).boundingBox())!
              .y;
          const before = await top();
          await newVersionRow(helper, "62px");
          expect(await top()).toBeCloseTo(before + 62, 0);
          await newVersionRow(helper, null);
        }
        // an angle not saved yet puts a note under the photo: still no button outside the window
        await helper.getByRole("slider", { name: "Räta upp" }).fill("3");
        await far.evaluate((el) => el.scrollIntoView({ block: "center" }));
        for (const name of ["Spara vinkeln", "Avfärda"])
          await expect(helper.getByRole("button", { name })).toBeInViewport({
            ratio: 1,
          });
        await expect(photo(helper)).toBeInViewport({ ratio: 1 });
        await belowTopBar(helper);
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

/** How far the frame round `field` is from the block of its colour on the photo, in px; null without a frame. */
const offBy = (page: Page, field: "father" | "name") =>
  page.evaluate((field) => {
    const frame = document.querySelector(`svg[data-field="${field}"] polygon`);
    const canvas = document.querySelector<HTMLCanvasElement>(
      'canvas[aria-label="Originalet"]',
    );
    if (!frame || !canvas) return null;
    const { data, width, height } = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height);
    const own = field === "father" ? 0 : 2; // red or blue
    const at = { l: width, t: height, r: 0, b: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + own] < 150 || data[i + 2 - own] > 90 || data[i + 1] > 90)
        continue;
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      at.l = Math.min(at.l, x);
      at.r = Math.max(at.r, x + 1);
      at.t = Math.min(at.t, y);
      at.b = Math.max(at.b, y + 1);
    }
    const photo = canvas.getBoundingClientRect();
    const scale = photo.width / width;
    const box = frame.getBoundingClientRect();
    return Math.max(
      Math.abs(box.left - photo.left - at.l * scale),
      Math.abs(box.right - photo.left - at.r * scale),
      Math.abs(box.top - photo.top - at.t * scale),
      Math.abs(box.bottom - photo.top - at.b * scale),
    );
  }, field);

for (const width of [375, 1280]) {
  test(`#834: a frame on the photo round the field of the row, at ${width} px`, async ({
    browser,
    baseURL,
  }, info) => {
    const { item } = fixture({
      user: TEST_USERS.helper.username,
      boxes: { father: [150, 700, 500, 800], name: [700, 300, 1100, 380] },
    });
    try {
      const helper = await signedIn(browser, baseURL!, "helper", width, 900);
      await helper.goto(`/stamboken/inkorg/${item}`);
      await helper.waitForLoadState("networkidle");
      await expect(drawn(helper)).toBeVisible();
      const marks = helper.locator("svg[data-field]");

      // the open row's, without a click
      await expect(
        helper.getByRole("region", { name: "Att avgöra: Far", exact: true }),
      ).toBeVisible();
      await expect.poll(() => offBy(helper, "father")).toBeLessThan(3);
      await info.attach(`ram-${width}`, {
        body: await helper.screenshot(),
        contentType: "image/png",
      });

      // the row in the rest of the form, also once the photo is clicked and enlarged
      await helper.getByLabel("Namn", { exact: true }).focus();
      await expect.poll(() => offBy(helper, "name")).toBeLessThan(3);
      await expect(marks).toHaveCount(1);
      await photo(helper).scrollIntoViewIfNeeded();
      const image = (await drawn(helper).boundingBox())!;
      await helper.mouse.click(
        image.x + image.width * 0.1,
        image.y + image.height * 0.9,
      );
      await expect(helper.getByText("200 %", { exact: true })).toBeVisible();
      await expect.poll(() => offBy(helper, "name")).toBeLessThan(3);

      // the enlarged photo moves to the next row's field
      const inside = async (field: string) => {
        const box = (await photo(helper).boundingBox())!;
        const mark = (await helper
          .locator(`svg[data-field="${field}"] polygon`)
          .first()
          .boundingBox())!;
        return mark.y >= box.y && mark.y + mark.height <= box.y + box.height;
      };
      expect(await inside("name")).toBe(false);
      await helper
        .getByRole("region", { name: "Att avgöra: Far", exact: true })
        .focus();
      await expect.poll(() => inside("father")).toBe(true);
      await helper.getByRole("button", { name: "Visa hela fotot" }).click();

      // not while the turn is on its way, then where the field is on the turned photo
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await helper.route("**/stamboken/inkorg/**", async (route) => {
        if (route.request().method() === "POST") await held;
        await route.continue();
      });
      await helper.getByRole("button", { name: "Vrid höger" }).click();
      await expect(marks).toHaveCount(0);
      answer();
      await expect.poll(() => offBy(helper, "father")).toBeLessThan(3);

      // nor at an angle that is not saved
      await helper.getByRole("slider", { name: "Räta upp" }).fill("4");
      await expect(marks).toHaveCount(0);
      await helper.getByRole("button", { name: "Spara vinkeln" }).click();
      await expect.poll(() => offBy(helper, "father")).toBeLessThan(3);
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
    await helper.getByRole("button", { name: "Visa meddelandena" }).click();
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

// Real touches, through the browser: jsdom and the mouse know nothing of touch-action or of a second finger.
test("touch: a swipe the photo has no room for scrolls the page, and a second finger never changes the frame", async ({
  browser,
  baseURL,
}) => {
  test.slow(); // many gestures
  const { item } = fixture({ user: TEST_USERS.helper.username });
  try {
    const helper = await signedIn(browser, baseURL!, "helper", 375, 812, true);
    await helper.goto(`/stamboken/inkorg/${item}`);
    await helper.waitForLoadState("networkidle");
    await expect(drawn(helper)).toBeVisible();
    const cdp = await helper.context().newCDPSession(helper);
    const touch = (type: string, ...points: { x: number; y: number }[]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points.map((p, id) => ({ ...p, id })),
      });
    const middle = async () => {
      const box = (await photo(helper).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const swipe = async (dx: number, dy: number) => {
      const { x, y } = await middle();
      await touch("touchStart", { x, y });
      for (let i = 1; i <= 8; i++)
        await touch("touchMove", { x: x + (dx * i) / 8, y: y + (dy * i) / 8 });
      await touch("touchEnd");
    };
    const centre = () =>
      photo(helper).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const page = () => helper.evaluate(() => window.scrollY);
    const inside = () =>
      photo(helper).evaluate((el) => [el.scrollLeft, el.scrollTop]);

    // lying at 200 % it is wider than its box, not taller
    await helper.getByRole("button", { name: "Vrid höger" }).click();
    await expect
      .poll(async () => {
        const box = (await drawn(helper).boundingBox())!;
        return box.width > box.height;
      })
      .toBe(true);
    await centre();
    const spot = await middle();
    await helper.touchscreen.tap(spot.x, spot.y);
    await expect(helper.getByText("200 %", { exact: true })).toBeVisible();
    await centre();
    const [start, [left]] = [await page(), await inside()];
    await swipe(0, -120);
    await expect.poll(page).toBeGreaterThan(start + 60);
    await centre();
    await swipe(-80, 0);
    await expect
      .poll(async () => (await inside())[0])
      .toBeGreaterThan(left + 50);

    // larger both ways: the swipe moves the photo, and the page stays
    for (let i = 0; i < 2; i++)
      await helper.getByRole("button", { name: "Zooma in" }).click();
    await centre();
    const [still, [, top]] = [await page(), await inside()];
    await swipe(0, -60);
    await expect
      .poll(async () => (await inside())[1])
      .toBeGreaterThan(top + 30);
    expect(await page()).toBe(still);
    await helper.getByRole("button", { name: "Visa hela fotot" }).click();

    // one finger on the photo and another on the frame or its handle: the frame stays
    await helper.getByRole("button", { name: "Visa meddelandena" }).click();
    await helper
      .getByRole("button", { name: "Fråga någon", exact: true })
      .click();
    await helper.getByText("Skicka med en del av fotot").click();
    const frame = helper.getByRole("button", {
      name: /^Ramen runt utsnittet\./,
    });
    await centre();
    const set = await frame.getAttribute("style");
    const box = (await frame.boundingBox())!;
    const image = (await drawn(helper).boundingBox())!;
    const finger = {
      x: image.x + image.width / 2,
      y: image.y + image.height - 8, // below the frame
    };
    expect(finger.y).toBeGreaterThan(box.y + box.height + 25);
    for (const on of [
      { x: box.x + box.width, y: box.y + box.height }, // the handle
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    ]) {
      await touch("touchStart", finger);
      await touch("touchStart", finger, on);
      for (let i = 1; i <= 4; i++)
        await touch(
          "touchMove",
          { x: finger.x - 5 * i, y: finger.y },
          { x: on.x - 12 * i, y: on.y - 12 * i },
        );
      await touch("touchEnd");
      expect(await frame.getAttribute("style")).toBe(set);
    }
    // alone, the finger on the handle still resizes it
    const handle = { x: box.x + box.width, y: box.y + box.height };
    await touch("touchStart", handle);
    await touch("touchMove", { x: handle.x - 40, y: handle.y - 40 });
    await touch("touchEnd");
    expect(await frame.getAttribute("style")).not.toBe(set);
  } finally {
    fixture({ item });
  }
});

// #854: the copy itself, not the boxes' numbers: the fixture's photo has a red block where the seller and buyer stand.
for (const [what, rects] of [
  ["the frame", undefined],
  [
    "a black box, when the masking is redone",
    [{ x: 0.12, y: 0.68, w: 0.76, h: 0.17 }],
  ],
] as const)
  test(`straightened in the masking step, the copy hides the seller and the buyer: ${what}`, async ({
    browser,
    baseURL,
  }) => {
    const { item } = fixture({
      user: TEST_USERS.manager.username,
      seller: true,
      rects: rects && [...rects],
    });
    try {
      const manager = await signedIn(browser, baseURL!, "manager", 1280, 900);
      await manager.goto(`/stamboken/inkorg/${item}`);
      await manager.waitForLoadState("networkidle");
      await expect(drawn(manager)).toBeVisible();
      if (rects) {
        expect(fixture({ copy: item })).toMatchObject({ red: 0, angle: 0 });
        await manager
          .getByRole("button", { name: "Gör om maskningen" })
          .click();
      }
      const slider = manager.getByRole("slider", { name: "Räta upp" });
      // past it and back, as a drag does: the boxes are counted from where they were drawn
      for (const angle of ["12", "-8", "5"]) await slider.fill(angle);
      await expect(manager.getByText(/följde med\. Kontrollera/)).toBeVisible();
      if (rects) expect(fixture({ copy: item }).angle).toBe(0); // nothing saved yet
      await manager
        .getByRole("button", { name: "Bekräfta maskningen och nästa" })
        .click();
      await expect(
        manager.getByRole("button", { name: "Gör om maskningen" }),
      ).toBeVisible();
      const copy = fixture({ copy: item });
      expect(copy).toMatchObject({ red: 0, angle: 5 });
      expect(copy.size[0]).toBeGreaterThan(1200); // the photo's width, turned
    } finally {
      fixture({ item });
    }
  });

/** The masking of `made`, redone: `during` moves the angle and the boxes, and what is confirmed hides all the red. */
async function redone(
  browser: Browser,
  baseURL: string,
  made: Omit<Extract<Parameters<typeof fixture>[0], { user: string }>, "user">,
  during: (page: Page, confirm: Locator) => Promise<void>,
) {
  const user = TEST_USERS.manager.username;
  const { item } = fixture({ user, seller: true, ...made });
  try {
    const page = await signedIn(browser, baseURL, "manager", 1280, 900);
    await page.goto(`/stamboken/inkorg/${item}`);
    await page.waitForLoadState("networkidle");
    await expect(drawn(page)).toBeVisible();
    await page.getByRole("button", { name: "Gör om maskningen" }).click();
    const confirm = page.getByRole("button", { name: /^Bekräfta maskningen/ });
    await during(page, confirm);
    await confirm.click();
    await expect(
      page.getByRole("button", { name: "Gör om maskningen" }),
    ).toBeVisible();
    return fixture({ copy: item });
  } finally {
    fixture({ item });
  }
}
const straighten = (page: Page, angle: string) =>
  page.getByRole("slider", { name: "Räta upp" }).fill(angle);

test("a frame hidden by the format goes with the angle, in the copy too (#854)", async ({
  browser,
  baseURL,
}) => {
  const frame = { x: 0, y: 0, w: 1, h: 0.6667 };
  const copy = await redone(browser, baseURL!, { frame }, async (page) => {
    const format = page.getByRole("combobox", { name: "Format" }).last();
    await format.selectOption("intyg_b");
    await straighten(page, "10");
    await format.selectOption("handskrivet");
    await expect(page.getByText(/^Ramen följde med/)).toBeVisible();
  });
  expect(copy).toMatchObject({ red: 0, angle: 10 });
});

test("where the frame has no place nothing is confirmed, and it is back at an angle where it has (#854)", async ({
  browser,
  baseURL,
}) => {
  const frame = { x: 0.1, y: 0.35, w: 0.8, h: 0.25 };
  const copy = await redone(
    browser,
    baseURL!,
    { frame },
    async (page, confirm) => {
      for (const angle of ["14", "15"]) {
        await straighten(page, angle);
        await expect(page.getByText(/^Ramen får inte plats/)).toBeVisible();
        await expect(confirm).toBeDisabled();
      }
      await straighten(page, "10");
    },
  );
  expect(copy).toMatchObject({ red: 0, angle: 10 });
});

// A quarter turn of a straightened photo is another size than the first one with its sides swapped (1337 × 1700 px
// here, then 1699 × 1336). The red lies along the side of what hides it, just inside.
for (const [what, made] of [
  ["a box", { rects: [{ x: 0, y: 0.2651, w: 1, h: 0.3 }] }],
  ["the frame", { frame: { x: 0, y: 0, w: 1, h: 0.2651 } }],
] as const)
  test(`turned a quarter while straightened, the copy hides what ${what} hid (#854)`, async ({
    browser,
    baseURL,
  }) => {
    const red = [300, 400, 900, 500];
    const photo = { size: [1201, 1600], red, tilt: -5, angle: 5 };
    const { rects, frame } = { rects: undefined, frame: undefined, ...made };
    const copy = await redone(
      browser,
      baseURL!,
      { ...photo, rects: rects && [...rects], frame },
      (page) => page.getByRole("button", { name: "Vrid höger" }).click(),
    );
    expect(copy).toMatchObject({ red: 0, angle: 5 });
    expect(copy.size[0]).toBeGreaterThan(400); // a quarter of its width
  });

test("a dragged box covers all it shows on a large photo, where a rounding is a pixel (#854)", async ({
  browser,
  baseURL,
}) => {
  test.slow(); // 32 megapixels
  const { item } = fixture({
    user: TEST_USERS.manager.username,
    seller: true,
    size: [12000, 2700],
    red: [0, 2600, 9, 2690], // below the frame
    angle: 1.1,
  });
  try {
    const page = await signedIn(browser, baseURL!, "manager", 1280, 900);
    await page.goto(`/stamboken/inkorg/${item}`);
    await page.waitForLoadState("networkidle");
    await expect(drawn(page)).toBeVisible();
    await page.getByRole("button", { name: "Lägg till ruta" }).click();
    const box = page.getByRole("button", { name: /^Svart ruta 1 av 1/ });
    await photo(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
    const { width } = (await drawn(page).boundingBox())!;
    // The drags whose right side loses most when its left side and its width are rounded each for itself
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    let [dx, dw, most] = [0, 0, 0];
    for (let x = -100; x < 0; x++)
      for (let w = -60; w < 0; w++) {
        const [left, wide] = [0.35 + x / width, 0.3 + w / width];
        const lost = left + wide - round(left) - round(wide);
        if (lost > most) [dx, dw, most] = [x, w, lost];
      }
    const drag = async (at: [number, number], by: number) => {
      const r = (await box.boundingBox())!;
      const [x, y] = [r.x + r.width * at[0], r.y + r.height * at[1]];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + by, y, { steps: 3 });
      await page.mouse.up();
    };
    await drag([0.1, 0.5], dx);
    await drag([1, 1], dw);
    const shown = await box.evaluate((el) =>
      (["left", "top", "width", "height"] as const).map(
        (side) => parseFloat(el.style[side]) / 100,
      ),
    );
    expect(shown[0] + shown[2]).toBeCloseTo(0.65 + (dx + dw) / width, 5);
    await page.getByRole("button", { name: /^Bekräfta maskningen/ }).click();
    await expect(
      page.getByRole("button", { name: "Gör om maskningen" }),
    ).toBeVisible({ timeout: 30_000 });
    const { black, size } = fixture({ copy: item });
    // The frame keeps the photo's whole width, so a column of the copy is one of the photo's.
    expect(black[0]).toBeLessThanOrEqual(Math.floor(shown[0] * size[0]));
    expect(black[2]).toBeGreaterThanOrEqual(
      Math.ceil((shown[0] + shown[2]) * size[0]),
    );
  } finally {
    fixture({ item });
  }
});

test("a tab that is behind replaces no newer masking (#854)", async ({
  browser,
  baseURL,
}) => {
  const rects = [{ x: 0.1, y: 0.02, w: 0.1, h: 0.03 }]; // hides nothing of the red
  const { item } = fixture({
    user: TEST_USERS.manager.username,
    seller: true,
    rects,
  });
  try {
    const page = await signedIn(browser, baseURL!, "manager", 1280, 900);
    const other = await page.context().newPage();
    for (const tab of [page, other]) {
      await tab.goto(`/stamboken/inkorg/${item}`);
      await tab.waitForLoadState("networkidle");
      await expect(drawn(tab)).toBeVisible();
      await tab.getByRole("button", { name: "Gör om maskningen" }).click();
    }
    // the frame hides the red
    await other.getByRole("button", { name: "Lägg till ram" }).click();
    await other.getByRole("button", { name: /^Bekräfta maskningen/ }).click();
    await expect(
      other.getByRole("button", { name: "Gör om maskningen" }),
    ).toBeVisible();
    expect(fixture({ copy: item }).red).toBe(0);
    await page.getByRole("button", { name: /^Bekräfta maskningen/ }).click();
    await expect(
      page.getByText(/^Maskningen har ändrats sedan sidan laddades/),
    ).toBeVisible();
    expect(fixture({ copy: item }).red).toBe(0);
  } finally {
    fixture({ item });
  }
});

test("a late answer of 'Hitta pappret' leaves the box drawn meanwhile (#854)", async ({
  browser,
  baseURL,
}) => {
  const rects = [{ x: 0.1, y: 0.02, w: 0.1, h: 0.03 }]; // hides nothing of the red
  const copy = await redone(
    browser,
    baseURL!,
    { rects, tilt: 4 },
    async (page) => {
      const waiting: (() => void)[] = [];
      let held = true;
      await page.route("**/stamboken/inkorg/*", async (route) => {
        if (route.request().method() === "POST" && held)
          await new Promise<void>((go) => waiting.push(go));
        await route.continue();
      });
      await page.getByRole("button", { name: "Hitta pappret" }).click();
      await expect.poll(() => waiting.length).toBe(1);
      await page.getByRole("button", { name: "Lägg till ruta" }).click();
      const box = page.getByRole("button", { name: /^Svart ruta 2 av 2/ });
      await photo(page).evaluate((el) =>
        el.scrollIntoView({ block: "center" }),
      );
      const canvas = (await drawn(page).boundingBox())!;
      const drag = async (corner: number, x: number, y: number) => {
        const at = (await box.boundingBox())!;
        await page.mouse.move(
          at.x + at.width * corner,
          at.y + at.height * corner,
        );
        await page.mouse.down();
        await page.mouse.move(
          canvas.x + x * canvas.width,
          canvas.y + y * canvas.height,
          { steps: 5 },
        );
        await page.mouse.up();
      };
      await drag(0.5, 0.2, 0.68); // its middle, then its lower right corner
      await drag(1, 0.95, 0.9);
      held = false;
      waiting.forEach((go) => go());
      await expect(
        page.getByRole("button", { name: "Hitta pappret" }),
      ).toBeEnabled();
      await expect(box).toBeVisible();
    },
  );
  expect(copy.red).toBe(0);
});

// #853. A trackpad's pinch is Chrome's own synthetic one (it comes as a wheel with ctrlKey), the fingers real touches.
for (const by of ["trackpad", "fingers"] as const)
  test(`a pinch on the photo enlarges it, one outside it the page, and the page can always be taken back: ${by}`, async ({
    browser,
    baseURL,
  }) => {
    test.slow(); // the gestures take their time
    const { item } = fixture({ user: TEST_USERS.helper.username });
    try {
      const fingers = by === "fingers";
      const size = fingers
        ? { width: 375, height: 812 }
        : { width: 1280, height: 900 };
      const helper = await signedIn(
        browser,
        baseURL!,
        "helper",
        size.width,
        size.height,
        fingers,
      );
      await helper.goto(`/stamboken/inkorg/${item}`);
      await helper.waitForLoadState("networkidle");
      await expect(drawn(helper)).toBeVisible();
      const cdp = await helper.context().newCDPSession(helper);
      const scale = () => helper.evaluate(() => window.visualViewport!.scale);
      /** Pinches in the middle of what shows of `on`: `by` times as large. */
      const pinch = async (on: Locator, by: number) => {
        await on.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const box = (await on.boundingBox())!;
        const seen = await scale();
        const middle = (at: number, length: number, all: number) =>
          (Math.max(0, at) + Math.min(all / seen, at + length)) / 2;
        const x = middle(box.x, box.width, size.width);
        const y = middle(box.y, box.height, size.height);
        if (!fingers)
          return void (await cdp.send("Input.synthesizePinchGesture", {
            x,
            y,
            scaleFactor: by,
            gestureSourceType: "mouse",
          }));
        const far = 120 / seen;
        const [from, to] = by > 1 ? [far / by, far] : [far, far * by];
        const touch = (type: "touchStart" | "touchMove", half: number) =>
          cdp.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: [
              { x: x - half, y, id: 0 },
              { x: x + half, y, id: 1 },
            ],
          });
        await touch("touchStart", from);
        for (let i = 1; i <= 20; i++)
          await touch("touchMove", from + ((to - from) * i) / 20);
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      };
      const percent = async () =>
        parseInt(await helper.locator("output").first().innerText());

      await pinch(photo(helper), 2);
      await expect.poll(percent).toBeGreaterThan(130);
      expect(await scale()).toBe(1);
      await pinch(photo(helper), 0.3);
      await expect.poll(percent).toBe(100);

      await pinch(helper.getByLabel("Far", { exact: true }), 2.5);
      await expect.poll(scale).toBeGreaterThan(1.5);
      expect(await percent()).toBe(100);
      await expect(async () => {
        await pinch(photo(helper), 0.2);
        expect(await scale()).toBeLessThan(1.02);
      }).toPass();
      expect(await percent()).toBe(100);
    } finally {
      fixture({ item });
    }
  });
