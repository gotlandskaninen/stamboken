import { expect, test } from "../e2e-shared/test";

// The shared test's own check (#772): each test.fail() provokes one error and must fail on it.

const logga = (page: import("@playwright/test").Page) =>
  page.evaluate(() => console.error("prov: konsolfel"));
const trasig = async (page: import("@playwright/test").Page) => {
  await page.route("**/prov-500", (r) => r.fulfill({ status: 500 }));
  await page.evaluate(() => fetch("/prov-500"));
};

test("konsolfel fäller testet", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await logga(page);
});
test("ett 500-svar fäller testet", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await trasig(page);
});
test("ett undantag i adressens sökdel släpper inte ett 500-svar", async ({
  page,
}) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await page.route("**/prov-500**", (r) => r.fulfill({ status: 500 }));
  await page.evaluate(() => fetch("/prov-500?q=https://accounts.google.com/"));
});
test("ofångat fel i ett eget context fäller", async ({ browser, baseURL }) => {
  test.fail();
  const page = await (await browser.newContext({ baseURL })).newPage();
  await page.goto("/integritetspolicy");
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error("prov: ofångat");
    }),
  );
  await page.waitForTimeout(500);
});
test("en adress i sökdelen släpper inte ett ofångat fel", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy?q=)https://accounts.google.com/");
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error("prov: ofångat");
    }),
  );
  await page.waitForTimeout(500);
});
test("en adress i sökdelen släpper inte ett uteblivet svar", async ({
  page,
}) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await page.route("**/prov-bruten**", (r) => r.abort("connectionreset"));
  await page.evaluate(() =>
    fetch("/prov-bruten?q=)https://accounts.google.com/").catch(() => {}),
  );
});
test.describe(() => {
  test.use({ tillatnaFel: /prov-500/ });
  test("ett undantag utan status släpper inte ett 500-svar", async ({
    page,
  }) => {
    test.fail();
    await page.goto("/integritetspolicy");
    await trasig(page);
  });
});
// What a context reports after its test has ended belongs to no test: it is closed with it.
test.describe(() => {
  test.describe.configure({ mode: "serial" });
  let forsta: import("@playwright/test").Page;

  test("lämnar ett context öppet", async ({ browser, baseURL }) => {
    forsta = await (await browser.newContext({ baseURL })).newPage();
    await forsta.goto("/integritetspolicy");
  });

  test("får det inte med sig från testet före", () => {
    expect(forsta.isClosed()).toBe(true);
  });
});

test.describe(() => {
  let delad: import("@playwright/test").Page;
  test.beforeAll(async ({ browser }, workerInfo) => {
    const { baseURL } = workerInfo.project.use;
    delad = await (await browser.newContext({ baseURL })).newPage();
  });
  test.afterAll(() => delad.context().close());
  test("ett fel i ett delat context fäller testet som kör", async () => {
    test.fail();
    await delad.goto("/integritetspolicy");
    await logga(delad);
  });
});
test("en adress efter # släpper inte ett ofångat fel", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy#https://accounts.google.com/");
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error("prov: ofångat");
    }),
  );
  await page.waitForTimeout(500);
});
test.describe(() => {
  test.use({ tillatnaFel: /svar 500: \S+\/prov-500$/ });

  test("ett undantag släpper inte samma adress med sökdel", async ({
    page,
  }) => {
    test.fail();
    await page.goto("/integritetspolicy");
    await page.route("**/prov-500**", (r) => r.fulfill({ status: 500 }));
    await page.evaluate(() => fetch("/prov-500?v=2"));
  });
});

test.describe(() => {
  test.use({ tillatnaFel: /.*prov-500/ });
  test("ett undantag som börjar var som helst släpper inte ett 500-svar", async ({
    page,
  }) => {
    test.fail();
    await page.goto("/integritetspolicy");
    await trasig(page);
  });
});
test("404 fäller inte", async ({ page }) => {
  await page.goto("/integritetspolicy");
  await page.evaluate(() => fetch("/finns-inte-prov"));
});
test.describe(() => {
  test.use({ tillatnaFel: /prov: konsolfel|svar 500: \S+\/prov-500$/ });
  test("tillåtna fel fäller inte", async ({ page }) => {
    await page.goto("/integritetspolicy");
    await logga(page);
    await trasig(page);
  });
});
