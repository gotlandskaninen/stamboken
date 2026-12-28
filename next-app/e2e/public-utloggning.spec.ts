import { expect, test, type Page } from "@playwright/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #154: a logout holds, and a new sign-in is never put back to the old account. Through the app's own form and
// sign-out route. Flask's own race (a request in flight on the server) is in app/tests/test_logout.py.
type User = { username: string; password: string };

async function signIn(page: Page, user: User) {
  await page.goto("/auth/sign-in");
  await page.getByLabel("Användarnamn").fill(user.username);
  await page.getByLabel("Lösenord").fill(user.password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
}

const signOut = (page: Page) =>
  page.evaluate(() =>
    fetch("/auth/logga-ut", { method: "POST" }).then((res) => res.status),
  );

// undefined when signed out
const account = async (page: Page): Promise<number | undefined> => {
  const res = await page.request.get("/api/user");
  return res.ok() ? (await res.json()).id : undefined;
};

const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "session")!;

for (const width of [375, 1280]) {
  test.describe(`i ${width} px`, () => {
    test.use({ viewport: { width, height: 812 }, hasTouch: width < 640 });
    test.setTimeout(120_000);

    test("logga ut och in som någon annan, och in ovanpå en inloggning", async ({
      page,
      browser,
      baseURL,
    }) => {
      await signIn(page, TEST_USERS.owner);
      const owner = await account(page);
      expect(owner).toBeTruthy();
      expect(await signOut(page)).toBe(204);
      expect(await account(page)).toBeUndefined();

      await signIn(page, TEST_USERS.manager);
      await page.reload();
      const manager = await account(page);
      expect(manager).toBeTruthy();
      expect(manager).not.toBe(owner);

      const replaced = await sessionCookie(page);
      await signIn(page, TEST_USERS.owner); // without signing out first
      await page.reload();
      expect(await account(page)).toBe(owner);

      const old = await browser.newContext({ baseURL });
      await old.addCookies([replaced]);
      expect((await old.request.get("/api/user")).status()).toBe(401);
      await old.close();
    });

    test("utloggning i en flik medan en annan väntar på data", async ({
      page,
      context,
    }) => {
      await signIn(page, TEST_USERS.owner);
      const other = await context.newPage();
      await other.goto("/stamboken/min-besattning");
      await other.waitForLoadState("networkidle");

      // The other tab's answer is made before the logout and delivered after it, cookie and all.
      let answered!: () => void;
      let deliver!: () => void;
      const made = new Promise<void>((resolve) => (answered = resolve));
      const loggedOut = new Promise<void>((resolve) => (deliver = resolve));
      await other.route("**/api/user?sen", async (route) => {
        const response = await route.fetch();
        answered();
        await loggedOut;
        await route.fulfill({ response });
      });
      const late = other.evaluate(() =>
        fetch("/api/user?sen").then((res) => res.status),
      );
      await made;
      expect(await signOut(page)).toBe(204);
      deliver();
      expect(await late).toBe(200);

      expect(await account(other)).toBeUndefined();
      await other.reload();
      await expect(
        other
          .getByText(/Din session har gått ut|Logga in/)
          .filter({ visible: true })
          .first(),
      ).toBeVisible({ timeout: 30_000 });
      await expect(other.getByText("G1274-2112")).toHaveCount(0);
    });
  });
}
