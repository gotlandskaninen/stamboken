import { test, expect } from "../e2e-shared/test";
import { loginInline } from "../e2e-shared/auth";

const MEMBER = { username: "test-member", password: "test-member-pass" };
const FAMILY = { username: "test-family", password: "test-family-pass" };
const KEEPER = { username: "test-keeper", password: "test-keeper-pass" };
const ADMIN = { username: "test-admin", password: "test-admin-pass" };

test.describe("/stamboken/profil", () => {
  // #748: the account has another address than the matrikel, where the mail goes.
  for (const width of [375, 1280])
    test(`${width} px: Konto says where the mail goes and leads to the field that changes it`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height: 812 });
      await loginInline(page, context, KEEPER);
      await page.goto("/stamboken/profil");
      await expect(
        page.getByText("Vi mejlar dig på test-keeper-matrikel@example.org"),
      ).toBeVisible();
      await page.getByRole("link", { name: "Byt adress" }).click();
      await expect(page).toHaveURL(/#kontaktuppgifter$/);
      const field = page.getByLabel("E-post", { exact: true });
      await expect(field).toBeInViewport();
      await expect(field).toHaveValue("test-keeper-matrikel@example.org");
    });

  test("shows all five cards for a huvudmedlem and round-trips contact incl. postnummer", async ({
    page,
    context,
  }) => {
    await loginInline(page, context, MEMBER);
    await page.goto("/stamboken/profil");
    for (const name of [
      "Konto",
      "Medlemskap",
      "Kontaktuppgifter",
      "Publicering i Koharen",
      "Personer i medlemskapet",
    ]) {
      // exact — "Medlemskap" is a substring of "Personer i medlemskapet".
      await expect(
        page.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
    }
    const stamp = String(Date.now()).slice(-5);
    await page.getByLabel("Gatuadress").fill(`Testgatan ${stamp}`);
    await page.getByLabel("Postnummer", { exact: true }).fill("62355");
    await page.getByLabel("Postort").fill("Visby");
    await page.getByLabel("Postort").click();
    await expect(page.getByLabel("Postnummer", { exact: true })).toHaveValue(
      "623 55",
    );
    // The save waits here, so the lock on the address while it runs can be seen.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/stamboken/profil", async (route) => {
      if (route.request().method() === "POST") await released;
      await route.continue();
    });
    // Scoped to the Kontakt card — every card has its own "Spara".
    await page
      .locator("section", {
        has: page.getByRole("heading", {
          name: "Kontaktuppgifter",
          exact: true,
        }),
      })
      .getByRole("button", { name: "Spara", exact: true })
      .click();
    await expect(page.getByLabel("Gatuadress")).toBeDisabled();
    release();
    await expect(page.getByText("Kontaktuppgifter sparade")).toBeVisible();
    await expect(page.getByLabel("Gatuadress")).toBeEnabled();
    await page.reload();
    await expect(page.getByLabel("Gatuadress")).toHaveValue(
      `Testgatan ${stamp}`,
    );
    await expect(page.getByLabel("Postnummer", { exact: true })).toHaveValue(
      "623 55",
    );
  });

  test("has no horizontal scroll at 375px", async ({ page, context }) => {
    await loginInline(page, context, MEMBER);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/stamboken/profil");
    await expect(
      page.getByRole("heading", { name: "Personer i medlemskapet" }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("shows the no-member-record state for an account without a person row", async ({
    page,
    context,
  }) => {
    await loginInline(page, context, ADMIN);
    await page.goto("/stamboken/profil");
    await expect(page.getByRole("heading", { name: "Konto" })).toBeVisible();
    await expect(
      page.getByText("Du har ingen medlemspost kopplad till ditt konto."),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Kontaktuppgifter" }),
    ).toHaveCount(0);
  });

  test("familjemedlem changes the own phone but not the household's address", async ({
    page,
    context,
  }) => {
    await loginInline(page, context, FAMILY);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/stamboken/profil");
    await expect(page.getByText("Playwright TestMember")).toBeVisible();
    await expect(
      page
        .getByText("Endast huvudmedlemmen kan ändra medlemskapets uppgifter.")
        .first(),
    ).toBeVisible();
    const kontakt = page.locator("section", {
      has: page.getByRole("heading", { name: "Kontaktuppgifter", exact: true }),
    });
    for (const label of ["Gatuadress", "Postnummer", "Postort"]) {
      await expect(kontakt.getByLabel(label)).toBeDisabled();
    }
    await expect(
      kontakt.getByText(
        "Postadressen gäller hela hushållet och ändras av huvudmedlemmen.",
      ),
    ).toBeVisible();
    await expect(kontakt.getByLabel("E-post")).toBeEnabled();
    const phone = `070-${String(Date.now()).slice(-7)}`;
    await kontakt.getByLabel("Telefon").fill(phone);
    await kontakt.getByRole("button", { name: "Spara", exact: true }).click();
    await expect(page.getByText("Kontaktuppgifter sparade")).toBeVisible();
    await page.reload();
    await expect(kontakt.getByLabel("Telefon")).toHaveValue(phone);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(
      page.getByText("Kontakta huvudmedlemmen för ändringar av medlemskapet."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Lägg till person" }),
    ).toHaveCount(0);
  });

  test("/medlem root no longer redirects", async ({ page, context }) => {
    await loginInline(page, context, MEMBER);
    const res = await page.goto("/medlem");
    expect(res?.status()).toBe(404);
  });
});
