import { expect, test } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// Köpare (#343) as the seeded admin (storageState admin.json): a sale to GX1 with a synthetic buyer is
// registered through the API, found on the page, and its details erased. The sale stays and the buyer
// is gone. A helper never gets the page. The sale is undone at the end so other specs see the seed.
const API = process.env.E2E_API_URL ?? "http://localhost:9090";
const RABBIT = "G1398-2015";
const BUYER = "Playwrightköpare Testsson";
const today = new Date().toISOString().slice(0, 10);

test("Köpare: admin söker fram köparen och tar bort uppgifterna, försäljningen står kvar", async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
  const sold = await request.post(
    `${API}/api/v2/individual/${RABBIT}/herd-tracking/corrections`,
    {
      data: {
        operation_id: crypto.randomUUID(),
        events: [
          {
            kind: "TRANSFER",
            date: today,
            herd: "GX1",
            buyer: {
              name: BUYER,
              town: "Visby",
              postal_address: "Testgatan 1",
            },
          },
        ],
      },
    },
  );
  expect(sold.status(), await sold.text()).toBe(201);
  const history = async () =>
    (
      await (
        await request.get(`${API}/api/v2/individual/${RABBIT}/herd-tracking`)
      ).json()
    ).rows as {
      id: number;
      voided_at: string | null;
      herd: { herd?: string } | null;
      buyer: unknown;
    }[];
  const active = (rows: Awaited<ReturnType<typeof history>>) =>
    rows.find((r) => r.voided_at === null && r.herd?.herd === "GX1");
  const saleId = active(await history())!.id;

  try {
    await page.goto("/stamboken/admin/kopare");
    await page.getByLabel("Namn eller ort").fill(BUYER);
    await page.getByRole("button", { name: "Sök", exact: true }).click();
    const card = page.getByTestId("buyer").filter({ hasText: BUYER });
    await expect(card).toBeVisible();
    await expect(card.getByText(RABBIT)).toBeVisible();
    await testInfo.attach("kopare-fore-borttagning", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    await card
      .getByRole("button", { name: "Ta bort köparens uppgifter" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(
      "Försäljningen och kaninens historik står kvar",
    );
    await dialog.getByRole("button", { name: "Ta bort" }).click();
    await expect(
      page.getByTestId("buyer").filter({ hasText: BUYER }),
    ).toHaveCount(0);
    await testInfo.attach("kopare-efter-borttagning", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });

    // The sale stays, without a buyer, and a new search finds nobody.
    const after = active(await history());
    expect(after?.id).toBe(saleId);
    expect(after?.buyer).toBeNull();
    await page.reload();
    await expect(page.getByText("Inga köpare hittades.")).toBeVisible();
  } finally {
    await request.post(`${API}/api/v2/herd-tracking/${saleId}/void`, {
      data: {
        reason: "Provkörning avslutad",
        operation_id: crypto.randomUUID(),
      },
    });
  }
});

test("Köpare: en hjälpare får inte sidan och ingen knapp", async ({
  browser,
  baseURL,
}, testInfo) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await loginInline(page, context, TEST_USERS.helper);
  await context.addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
  await page.goto("/stamboken/admin/kopare");
  await expect(page.getByRole("heading", { name: "Köpare" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Ta bort köparens uppgifter" }),
  ).toHaveCount(0);
  await testInfo.attach("kopare-hjalpare", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await context.close();
});
