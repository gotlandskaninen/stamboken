// `test` and `expect` for the specs (#772): a test fails when a page of its browser logged a console error, threw
// an uncaught error, or called our own address and got 500 or higher, or no answer. Contexts that a spec opens
// itself (browser.newContext, also in beforeAll) are watched too.
//
// A test that provokes an error on purpose says so: test.use({ tillatnaFel: /svar 503/ }); several go in one with |.
// One RegExp, not a list: Playwright reads a two-item list in test.use as [value, options].
import { test as base, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

// One line per exception, with its reason. Matched against the line that would have failed the test. None of them
// excuses a 500 from our own address: only the test's own tillatnaFel does.
const ALLTID_TILLATNA: RegExp[] = [
  // Google's sign-in button: a third party, and it has no client ID in the test stacks
  /https:\/\/accounts\.google\.com\/|\[GSI_LOGGER\]|gis is not defined/,
  /^inget svar: net::ERR_ABORTED /, // the test left the page before the answer came
  /\[HMR\]|_next\/webpack-hmr/, // the dev server's own hot reloading
  // React in the dev server, when a page answers 404: the root layout is drawn in the browser too, with the
  // inline script of app/(app)/layout.tsx, which has already run or has nothing to do there.
  /Encountered a script tag while rendering React component/,
  // Playwright's screenshot hides the caret through the style attribute, which React reports as a mismatch when
  // the page has not hydrated yet.
  /hydration-mismatch[\s\S]*caret-color:\s*"transparent"/,
  // React's key warning for the inbox list, seen now and then in the dev server. Cause not established (#772).
  /unique "key" prop[\s\S]*render method of `QueueBrowser`[\s\S]*passed a child from InkorgPage/,
];

type Fel = { rad: string; var: string; femhundra?: boolean };

export const test = base.extend<
  { tillatnaFel: RegExp | null; faller: void },
  { fel: Fel[] }
>({
  tillatnaFel: [null, { option: true }],
  fel: [
    async ({ browser }, use, workerInfo) => {
      const baseURLs = workerInfo.project.use.baseURL;
      const fel: Fel[] = [];
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        lyssna(context, fel);
        return context;
      };
      await use(fel);
      browser.newContext = newContext;
      // What arrived after the last test ended.
      kasta(egna(fel.splice(0), baseURLs), null);
    },
    { scope: "worker", auto: true },
  ],
  faller: [
    async ({ fel, tillatnaFel, baseURL }, use) => {
      // From a beforeAll, or late from the test before: this test's tillatnaFel says nothing about them.
      const fore = fel.splice(0);
      await use();
      kasta(egna(fore, baseURL), null);
      kasta(egna(fel.splice(0), baseURL), tillatnaFel);
    },
    { auto: true },
  ],
});

/** `var` is the address of a failed request, and empty for what the page itself reported. */
function lyssna(context: BrowserContext, fel: Fel[]) {
  context.on("console", (m) => {
    if (m.type() !== "error") return;
    // Chromium's own line for a failed request: a 4xx is part of what the tests try, and the rest is
    // reported from the request itself.
    if (m.text().startsWith("Failed to load resource:")) return;
    fel.push({ rad: `konsol: ${m.text()} (${m.location().url})`, var: "" });
  });
  context.on("weberror", (e) =>
    fel.push({
      rad: `ofångat fel: ${e.error().message} (${e.page()?.url()})`,
      var: "",
    }),
  );
  context.on("response", (r) => {
    if (r.status() >= 500) {
      const rad = `svar ${r.status()}: ${r.url()}`;
      fel.push({ rad, var: r.url(), femhundra: true });
    }
  });
  context.on("requestfailed", (r) =>
    fel.push({
      rad: `inget svar: ${r.failure()?.errorText} ${r.url()}`,
      var: r.url(),
    }),
  );
}

/** Leaves out the failed requests to addresses that are not ours. */
function egna(fel: Fel[], baseURL: string | undefined) {
  const egen = baseURL ? new URL(baseURL).host : "";
  return fel.filter((f) => !f.var || new URL(f.var).host === egen);
}

function kasta(fel: Fel[], tillatna: RegExp | null) {
  const otillatna = fel
    .filter(
      (f) =>
        !tillatna?.test(f.rad) &&
        (f.femhundra || !ALLTID_TILLATNA.some((t) => t.test(f.rad))),
    )
    .map((f) => f.rad);
  if (otillatna.length) {
    throw new Error(`Fel i webbläsaren (#772):\n${otillatna.join("\n")}`);
  }
}
