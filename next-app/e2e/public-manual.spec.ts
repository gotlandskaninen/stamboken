import { test, expect } from "../e2e-shared/test";

// The manual and the getting-started page are public: someone who cannot log
// in yet is exactly who needs them.

test("the whole manual renders with working anchors and screenshots", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken-online/manual/hela-manualen#logga-in");

  await expect(
    page.getByRole("heading", { level: 1, name: "Hela manualen" }),
  ).toBeVisible();
  await expect(page.locator("h3#logga-in")).toBeInViewport();
  // The coverage gate's route markers stay out of the page.
  await expect(page.getByText("route: /")).toHaveCount(0);

  const shot = page.getByRole("img", { name: "Inloggningssidan" });
  await shot.scrollIntoViewIfNeeded();
  await expect
    .poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // Tables that scroll sideways can be reached with the keyboard.
  const table = page.getByRole("region", { name: /^Tabell/ }).first();
  await expect(table).toHaveAttribute("tabindex", "0");

  // 375-px requirement (ADR-0010): wide tables scroll in their box.
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(375);
});

// The first page asks what the reader wants to do (#817).
for (const [width, height] of [
  [375, 812],
  [768, 1024],
  [1280, 900],
]) {
  test(`the questions lead to the answer and back, ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken-online/manual");
    const question = page.getByRole("link", { name: "Kaninen har dött" });
    const heading = page.getByRole("button", { name: "En av mina kaniner" });
    if (width < 640) {
      // the first headings are in sight, and their questions a tap away
      await expect(
        page.getByRole("button", { name: "Parning, kull och ungar" }),
      ).toBeInViewport();
      await expect(question).toBeHidden();
      await heading.click();
      await expect(heading).toHaveAttribute("aria-expanded", "true");
    } else await expect(heading).toBeHidden();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    await question.click();
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Rapportera en kanin som död");
    // its neighbours are at the end of the page
    await expect(
      page
        .getByRole("navigation", { name: "Fler frågor: En av mina kaniner" })
        .getByRole("link"),
    ).toHaveCount(4);

    // Both ways back find the same questions open.
    await page
      .getByRole("navigation", { name: "Tillbaka" })
      .getByRole("link", { name: "Alla frågor" })
      .click();
    await expect(title).toHaveText("Manual för Stamboken");
    await expect(question).toBeInViewport();
    await question.click();
    await expect(title).toHaveText("Rapportera en kanin som död");
    await page.goBack();
    await expect(title).toHaveText("Manual för Stamboken");
    await expect(question).toBeInViewport();
  });
}

test("both ways back open the heading the question was under", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken-online/manual");
  const heading = (name: string) => page.getByRole("button", { name });
  // "Köpa och sälja" leads to the same section, and another heading is opened last
  await heading("Intyg").click();
  await heading("Mina uppgifter").click();
  const question = page.getByRole("link", {
    name: "Skicka in intyg för en kanin som saknas",
  });
  await question.click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Ladda upp intyg");
  await expect(
    page.getByRole("navigation", { name: "Fler frågor: Intyg" }),
  ).toBeAttached();
  await page.goBack();
  await expect(heading("Intyg")).toHaveAttribute("aria-expanded", "true");
  await question.click();
  await expect(title).toHaveText("Ladda upp intyg");
  await page
    .getByRole("navigation", { name: "Tillbaka" })
    .getByRole("link")
    .click();
  await expect(heading("Intyg")).toHaveAttribute("aria-expanded", "true");
  await expect(heading("Köpa och sälja")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

test("a question leads to the tab that answers, and Tab goes on from there", async ({
  page,
}) => {
  await page.goto("/stamboken-online/manual");
  await page
    .getByRole("link", { name: "Hitta en kull som redan är registrerad" })
    .click();
  const tab = page.locator("p#kullar-och-parningar");
  await expect(tab).toBeInViewport();
  // the list at the top moves the keyboard along, not only the view
  await page
    .getByRole("navigation", { name: "På den här sidan" })
    .getByRole("link", { name: "Släktträd" })
    .press("Enter");
  await expect(page.locator("p#släktträd")).toBeInViewport();
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() =>
      Boolean(
        document
          .getElementById("släktträd")!
          .compareDocumentPosition(document.activeElement!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ),
  ).toBe(true);
});

for (const width of [375, 1280]) {
  test(`the search answers in the member's own words, ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    const sent: string[] = [];
    page.on("request", (r) => sent.push(decodeURIComponent(r.url())));
    await page.goto("/stamboken-online/manual");
    const field = page.getByRole("searchbox", { name: "Sök i manualen" });
    await field.fill("kaninen är avliden");
    const answers = page.getByRole("main").getByRole("listitem");
    const answer = answers.filter({ hasText: "Rapportera en kanin som död" });
    await expect(answer).toBeVisible();
    await expect(page.getByRole("status")).toHaveText(/^\d svar$/);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    // nothing that was typed leaves the browser
    expect(sent.filter((url) => url.includes("avliden"))).toEqual([]);

    // Enter goes to the first answer; back finds the same search again.
    await field.press("Enter");
    await expect(answers.first().getByRole("link")).toBeFocused();
    await answer.getByRole("link").click();
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Rapportera en kanin som död");
    await page.goBack();
    await expect(field).toHaveValue("kaninen är avliden");
    await expect(answer).toBeVisible();

    // An emptied field does not come back: the page reads this when it opens.
    await field.fill("");
    expect(
      await page.evaluate(() => window.history.state?.manualSearch),
    ).toBeFalsy();

    // No answer, or an empty field: the questions are there.
    await field.fill("xyzzy".repeat(20));
    await expect(page.getByRole("status")).toContainText("Inget svar på");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const questions = page.locator("#fragor-logga-in");
    await expect(questions).toBeVisible();
    await field.fill("");
    await expect(page.getByRole("status")).toBeEmpty();
    await expect(questions).toBeVisible();
  });
}

test("an answer opens at its paragraph, far down the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken-online/manual");
  await page.getByRole("searchbox").fill("slippa mejl med notiser");
  await page
    .getByRole("main")
    .getByRole("link", { name: "Uppdatera din profil" })
    .click();
  await expect(
    page.getByRole("listitem").filter({
      hasText: "Skicka notiser per e-post en gång om dagen",
    }),
  ).toBeInViewport();
});

test("what is typed before the page is ready is searched for", async ({
  page,
}) => {
  let ready = () => {};
  const typed = new Promise<void>((resolve) => (ready = resolve));
  await page.route("**/*.js*", async (route) => {
    await typed;
    await route.continue();
  });
  await page.goto("/stamboken-online/manual", { waitUntil: "commit" });
  await page.getByRole("searchbox").fill("avliden");
  await page.getByRole("searchbox").press("Enter");
  ready();
  await expect(
    page.getByRole("link", { name: "Rapportera en kanin som död" }),
  ).toBeVisible();
});

test.describe(() => {
  // The test breaks the fetch of the search text itself.
  test.use({
    tillatnaFel: /inget svar: net::ERR_FAILED \S+\/manual\/sokindex$/,
  });
  test("without its text the search says so and the questions stay", async ({
    page,
  }) => {
    await page.route("**/manual/sokindex", (route) => route.abort());
    await page.goto("/stamboken-online/manual");
    await page.getByRole("searchbox").fill("död");
    await expect(page.getByRole("status")).toContainText(
      "Sökningen fungerar inte just nu.",
    );
    await expect(page.locator("#fragor-logga-in")).toBeVisible();
  });
});

test("an old link to a section leads to its page", async ({ page }) => {
  const title = page.getByRole("heading", { level: 1 });
  await page.goto("/stamboken-online/manual#rapportera-en-kanin-som-död");
  await expect(title).toHaveText("Rapportera en kanin som död");
  // a sub-heading, percent-encoded as in a mail
  await page.goto("/stamboken-online/manual#logga-in-med-kod");
  await expect(title).toHaveText("Logga in");
  await expect(page.locator("h2#logga-in-med-kod")).toBeInViewport();
  await page.goto(
    `/stamboken-online/manual#${encodeURIComponent("årsrapport")}`,
  );
  await expect(title).toHaveText("Årsrapport");
  // a film
  await page.goto("/stamboken-online/manual#film-forbered-arsrapporten");
  await expect(title).toHaveText("Årsrapport för en besättning");
  // a part of the manual, or nonsense, stays on the first page
  for (const hash of ["del-1--uppfödare", "finns-inte", "%E0%A4%A"]) {
    await page.goto("about:blank");
    await page.goto(`/stamboken-online/manual#${hash}`);
    await expect(title).toHaveText("Manual för Stamboken");
  }
});

test("getting started links to sections of the manual", async ({ page }) => {
  const title = page.getByRole("heading", { level: 1 });
  for (const [link, section] of [
    ["Logga in steg för steg", "Logga in"],
    ["Om testmiljön", "Testmiljön och riktiga stamboken"],
    ["Registrera en kull steg för steg", "Registrera en kull"],
  ]) {
    await page.goto("/stamboken-online/kom-igang");
    await page.getByRole("link", { name: link }).click();
    await expect(title).toHaveText(section);
  }
});

test("the answers in the table of error messages fit a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken-online/manual/felmeddelanden-och-vad-de-betyder");
  const answer = page.getByRole("article").locator("td:nth-of-type(3)").first();
  await answer.scrollIntoViewIfNeeded();
  const box = (await answer.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
});

const SECTION = "/stamboken-online/manual/logga-in";

for (const [width, height] of [
  [375, 812],
  [768, 1024],
  [1280, 900],
]) {
  test(`a section has its own page, ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(SECTION);
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Logga in");
    await expect(page).toHaveTitle(/^Logga in – Manual för Stamboken/);
    const shot = page.getByRole("img", { name: "Inloggningssidan" });
    await shot.scrollIntoViewIfNeeded();
    await expect
      .poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    // A link to another section leads to that section's page …
    await page
      .getByRole("article")
      .getByRole("link", { name: "Lägg till en familjemedlem eller skötare" })
      .first()
      .click();
    await expect(title).toHaveText("Lägg till en familjemedlem eller skötare");

    // … and the way back is in reach from the bottom of it.
    await page.getByText("Fick du inte svar?").scrollIntoViewIfNeeded();
    const back = page
      .getByRole("navigation", { name: "Tillbaka" })
      .getByRole("link");
    await expect(back).toBeInViewport();
    await back.click();
    await expect(title).toHaveText("Manual för Stamboken");
    await expect(
      page.getByRole("link", { name: "Låta någon annan sköta kaninerna" }),
    ).toBeInViewport();
  });

  test(`a link into a section shows its heading below the bar, ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${SECTION}#logga-in-med-kod`);
    const heading = page.locator("h2#logga-in-med-kod");
    await expect(heading).toBeInViewport();
    const bar = page.getByRole("navigation", {
      name: "Tillbaka",
    });
    await expect
      .poll(async () => {
        const [h, b] = [await heading.boundingBox(), await bar.boundingBox()];
        return h!.y - (b!.y + b!.height);
      })
      .toBeGreaterThanOrEqual(0);
  });
}

test("a printed section is only the section", async ({ page }) => {
  await page.goto(SECTION);
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await page.getByRole("button", { name: "Skriv ut avsnittet" }).click();
  await expect(page.locator("body[data-printed]")).toBeAttached();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("article")).toBeVisible();
  for (const role of ["banner", "contentinfo", "navigation", "button"] as const)
    await expect(page.getByRole(role)).toHaveCount(0);
  await expect(page.getByText("Fick du inte svar?")).toBeHidden();
});

test("a section that does not exist is a 404", async ({ page }) => {
  const response = await page.goto("/stamboken-online/manual/finns-inte");
  expect(response?.status()).toBe(404);
});

test("getting started lists the steps", async ({ page }) => {
  await page.goto("/stamboken-online/kom-igang");

  await expect(
    page.getByRole("heading", { level: 1, name: "Kom igång med Stamboken" }),
  ).toBeVisible();
  await expect(page.locator("main ol > li")).toHaveCount(5);

  await expect(
    page.getByRole("link", { name: "projekttavlan för Stamboken" }),
  ).toHaveAttribute(
    "href",
    "https://github.com/orgs/gotlandskaninen/projects/1/views/3",
  );
});

test("the sign-in page points new users to getting started", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");
  await page.getByRole("link", { name: "Kom igång →" }).click();
  await expect(page).toHaveURL(/\/stamboken-online\/kom-igang$/);
});
