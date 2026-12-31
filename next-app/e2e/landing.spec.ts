import { test, expect } from "../e2e-shared/test";

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 900 },
] as const;

test.describe("Landing page sections", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
  });

  test("hero section renders with headline, price and member links", async ({
    page,
  }) => {
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("Vi bevarar");
    await expect(h1).toContainText("gotlandskanin och mellerudskanin");

    const hero = page.locator(".landing-hero");
    await expect(hero.getByText(/200 kr om året/)).toBeVisible();
    for (const [name, href] of [
      ["Logga in", "/stamboken/min-besattning"],
      ["Annonser", "/annonser"], // the test stack has the ads on
      ["Kontakt", "/kontakt"],
    ]) {
      await expect(
        hero.getByRole("link", { name, exact: true }),
      ).toHaveAttribute("href", href);
    }

    await expect(
      page.getByRole("link", { name: /bli medlem/i }).first(),
    ).toBeVisible();
  });

  test("buttons show the focus ring on keyboard focus", async ({ page }) => {
    const join = page.locator('.landing-hero a[href="/bli-medlem"]');
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      if (await join.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(join).toBeFocused();
    await expect(join).toHaveCSS("outline-style", "solid");
  });

  test("the menu button shows the focus ring on phones", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const menu = page.getByRole("button", { name: "Meny" });
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      if (await menu.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(menu).toBeFocused();
    await expect(menu).toHaveCSS("outline-style", "solid");
  });

  test("mission section explains the gene bank and links on", async ({
    page,
  }) => {
    await expect(
      page.getByRole("heading", { level: 2, name: /Genbanken finns hemma/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Så fungerar genbanken/ }),
    ).toHaveAttribute("href", "/foreningen");
    await expect(
      page.getByRole("link", { name: /Köpa kanin/ }),
    ).toHaveAttribute("href", "/annonser");
  });

  test("member list links say where they lead", async ({ page }) => {
    await expect(
      page.getByRole("link", { name: "Läs mer om Annonser" }),
    ).toHaveAttribute("href", "/annonser");
    await expect(
      page.getByRole("link", { name: "Läs mer om Stamboken Online" }),
    ).toHaveAttribute("href", "/stamboken-online");
  });

  test("breeds section renders with both breeds", async ({ page }) => {
    await expect(
      page.getByRole("heading", { level: 2, name: /lantraskaninen\./ }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { name: "Gotlandskanin", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Mellerudskanin", exact: true }),
    ).toBeVisible();

    const cards = page.locator(".breed-cards");
    await expect(
      cards.getByRole("link", { name: /Gotlandskanin/ }),
    ).toHaveAttribute("href", "/gotlandskanin");
    await expect(
      cards.getByRole("link", { name: /Mellerudskanin/ }),
    ).toHaveAttribute("href", "/mellerudskanin");
    await expect(cards.getByText(/genbanksbesättningar/)).toHaveCount(2);
  });

  test("EU section renders with the badge and what the support covers", async ({
    page,
  }) => {
    const euSection = page.locator("#eu-stod");
    await expect(
      euSection.getByRole("heading", {
        name: /Föreningen Gotlandskaninen får stöd/,
      }),
    ).toBeVisible();
    await expect(euSection.getByText(/genbanksintyg/)).toBeVisible();
    await expect(
      euSection.getByRole("img", {
        name: "Medfinansieras av Europeiska unionen",
      }),
    ).toBeVisible();
  });

  test("membership section lists what a member gets and ends with the price", async ({
    page,
  }) => {
    await expect(
      page.getByRole("heading", { name: /bevarandet/ }),
    ).toBeVisible();
    const body = page.locator(".member-body");
    await expect(body.getByRole("listitem")).toHaveCount(3);
    await expect(body.getByText(/200 kr om året/)).toBeVisible();
    await expect(
      body.getByRole("link", { name: /Bli medlem/ }),
    ).toHaveAttribute("href", "/bli-medlem");
  });

  test("footer renders with EU logo and footer links", async ({ page }) => {
    const footer = page.locator("footer");
    await expect(footer).toBeVisible();

    await expect(
      footer.getByRole("img", {
        name: "Medfinansieras av Europeiska unionen",
      }),
    ).toBeVisible();
    await expect(
      footer.getByText("Föreningen Gotlandskaninen").first(),
    ).toBeVisible();
  });

  test("footer links to the privacy policy", async ({ page }) => {
    await page
      .locator("footer")
      .getByRole("link", { name: "Integritetspolicy" })
      .click();
    await expect(page).toHaveURL(/\/integritetspolicy$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Integritetspolicy" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Dina rättigheter" }),
    ).toBeVisible();
    // Open decisions are marked with <mark>; the policy must not ship with any.
    await expect(page.locator("mark")).toHaveCount(0);
  });
});

test("the short address /dataskydd leads to the privacy policy", async ({
  page,
}) => {
  await page.goto("/dataskydd");
  await expect(page).toHaveURL(/\/integritetspolicy$/);
});

test("the contact page's old address /styrelsen leads to /kontakt", async ({
  page,
}) => {
  await page.goto("/styrelsen");
  await expect(page).toHaveURL(/\/kontakt$/);
});

test("the first Tab offers a skip link that moves focus past the menu", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Hoppa till innehållet" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#innehall")).toBeFocused();
});

test("the contact page shows its photo on a desktop but not on a phone", async ({
  page,
  request,
}) => {
  // CI's CMS is empty; the page exists only where the content is seeded,
  // and the seeded page has a photo.
  const cms = await request.get(
    "/cms-api/pages?where[slug][equals]=kontakt&depth=1&limit=1",
  );
  expect(cms.ok()).toBe(true);
  const { docs } = await cms.json();
  expect(Array.isArray(docs)).toBe(true);
  test.skip(docs.length === 0, "CMS-sidan kontakt är inte seedad");
  const url = docs[0].featuredImage?.url;
  expect(typeof url === "string" && url.length > 0).toBe(true);
  const photoPath = new URL(url, "http://x").pathname;

  const fetched: string[] = [];
  page.on("request", (r) => fetched.push(new URL(r.url()).pathname));
  await page.setViewportSize({ width: 375, height: 812 });
  const res = await page.goto("/kontakt", { waitUntil: "networkidle" });
  expect(res?.ok()).toBe(true);
  const photo = page.locator("main header img");
  await expect(photo).toBeHidden();
  // A phone never downloads the hidden photo.
  expect(fetched).not.toContain(photoPath);

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(photo).toBeVisible();
  // The CMS photo itself has loaded, not only a box where it should be.
  await expect
    .poll(() =>
      photo.evaluate((img: HTMLImageElement) => ({
        // currentSrc is empty until the browser has picked a source.
        src: img.currentSrc ? new URL(img.currentSrc).pathname : "",
        loaded: img.complete && img.naturalWidth > 1,
      })),
    )
    .toEqual({ src: photoPath, loaded: true });
});

test.describe("Landing page CTA above fold", () => {
  for (const viewport of VIEWPORTS) {
    test(`Bli medlem visible above fold at ${viewport.name} (${viewport.width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto("/", { waitUntil: "networkidle" });

      // The hero's own button: the nav link is inside a closed drawer on phones.
      const cta = page
        .locator("main")
        .getByRole("link", { name: /bli medlem/i })
        .first();
      await expect(cta).toBeVisible();

      const box = await cta.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThan(viewport.height);
    });
  }
});

test.describe("Landing page viewport screenshots", () => {
  for (const viewport of VIEWPORTS) {
    test(`screenshot at ${viewport.name} (${viewport.width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto("/", { waitUntil: "networkidle" });

      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

      await page.screenshot({
        path: `e2e/screenshots/landing-${viewport.name}.png`,
        fullPage: true,
      });
    });
  }
});

test.describe("Landing page responsive", () => {
  test("links and buttons in the page body are at least 44px high on phones", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/", { waitUntil: "networkidle" });
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("main a, main button")]
        .map((e) => ({
          text: (e.textContent ?? "").trim().slice(0, 30),
          height: Math.round(
            Math.max(
              e.getBoundingClientRect().height,
              ...[...e.children].map((c) => c.getBoundingClientRect().height),
            ),
          ),
        }))
        .filter((x) => x.height > 0 && x.height < 44),
    );
    expect(small).toEqual([]);
  });

  // ADR-0010 375-px-kravet: no horizontal scroll at the mobile breakpoint. Regression
  // for the fixed-56px h2 that let "lantraskaninen." push the page to 428px.
  test("no horizontal overflow at mobile (375px)", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/", { waitUntil: "networkidle" });
    const widths = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(widths.scroll).toBe(widths.client);

    // Sections clip with overflow:hidden, so a too-wide grid track hides
    // content without scrolling: every section heading must end on-screen.
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll("main h2")]
        .filter((h) => h.getBoundingClientRect().right > window.innerWidth)
        .map((h) => h.textContent?.slice(0, 40)),
    );
    expect(clipped).toEqual([]);
  });
});

test.describe("Landing page accessibility", () => {
  test("heading hierarchy: single h1, logical h2 nesting", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const h1Elements = await page.getByRole("heading", { level: 1 }).all();
    expect(h1Elements).toHaveLength(1);

    // Sections: mission, breeds, membership, EU
    const h2Elements = await page.getByRole("heading", { level: 2 }).all();
    expect(h2Elements.length).toBeGreaterThanOrEqual(4);
  });

  test("all images have explicit alt attribute", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const images = await page.locator("img").all();
    for (const img of images) {
      const alt = await img.getAttribute("alt");
      // alt="" is valid for decorative images; null means missing attribute
      expect(
        alt !== null,
        `Image missing alt attribute: ${await img.getAttribute("src")}`,
      ).toBe(true);
    }
  });

  test("interactive elements are keyboard focusable", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    await page.keyboard.press("Tab");
    const focusedTag = await page.evaluate(() =>
      document.activeElement?.tagName.toLowerCase(),
    );
    expect(["a", "button", "input"]).toContain(focusedTag);
  });
});
