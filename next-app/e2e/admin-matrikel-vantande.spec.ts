import { test, expect } from "@playwright/test";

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

  await page.getByRole("button", { name: "Nytt medlemskap" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("E-post").fill(email);
  await expect(
    dialog.getByRole("link", { name: "Godkänn den i stället" }),
  ).toHaveAttribute("href", `/medlem/ansokningar/${id}`);
  await expect(dialog.getByLabel("E-post")).toHaveValue(email);
});
