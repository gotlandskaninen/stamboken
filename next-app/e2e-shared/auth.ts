import type { BrowserContext, Page } from "@playwright/test";

// E2E_API_URL points a local run at a stack whose Flask is not on :9090.
const API_URL = process.env.E2E_API_URL ?? "http://localhost:9090";

export const TEST_USERS = {
  owner: { username: "test-gk-owner", password: "test-gk-owner-pass" },
  // the same herd, with v2_prod_access: a certificate photo is uploaded only by a promoted account (#463)
  ownerPromoted: {
    username: "test-gk-owner-promoted",
    password: "test-gk-owner-promoted-pass",
  },
  admin: { username: "test-admin", password: "test-admin-pass" },
  manager: { username: "test-gk-manager", password: "test-gk-pass" },
  helper: { username: "test-gk-helper", password: "test-gk-helper-pass" },
  mkManager: { username: "test-mk-manager", password: "test-mk-pass" },
  member: { username: "test-member", password: "test-member-pass" },
  // owner of another Gotland herd, G1500: a buyer, and to G1274's rabbits someone who may only look
  empty: { username: "test-empty", password: "test-empty-pass" },
  // the public ads (#60): they act on the herd of `member`, the seller there
  keeper: { username: "test-keeper", password: "test-keeper-pass" },
  newcomer: { username: "test-newcomer", password: "test-newcomer-pass" },
  buyer: { username: "test-buyer", password: "test-buyer-pass" },
} as const;

export type TestRole = keyof typeof TEST_USERS;

/**
 * Log in via Flask /api/login and save the browser storage state.
 *
 * Login goes directly to Flask (port 9090) for speed, then the session
 * cookie is copied to the Next.js origin (port 3000) so middleware
 * recognizes the session on page navigation.
 */
export async function loginAndSaveState(
  page: Page,
  context: BrowserContext,
  role: TestRole,
  statePath: string,
  apiBaseURL = API_URL,
): Promise<void> {
  const { username, password } = TEST_USERS[role];
  const response = await page.request.post(`${apiBaseURL}/api/login`, {
    data: { username, password },
  });
  if (!response.ok()) {
    throw new Error(
      `Login as ${role} (${username}) failed: ${response.status()}`,
    );
  }

  // Extract session cookie from Flask response and set it for the Next.js
  // origin (localhost:3000). Playwright's page.request sets cookies scoped
  // to the request origin (port 9090), but tests navigate to port 3000.
  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => c.name === "session");
  if (sessionCookie) {
    await context.addCookies([
      {
        name: sessionCookie.name,
        value: sessionCookie.value,
        domain: "localhost",
        path: "/",
        httpOnly: sessionCookie.httpOnly,
        secure: false,
        sameSite: "Lax",
      },
    ]);
  }

  await context.storageState({ path: statePath });
}

/**
 * Log in inline during a test (no storageState file).
 * Use for ad-hoc role switches within a test (e.g., test-empty user).
 */
export async function loginInline(
  page: Page,
  context: BrowserContext,
  credentials: { username: string; password: string },
  apiBaseURL = API_URL,
): Promise<void> {
  // #778: leave the page first. Every answer re-sends the session cookie, so one still on its way to the last
  // account's page would put that account back after the switch. A caller goes to its next page with goto.
  await page.goto("about:blank");
  await context.clearCookies();
  const response = await page.request.post(`${apiBaseURL}/api/login`, {
    data: credentials,
  });
  if (!response.ok()) {
    throw new Error(
      `Inline login as ${credentials.username} failed: ${response.status()}`,
    );
  }
  // Copy session cookie to localhost (all ports)
  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => c.name === "session");
  if (sessionCookie) {
    await context.addCookies([
      {
        name: sessionCookie.name,
        value: sessionCookie.value,
        domain: "localhost",
        path: "/",
        httpOnly: sessionCookie.httpOnly,
        secure: false,
        sameSite: "Lax",
      },
    ]);
  }
}
