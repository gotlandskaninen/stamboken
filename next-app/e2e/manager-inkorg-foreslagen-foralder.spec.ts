import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { opened } from "./inkorg-rows";

// #874: the father's number read is no rabbit's. The row suggests who he is, and a click says whether the photo was
// misread or the certificate is wrong: a wrong one is not put on the rabbit.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

type Made = {
  item: number;
  rabbit: string;
  herd: string;
  certificate: string;
  father: string;
  other_father: string;
  misread: string;
  brother: string;
};

function fixture(
  role: "manager" | "helper",
  misread: true | "paper" | "brothers",
): Made {
  const output = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "python3",
      "-",
      JSON.stringify({ user: TEST_USERS[role].username, new: true, misread }),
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

async function open(
  page: Page,
  baseURL: string,
  role: "manager" | "helper",
  width: number,
  made: Made,
) {
  await page.setViewportSize({ width, height: 900 });
  await loginInline(page, page.context(), TEST_USERS[role]);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
  await page.goto(`/stamboken/inkorg/${made.item}`);
  await page.waitForLoadState("networkidle"); // typed before the page is hydrated is lost
  await page
    .getByLabel("Individnummer på pappret", { exact: true })
    .fill(made.rabbit);
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const misread = (page: Page, number: string) =>
  button(page, `Fotot lästes fel: på intyget står ${number}`);
const wrong = (page: Page, number: string) =>
  button(page, `Intyget är fel: rätt är ${number}`);
const save = (page: Page) => button(page, "Spara och nästa");
const shot = async (
  page: Page,
  row: ReturnType<Page["locator"]>,
  to: string,
) => {
  await row.scrollIntoViewIfNeeded();
  await noSideScroll(page);
  await page.screenshot({ path: to });
};
const rabbit = async (page: Page, number: string) =>
  (await page.request.get(`/api/v2/individual/${number}`)).json();

for (const width of [375, 1280])
  for (const role of ["manager", "helper"] as const)
    test(`${role} says the photo was misread and saves, at ${width} px`, async ({
      page,
      baseURL,
    }, info) => {
      const made = fixture(role, true);
      await open(page, baseURL!, role, width, made);
      const far = await opened(page, "Far");
      await expect(far).toContainText(
        `Troligen ${made.father} Grundare (uppfödarens besättning). Farfar, farmor och namnet stämmer. Två siffror i numret har bytt plats.`,
      );
      await expect(far).toContainText(made.misread); // what was read, beside it
      await expect(far.getByLabel("Far", { exact: true })).not.toHaveValue(
        made.father,
      );
      await expect(wrong(page, made.father)).toBeVisible();
      await shot(page, far, info.outputPath("forslag.png"));

      await misread(page, made.father).click();
      const row = page.locator('[data-row="Far"]');
      await expect(row).toContainText(`Fotot lästes fel: ${made.misread}.`);
      await shot(page, row, info.outputPath("fotot.png"));

      await page.getByLabel("Färg", { exact: true }).selectOption({ index: 1 });
      await save(page).click();
      await expect(page.getByText(/är sparad\./)).toBeVisible();
      const saved = await rabbit(page, made.rabbit);
      expect(saved.certificate).toBe(made.certificate);
      expect(JSON.stringify(saved)).toContain(made.father);
    });

for (const width of [375, 1280])
  test(`a wrong certificate is not put on the rabbit, and the case waits, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const made = fixture("manager", "paper");
    await open(page, baseURL!, "manager", width, made);
    await opened(page, "Far");
    await wrong(page, made.father).click();
    const row = page.locator('[data-row="Far"]');
    await expect(row).toContainText(
      `Intyget är fel: där står ${made.misread}.`,
    );
    await page.getByLabel("Färg", { exact: true }).selectOption({ index: 1 });
    await expect(
      page.getByText(
        `Kaninen registreras som ${made.rabbit}. Intyget läggs in när det är rättat.`,
      ),
    ).toBeVisible();
    await shot(page, row, info.outputPath("intyget.png"));
    await save(page).click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    const saved = await rabbit(page, made.rabbit);
    expect(saved.certificate).toBeNull();
    expect(JSON.stringify(saved)).toContain(made.father);

    // the case asks for a corrected one, and its letter names both numbers
    await page
      .getByRole("button", { name: /^(Skriv till|Fråga) uppfödaren/ })
      .first()
      .click();
    const letter = page.getByRole("textbox").filter({ hasText: made.misread });
    await expect(letter).toHaveValue(
      new RegExp(`${made.misread}.*${made.father}`, "s"),
    );
    await shot(page, letter, info.outputPath("brev.png"));
  });

for (const width of [375, 1280])
  test(`brothers are both listed, none chosen, and the breeder is asked, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const made = fixture("manager", "brothers");
    await open(page, baseURL!, "manager", width, made);
    const far = await opened(page, "Far");
    const list = far.getByRole("list", { name: "Far kan vara" });
    await expect(list).toContainText(`Kan vara ${made.father} Grundare`);
    await expect(list).toContainText(`Kan vara ${made.brother} Gråben`);
    await expect(misread(page, made.father)).toBeVisible();
    await expect(misread(page, made.brother)).toBeVisible();
    await expect(wrong(page, made.father)).toHaveCount(0); // never one of two on a guess
    await expect(save(page)).toBeDisabled();
    await shot(page, far, info.outputPath("broder.png"));

    await button(
      page,
      "Intyget är fel: fråga uppfödaren vem som är far",
    ).click();
    await expect(page.locator('[data-row="Far"]')).toContainText(
      `På intyget står ${made.misread}.`,
    );
    await expect(save(page)).toBeDisabled();
    await button(page, "Skriv frågan till uppfödaren").click();
    const letter = page.getByRole("textbox").filter({ hasText: made.misread });
    await expect(letter).toHaveValue(
      new RegExp(
        `Far: på intyget står ${made.misread}\\. Det stämmer inte med Stamboken\\.`,
      ),
    );
    for (const likely of [made.father, made.brother])
      await expect(letter).not.toHaveValue(new RegExp(likely)); // the answer is the breeder's own
    await shot(page, letter, info.outputPath("fraga.png"));
  });

for (const width of [375, 1280]) {
  test(`another father typed than the one read needs an answer, on the page and by the API, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const made = fixture("manager", true);
    await open(page, baseURL!, "manager", width, made);
    await opened(page, "Far");
    await page.getByLabel("Far", { exact: true }).fill(made.other_father);
    await page.getByLabel("Färg", { exact: true }).selectOption({ index: 1 });
    await opened(page, "Far");
    await expect(misread(page, made.other_father)).toBeVisible();
    await expect(wrong(page, made.other_father)).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await shot(
      page,
      wrong(page, made.other_father),
      info.outputPath("skrivet.png"),
    );

    const url = `/api/v2/inkorg/${made.item}`;
    const item = await (await page.request.get(url)).json();
    const reply = await page.request.post(
      `${url}/dokument/${item.documents[0].id}/spara`,
      {
        data: {
          action: "ny_kanin",
          paper_number: made.rabbit,
          paper_certificate: made.certificate,
          name: "Avskrift",
          sex: "female",
          birth_date: "2025-05-20",
          color: "viltgrå",
          litter_size: 9,
          litter_size6w: 9,
          mother: `${made.herd}-2212`,
          father: made.other_father,
        },
      },
    );
    expect(reply.status()).toBe(409);
    expect((await reply.json()).detail).toBe(
      `Bildtolkningen läste far som ${made.misread}. Välj om det är fel läst eller om intyget är fel.`,
    );
    // one pair of answers at a time: the likelier rabbit is filled in first
    await expect(misread(page, made.father)).toHaveCount(0);
    await button(page, `Fyll i ${made.father}`).click();
    await expect(misread(page, made.father)).toBeVisible();
    await expect(wrong(page, made.father)).toBeVisible();
    await expect(misread(page, made.other_father)).toHaveCount(0);
    await expect(save(page)).toBeDisabled();
    await misread(page, made.father).click();
    await expect(page.locator('[data-row="Far"]')).toContainText(
      `Fotot lästes fel: ${made.misread}.`,
    );
  });
}

test("a member gets no suggestions", async ({ page, baseURL }) => {
  const made = fixture("manager", true);
  await loginInline(page, page.context(), TEST_USERS.manager);
  const url = `/api/v2/inkorg/${made.item}`;
  const item = await (await page.request.get(url)).json();
  const compare = `${url}/dokument/${item.documents[0].id}/avstamning`;
  // the father's age is judged by the birth date in the form
  const body = { data: { mode: "ny_kanin", birth_date: "2025-05-20" } };
  const answer = await page.request.post(compare, body);
  expect((await answer.json()).rows.father.suggested.rabbits).toHaveLength(1);
  await loginInline(page, page.context(), TEST_USERS.member);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
  expect((await page.request.post(compare, body)).status()).toBe(403);
});
