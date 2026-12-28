import { test, expect } from "../e2e-shared/test";

const API = process.env.E2E_API_URL ?? "http://localhost:9090";

// Nytt medlemskap reads the waiting applications when it opens, not only when the page loads (#362).
test("an application that comes in after the page loaded still gives the warning", async ({
  page,
  request,
}) => {
  await page.goto("/medlem/matrikel");
  await expect(
    page.getByRole("heading", { name: "Medlemsmatrikel" }),
  ).toBeVisible();

  const email = `pw-matrikel-${Date.now()}@example.com`;
  const res = await request.post(`${API}/api/v2/member-applications`, {
    data: {
      first_name: "Playwright",
      last_name: "Väntande",
      email,
      gdpr_consent: true,
    },
  });
  expect(res.status()).toBe(201);
  const { id } = await res.json();

  // Hold the new reading back: nothing can be created before it has answered.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  // The reading is a server action: a POST to the page's address.
  await page.route("**/medlem/matrikel", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Nytt medlemskap" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Förnamn").fill("Playwright");
  await dialog.getByLabel("Efternamn").fill("Väntande");
  await dialog.getByLabel("E-post").fill(email);
  await expect(
    dialog.getByRole("button", { name: "Kontrollerar..." }),
  ).toBeDisabled();
  answer();
  await expect(
    dialog.getByRole("link", { name: "Godkänn den i stället" }),
  ).toHaveAttribute("href", `/medlem/ansokningar/${id}`);
  await expect(
    dialog.getByText(
      /från Playwright Väntande, inskickad \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\./,
    ),
  ).toBeVisible();
  await expect(dialog.getByLabel("E-post")).toHaveValue(email);
  await expect(dialog.getByRole("button", { name: "Skapa" })).toBeEnabled();
});
