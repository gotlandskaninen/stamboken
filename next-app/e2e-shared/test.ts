// `test` and `expect` for the specs (#772): a test fails when a page of its browser logged a console error, threw
// an uncaught error, or called our own address and got 500 or higher, or no answer. Contexts that a spec opens
// itself (browser.newContext, also in beforeAll) are watched too.
//
// An error belongs to the context it came from. The contexts a test opens are closed when it ends, and what they
// report after that is dropped. A context from beforeAll is judged in the test that is running.
//
// A test that provokes an error on purpose says so: test.use({ tillatnaFel: /inget svar: .*\/api\/x$/ }); several go
// in one with |. It is matched against the failing line without what follows ? or #. For a 500 or higher the match must
// name both the status and the path: /svar 503: \S+\/api\/x$/.
// One RegExp, not a list: Playwright reads a two-item list in test.use as [value, options].
import { test as base, type BrowserContext } from "@playwright/test";

export * from "@playwright/test";

// One line per exception, with its reason. Matched like tillatnaFel. None of them excuses a 500 from our own
// address: only the test's own tillatnaFel does.
const ALLTID_TILLATNA: RegExp[] = [
  // Google's sign-in button: a third party, and it has no client ID in the test stacks
  /https:\/\/accounts\.google\.com\/|\[GSI_LOGGER\]|gis is not defined/,
  // The test left the page before the answer came. Also hides the app's own aborts: telling them apart is not built.
  /^inget svar: net::ERR_ABORTED /,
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

type Fel = {
  rad: string; // what the error message shows
  nyckel: string; // the same without query strings and fragments: what an exception matches
  var: string;
  context: BrowserContext;
  femhundra?: boolean;
};
type Vakt = {
  fel: Fel[];
  oppnade: BrowserContext[];
  slutade: WeakSet<BrowserContext>;
};

export const test = base.extend<
  { tillatnaFel: RegExp | null; faller: void },
  { vakt: Vakt }
>({
  tillatnaFel: [null, { option: true }],
  vakt: [
    async ({ browser }, use, workerInfo) => {
      const baseURLs = workerInfo.project.use.baseURL;
      const vakt: Vakt = { fel: [], oppnade: [], slutade: new WeakSet() };
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        vakt.oppnade.push(context);
        lyssna(context, vakt.fel);
        return context;
      };
      await use(vakt);
      browser.newContext = newContext;
      // What arrived after the last test ended.
      kasta(egna(tag(vakt), baseURLs), null);
    },
    { scope: "worker", auto: true },
  ],
  faller: [
    async ({ vakt, tillatnaFel, baseURL }, use) => {
      // From a beforeAll, or late from a shared context: this test's tillatnaFel says nothing about them.
      const fore = tag(vakt);
      const forst = vakt.oppnade.length;
      await use();
      const testets = vakt.oppnade.splice(forst);
      await Promise.all(testets.map((context) => context.close()));
      const under = tag(vakt);
      for (const context of testets) vakt.slutade.add(context);
      kasta(egna(fore, baseURL), null);
      kasta(egna(under, baseURL), tillatnaFel);
    },
    { auto: true },
  ],
});

/** Empties the queue, without what came from a context whose test has ended. */
function tag({ fel, slutade }: Vakt) {
  return fel.splice(0).filter((f) => !slutade.has(f.context));
}

// The ? or # stays, so that an exception ending in $ does not match an address with a query.
const utanSok = (text: string) => text.replace(/(\/[^\s?#]*[?#])\S*/g, "$1");

/** `var` is the address of a failed request, and empty for what the page itself reported. */
function lyssna(context: BrowserContext, fel: Fel[]) {
  const lagg = (
    skriv: (u: (text: string) => string) => string,
    mer: { var: string; femhundra?: boolean },
  ) =>
    fel.push({
      rad: skriv((text) => text),
      nyckel: skriv(utanSok),
      context,
      ...mer,
    });
  context.on("console", (m) => {
    if (m.type() !== "error") return;
    // Chromium's own line for a failed request: a 4xx is part of what the tests try, and the rest is
    // reported from the request itself.
    if (m.text().startsWith("Failed to load resource:")) return;
    lagg((u) => `konsol: ${u(m.text())} (${u(m.location().url)})`, { var: "" });
  });
  context.on("weberror", (e) =>
    lagg(
      (u) =>
        `ofångat fel: ${u(e.error().message)} (${u(`${e.page()?.url()}`)})`,
      {
        var: "",
      },
    ),
  );
  context.on("response", (r) => {
    if (r.status() >= 500) {
      lagg((u) => `svar ${r.status()}: ${u(r.url())}`, {
        var: r.url(),
        femhundra: true,
      });
    }
  });
  context.on("requestfailed", (r) =>
    lagg((u) => `inget svar: ${r.failure()?.errorText} ${u(r.url())}`, {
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
    .filter(({ nyckel, var: url, femhundra }) => {
      if (!femhundra) {
        return (
          !tillatna?.test(nyckel) &&
          !ALLTID_TILLATNA.some((t) => t.test(nyckel))
        );
      }
      // It must name both: the same line with another status, or without the path, may not match.
      return !(
        tillatna?.test(nyckel) &&
        !tillatna.test(nyckel.replace(/\d{3}/, "000")) &&
        !tillatna.test(nyckel.replace(new URL(url).pathname, "/"))
      );
    })
    .map((f) => f.rad);
  if (otillatna.length) {
    throw new Error(`Fel i webbläsaren (#772):\n${otillatna.join("\n")}`);
  }
}
