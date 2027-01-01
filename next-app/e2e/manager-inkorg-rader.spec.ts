import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// #787: the rows that differ are settled one at a time, with one click or the keyboard alone.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

/** A new rabbit's certificate where the sender has written another father than the image reading read. */
function fixture(): {
  item: number;
  rabbit: string;
  other_father: string;
  father: string;
} {
  const output = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "python3",
      "-",
      JSON.stringify({
        user: TEST_USERS.manager.username,
        new: true,
        fathers: true,
      }),
    ],
    {
      input: readFileSync(
        new URL("fixtures/skiljer_intyg.py", import.meta.url),
      ),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

async function signIn(page: Page, baseURL: string, role: "manager" | "member") {
  await loginInline(page, page.context(), TEST_USERS[role]);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
}

const far = (page: Page) =>
  page.getByRole("region", { name: "Att avgöra: Far", exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Spara och nästa" });
const left = (page: Page) => page.getByText(/Kvar att fylla i:/);
const settled = (page: Page) =>
  page.getByRole("heading", { name: "Alla rader är avgjorda" });
const change = (page: Page) =>
  page.getByRole("button", { name: "Ändra Far", exact: true });

async function noSideScroll(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
}

/** Tab until `target` has the focus: `locator.press` would focus it by itself. */
async function tabTo(page: Page, target: ReturnType<typeof change>) {
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  await expect(target).toBeFocused();
}

for (const [width, height] of [
  [1280, 900],
  [375, 812],
])
  for (const how of ["click", "keyboard"] as const)
    test(`the father the sender and the reading disagree on, by ${how} at ${width} × ${height} px`, async ({
      page,
      baseURL,
    }, info) => {
      const { item, rabbit, father, other_father } = fixture();
      try {
        await page.setViewportSize({ width, height });
        await signIn(page, baseURL!, "manager");
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(`/stamboken/inkorg/${item}`);
        await page.waitForLoadState("networkidle"); // typed before the page is hydrated is lost
        await page
          .getByLabel("Individnummer på pappret", { exact: true })
          .fill(rabbit);
        await page
          .getByLabel("Färg", { exact: true })
          .selectOption({ index: 1 });

        await expect(far(page)).toBeVisible();
        await expect(far(page)).toContainText(other_father);
        await expect(left(page)).toContainText(/\bfar\b/i);
        await expect(save(page)).toBeDisabled();
        await noSideScroll(page);
        await page.screenshot({ path: info.outputPath("open.png") });

        const reading = far(page).getByRole("button", {
          name: `Bildtolkningen ${father}`,
        });
        if (how === "click") await reading.click();
        else {
          await far(page).focus();
          await tabTo(page, reading);
          await page.keyboard.press("Enter");
        }
        await expect(settled(page)).toBeFocused();
        await expect(far(page)).toHaveCount(0);
        await expect(left(page).filter({ hasText: /\bfar\b/i })).toHaveCount(0);
        await expect(save(page)).toBeEnabled();
        await noSideScroll(page);
        await page.screenshot({ path: info.outputPath("settled.png") });

        if (how === "click") await change(page).click();
        else {
          await tabTo(page, change(page));
          await page.keyboard.press("Enter");
        }
        await expect(far(page)).toBeFocused();
        await expect(reading).toHaveAttribute("aria-pressed", "true");
        await noSideScroll(page);
        expect(errors).toEqual([]);
      } finally {
        await page.request.post(`/api/v2/inkorg/${item}/lage`, {
          data: { state: "skrap" },
        });
      }
    });

test("a member without inbox access does not get the page", async ({
  page,
  baseURL,
}) => {
  const { item } = fixture();
  try {
    await signIn(page, baseURL!, "member");
    await page.goto(`/stamboken/inkorg/${item}`);
    await expect(page.getByText("404").first()).toBeVisible();
    await expect(save(page)).toHaveCount(0);
  } finally {
    await signIn(page, baseURL!, "manager");
    await page.request.post(`/api/v2/inkorg/${item}/lage`, {
      data: { state: "skrap" },
    });
  }
});
