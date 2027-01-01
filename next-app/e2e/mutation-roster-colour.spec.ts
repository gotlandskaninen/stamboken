import { test, expect, type Page } from "../e2e-shared/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";

// #735: kullistans färg väljs ur genbankens lista, och egna ord har fältet Färganteckning. Kullen (Visby Vera ×
// Visby Viking, 2023-05-01) skapas och tas bort här, och ingen kanin registreras.
test.setTimeout(120000);

const BIRTH_DATE = "2023-05-01";
let litter: number | undefined;

async function login(page: Page, role: TestRole) {
  await page.context().clearCookies();
  const res = await page.request.post("/api/login", { data: TEST_USERS[role] });
  expect(res.ok(), await res.text()).toBeTruthy();
}

async function createLitter(page: Page, herd: string, parents: string[]) {
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`/api/v2/breeding${path}`, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  };
  const { id } = await post("", {
    breeding_herd: herd,
    mother: parents[0],
    father: parents[1],
    date: "2023-03-31",
  });
  litter = id;
  await post(`/${id}/birth`, {
    date: BIRTH_DATE,
    litter_size: 2,
    litter_size6w: 2,
  });
}

const rows = async (page: Page) =>
  (await (await page.request.get(`/api/v2/breeding/${litter}/roster`)).json())
    .roster as { id: number; observed_color: string; color_note: string }[];

async function openLitter(page: Page, herd: string) {
  await page.goto(`/stamboken/min-besattning?tab=breeding&herd=${herd}`, {
    waitUntil: "domcontentloaded",
  });
  const card = page
    .locator('[data-testid="breeding-card"]')
    .filter({ hasText: /2023-05-01|1 maj 2023/ })
    .first();
  await card
    .getByRole("button", { name: "Detaljer" })
    .click({ timeout: 90000 });
  await expect(card.getByText(/Kullista/).first()).toBeVisible();
  return card;
}

test.afterEach(async ({ page }) => {
  if (litter === undefined) return;
  await login(page, "admin");
  const res = await page.request.delete(
    `/api/v2/breeding/${litter}?roster=2&mating=delete`,
  );
  litter = undefined;
  expect(res.status()).toBe(204);
});

for (const width of [375, 1280]) {
  test(`färg ur listan och färganteckning, ${width} px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 812 });
    await login(page, "owner");
    await createLitter(page, "G1274", ["G1274-2113", "G1274-2111"]);
    let card = await openLitter(page, "G1274");
    const dialog = page.getByRole("dialog", { name: /Redigera unge/ });
    const pen = () =>
      card.getByRole("button", { name: /^Redigera unge 1$/ }).click();
    const color = dialog.getByRole("combobox", { name: "Färg" });
    const note = dialog.getByRole("textbox", { name: "Färganteckning" });

    await pen();
    await color.fill("Viltgrå");
    await page.getByRole("option", { name: /^\d+ Viltgrå(\s|$)/ }).click();
    // the colour atlas and back, as in Registrera kanin
    await dialog.getByRole("button", { name: "Hjälp mig välja" }).click();
    await expect(page.getByRole("dialog")).not.toHaveCount(0);
    await page.goBack();
    await expect(color).toHaveValue(/Viltgrå/);
    await note.fill("lite ljus i nacken");
    await info.attach(`dialog-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: "Spara" }).click();
    await expect(dialog).toBeHidden();

    await page.reload({ waitUntil: "domcontentloaded" });
    card = await openLitter(page, "G1274");
    await expect(card.getByText(/^\d+ Viltgrå$/)).toBeVisible();
    await expect(card.getByText("· lite ljus i nacken")).toBeVisible();
    await info.attach(`kullista-${width}`, {
      body: await card.screenshot(),
      contentType: "image/png",
    });

    // Registrera kanin starts with the row's colour and note
    await card
      .getByRole("button", { name: /^Registrera( unge 1)?$/ })
      .first()
      .click();
    const register = page.getByRole("dialog", { name: /Registrera unge/ });
    await expect(register.getByRole("combobox", { name: /^Färg/ })).toHaveValue(
      /^\d+ Viltgrå$/,
    );
    await expect(
      register.getByRole("textbox", { name: "Färganteckning" }),
    ).toHaveValue("lite ljus i nacken");
    await info.attach(`registrera-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await register.getByText("Avbryt", { exact: true }).click();
    await expect(register).toBeHidden();

    // the colour can be left out again
    await pen();
    await color.click();
    await dialog.getByTitle("Ta bort färgen").click();
    await color.press("Escape"); // the list opens again over Spara
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Spara" }).click();
    await expect(dialog).toBeHidden();
    expect((await rows(page))[0]).toMatchObject({
      observed_color: null,
      color_note: "lite ljus i nacken",
    });

    // free text in the colour field is refused (an old open tab)
    const refused = await page.request.patch(
      `/api/v2/bunny/${(await rows(page))[0].id}`,
      { data: { observed_color: "ljusbrun" } },
    );
    expect(refused.status()).toBe(422);
    expect((await refused.json()).detail).toContain("Färganteckning");
  });
}

test("skötare och genbanksansvarig får ändra, en annan uppfödare får inte", async ({
  page,
}) => {
  await login(page, "owner");
  await createLitter(page, "G1274", ["G1274-2113", "G1274-2111"]);
  const [row] = await rows(page);
  for (const [role, status] of [
    ["keeper", 200],
    ["manager", 200],
    ["empty", 403],
  ] as const) {
    await login(page, role);
    const res = await page.request.patch(`/api/v2/bunny/${row.id}`, {
      data: { observed_color: "Svart", color_note: role },
    });
    expect(res.status(), role).toBe(status);
  }
  // still test-empty: another breeder's herd has no litters tab, so no kullista
  await page.goto("/stamboken/min-besattning?tab=breeding&herd=G1274");
  await expect(page.getByRole("tab", { name: "Kaniner" })).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Kullar och parningar" }),
  ).toHaveCount(0);
});
