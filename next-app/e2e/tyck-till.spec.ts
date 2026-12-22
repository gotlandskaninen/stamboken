import { test, expect, type Locator, type Page } from "@playwright/test";

// Tyck till (docs/tyck-till.md). The API runs with TYCK_TILL_GITHUB=logg, a
// fake GitHub that always succeeds. Runs as the owner from the project's
// storageState; the logged-out tests clear it.
test.use({ viewport: { width: 375, height: 740 } });

const TITLE = "Tyck till om Stamboken";
const APP = "/stamboken/min-besattning";
const LOGGED_OUT = { cookies: [], origins: [] };

// The dialog takes the receipt's heading as its name once it is sent.
const dialog = (page: Page) =>
  page.getByRole("dialog", {
    name: new RegExp(`^(${TITLE}|Tack! Vi har fått din synpunkt\\.)$`),
  });

// The Next.js dev indicator sits over the footer at 375 px and takes the
// clicks (as in e2e/manual/screenshots.spec.ts); it never ships.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    });
  });
});

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

async function fillIn(
  page: Page,
  typ: "Något fungerar inte" | "Jag önskar något",
) {
  // The radio covers its label (a large tap target), so it takes the click.
  await dialog(page).getByRole("radio", { name: typ }).check();
  await dialog(page)
    .getByLabel("Beskriv med egna ord")
    .fill("Knappen gör inget när jag trycker på den.");
}

test.describe("Tyck till, inloggad", () => {
  test("opens from the account menu", async ({ page }) => {
    // The account button shows from 1280 px; below that the drawer holds it.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(APP);
    await page.getByRole("button", { name: /^Konto/ }).click();
    await page.getByRole("menuitem", { name: "Tyck till" }).click();
    await expect(dialog(page)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("opens from the mobile menu", async ({ page }) => {
    await page.goto(APP);
    // A click before React has hydrated the menu button is lost.
    await page.waitForFunction(() =>
      Object.keys(document.querySelector('[data-tour="menu"]') ?? {}).some(
        (k) => k.startsWith("__reactFiber"),
      ),
    );
    await page.getByRole("button", { name: /^Meny/ }).click();
    await page
      .getByRole("navigation", { name: "Mobilmeny" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
  });

  test("the tab at the edge opens it, and hides while pointing", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(APP);
    const tab = page.getByRole("button", { name: "Tyck till om sidan" });
    await tab.click();
    await expect(
      dialog(page).getByText("Vem får läsa det du skriver?"),
    ).toBeVisible();
    await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
    await expect(tab).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeVisible();
  });

  // #477: on a phone the floating tab covered buttons at the right edge.
  test("no floating tab on a phone, but one from 720 px", async ({ page }) => {
    await page.goto(APP);
    const tab = page.locator("[data-tour=tyck-till]");
    await expect(tab).toBeAttached();
    for (const width of [375, 719]) {
      await page.setViewportSize({ width, height: 740 });
      await expect(tab).toBeHidden();
    }
    for (const width of [720, 1280]) {
      await page.setViewportSize({ width, height: 740 });
      await expect(tab).toBeVisible();
    }
  });

  test("closing it gives focus to the menu button when the tab is hidden by then", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(APP);
    await page.getByRole("button", { name: "Tyck till om sidan" }).click();
    await expect(dialog(page)).toBeVisible();
    await page.setViewportSize({ width: 375, height: 740 });
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator("[data-tour=menu]")).toBeFocused();
  });

  test.describe("on a phone held sideways", () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });
    test("no floating tab, but Tyck till in the menu", async ({ page }) => {
      await page.goto(APP);
      await expect(page.locator("[data-tour=tyck-till]")).toBeAttached();
      await expect(page.locator("[data-tour=tyck-till]")).toBeHidden();
      await expect(page.locator("[data-tour=menu]")).toBeVisible();
    });
  });

  // From 1280 px the menu button is gone: hiding the tab too left the tour and focus without a target.
  test.describe("on a wide, low touch screen", () => {
    test.use({ viewport: { width: 1279, height: 480 }, hasTouch: true });
    test("either the tab or the menu button is there", async ({ page }) => {
      await page.goto(APP);
      const tab = page.locator("[data-tour=tyck-till]");
      const menu = page.locator("[data-tour=menu]");
      await expect(tab).toBeHidden();
      await expect(menu).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 480 });
      await expect(menu).toBeHidden();
      await expect(tab).toBeVisible();
    });
  });

  test("on a phone nothing lies over Fler åtgärder or the photo button", async ({
    page,
  }) => {
    await page.goto("/stamboken/individ/G1274-2113");
    const buttons = [
      page.getByRole("button", { name: "Fler åtgärder" }),
      page.getByRole("button", { name: "Ladda upp foto" }),
    ];
    for (const button of buttons) {
      await expect(button).toBeVisible();
      // The tab sat at 55 % of the height: put the button there.
      const covered = await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const y = r.top + r.height / 2;
        window.scrollBy(0, y - window.innerHeight * 0.55);
        const now = el.getBoundingClientRect();
        return [now.left + 2, now.right - 2].filter(
          (x) =>
            !el.contains(
              document.elementFromPoint(x, now.top + now.height / 2),
            ),
        ).length;
      });
      expect.soft(covered, String(button)).toBe(0);
    }
  });

  test("opens from the footer", async ({ page }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
  });

  test("an empty form gives two field errors and focus on the first", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText(
        "Välj om något inte fungerar eller om du önskar något.",
      ),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Skriv några ord om vad det gäller."),
    ).toBeVisible();
    await expect(dialog(page).getByLabel("Något fungerar inte")).toBeFocused();
  });

  test("points at the page, previews the picture and points again", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
    await expect(
      page.getByText("Tryck på det som är fel på sidan."),
    ).toBeVisible();
    await expect(dialog(page)).toBeHidden();

    // Opening from the footer scrolled the page down: bring the heading back into view.
    const target = page.locator("main h1, main h2").first();
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.mouse.click(box!.x + 8, box!.y + box!.height / 2);
    await expect(page.getByText(/Du har valt/)).toBeVisible();
    await page.getByRole("button", { name: "Använd" }).click();

    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole("img", { name: /Bild av sidan/ }),
    ).toBeVisible();
    await dialog(page).getByRole("button", { name: "Peka om" }).first().click();
    await expect(
      page.getByText("Tryck på det som är fel på sidan."),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole("img", { name: /Bild av sidan/ }),
    ).toBeVisible();
  });

  // #673: the stuck topbar is where it shows, not where it lies in the unscrolled copy.
  test("Ta bild av sidan keeps the stuck topbar at the top of a scrolled page", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
    // A page long enough to scroll, however far the herd has loaded.
    await page.evaluate(() => {
      document.querySelector("main")!.style.minHeight = "2000px";
      window.scrollTo(0, 600);
      const bar = document.querySelector("header")!;
      bar.style.background = "rgb(255, 0, 255)";
      bar.style.backdropFilter = "none";
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
    await dialog(page)
      .getByRole("button", { name: "Ta bild av sidan" })
      .click();
    const img = dialog(page).getByRole("img", {
      name: "Bild av det som syntes i fönstret",
    });
    // The whole page is copied: slower than the default wait on a busy machine.
    await expect(img).toBeVisible({ timeout: 20000 });
    expect(await isMagenta(img, 4, 4, 375)).toBe(true);
    await expect(
      dialog(page).getByRole("button", { name: "Ta om bilden" }),
    ).toBeEnabled();
    await dialog(page).getByRole("button", { name: "Ta bort bilden" }).click();
    await expect(img).toBeHidden();
  });

  test("a private submission says that only the association reads it", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Något fungerar inte");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText("Tack! Vi har fått din synpunkt."),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Bara föreningen kan läsa den."),
    ).toBeVisible();
  });

  test("a public submission links to the issue", async ({ page }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Jag önskar något");
    await dialog(page).getByRole("radio", { name: /^Alla/ }).check();
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByRole("link", { name: "Se ärendet" }),
    ).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/gotlandskaninen\/stamboken\/issues\/\d+$/,
    );
  });
});

// The preview's width over its height, from the JPEG itself.
const shapeOf = (img: Locator) =>
  img.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight);

// Whether the JPEG is magenta where the window, `width` wide, has the point x, y.
const isMagenta = (img: Locator, x: number, y: number, width: number) =>
  img.evaluate(
    (el: HTMLImageElement, at) => {
      const canvas = document.createElement("canvas");
      canvas.width = el.naturalWidth;
      canvas.height = el.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(el, 0, 0);
      const k = el.naturalWidth / at.width;
      const [r, g, b] = ctx.getImageData(at.x * k, at.y * k, 1, 1).data;
      return r > 240 && g < 20 && b > 240;
    },
    { x, y, width },
  );

// #537: a dialog lies over the page, keeps focus and closes on Escape.
test.describe("Tyck till, över en öppen dialog", () => {
  const NAME = "Test Köpare";
  const ADDRESS = "Påhittade gatan 1, 999 99 Teststad";
  const tab = (page: Page) =>
    page.getByRole("button", { name: "Tyck till om sidan" });
  const buyer = (page: Page) =>
    page.getByRole("textbox", { name: "Köparens namn" });

  // The dialog for a försäljningsbevis, with a made-up buyer typed in. Nothing is saved.
  async function openBevis(page: Page) {
    const item = page.getByRole("menuitem", {
      name: "Skriv ut försäljningsbevis",
    });
    await page.goto("/stamboken/individ/G1274-2113");
    // A click before React has hydrated the button is lost.
    await expect(async () => {
      await page.getByRole("button", { name: "Fler åtgärder" }).click();
      await expect(item).toBeVisible({ timeout: 2000 });
    }).toPass();
    await item.click();
    await page
      .getByRole("group", { name: "Vet du köparens namn och adress?" })
      .getByRole("radio", { name: "Ja" })
      .check();
    await buyer(page).fill(NAME);
    await page.getByLabel(/^Postadress/).fill(ADDRESS);
  }

  for (const width of [375, 1280])
    test(`${width} px: covers nothing, keeps what is typed, and Escape closes only Tyck till`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await openBevis(page);
      const covered = await page
        .locator(".MuiDialog-paper")
        .evaluate((paper) => {
          const tab = paper.querySelector("[data-tour=tyck-till]")!;
          const content = paper.querySelector(".MuiDialogContent-root")!;
          const t = tab.getBoundingClientRect();
          const end = content.getBoundingClientRect().bottom;
          return [...paper.querySelectorAll("button, input, a, label")]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              // what is scrolled out of view is not covered
              const bottom = content.contains(el)
                ? Math.min(r.bottom, end)
                : r.bottom;
              return (
                el !== tab &&
                r.right > t.left &&
                r.left < t.right &&
                bottom > Math.max(t.top, r.top) &&
                r.top < t.bottom
              );
            })
            .map((el) => el.textContent);
        });
      expect(covered).toEqual([]);

      await tab(page).focus(); // MUI takes focus back from what is outside the dialog
      await expect(tab(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog(page)).toBeVisible();
      await noHorizontalScroll(page);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await expect(tab(page)).toBeFocused();
      await expect(buyer(page)).toHaveValue(NAME);

      await tab(page).click();
      await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
      const cancel = page.getByRole("button", { name: "Avbryt", exact: true });
      await expect(cancel).toBeFocused();
      // Tab stays in the bar: the dialog's own buttons lie under the layer.
      for (const key of ["Shift+Tab", "Tab", "Tab"]) {
        await page.keyboard.press(key);
        await expect(cancel).toBeFocused();
      }
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await expect(buyer(page)).toHaveValue(NAME);
    });

  // Keeps the copy of the page, just before it is drawn.
  const keepCopy = (page: Page) =>
    page.addInitScript(() => {
      const { decode } = HTMLImageElement.prototype;
      HTMLImageElement.prototype.decode = function () {
        if (this.src.startsWith("data:image/svg+xml"))
          document.documentElement.dataset.copy = decodeURIComponent(this.src)
            .replace(/url\([^)]*\)/g, "")
            .replace(/ style="[^"]*"/g, "");
        return decode.call(this);
      };
    });
  // Points at the buyer's name in the open dialog and takes the picture; gives the copy.
  async function pictureOfBuyer(page: Page, name: string) {
    await tab(page).click();
    await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
    await buyer(page).scrollIntoViewIfNeeded();
    const box = (await buyer(page).boundingBox())!;
    await page.mouse.click(box.x + 8, box.y + box.height / 2);
    await expect(page.getByText(`Du har valt fältet ”${name}”.`)).toBeVisible();
    await page.getByRole("button", { name: "Använd" }).click();
    await expect(
      dialog(page).getByRole("img", { name: /Bild av sidan/ }),
    ).toBeVisible();
    return (await page.locator("html").getAttribute("data-copy"))!;
  }

  test("points in the dialog, and the picture shows the dialog without the buyer", async ({
    page,
  }) => {
    await keepCopy(page);
    await openBevis(page);
    const copy = await pictureOfBuyer(page, "Köparens namn");
    expect(copy).toContain("Vet du köparens namn och adress?");
    expect(copy).toContain('value="ifyllt"');
    expect(copy).not.toContain(NAME);
    expect(copy).not.toContain("Påhittade gatan");
    expect(copy).not.toContain("<main"); // the dialog alone, not the page behind it
    await expect(buyer(page)).toHaveValue(NAME);
  });

  test("the picture of a sale to a made-up buyer has neither name nor address", async ({
    page,
  }) => {
    await keepCopy(page);
    const item = page.getByRole("menuitem", { name: "Sälj individ" });
    await page.goto("/stamboken/individ/G1274-2113");
    await expect(async () => {
      await page.getByRole("button", { name: "Fler åtgärder" }).click();
      await expect(item).toBeVisible({ timeout: 2000 });
    }).toPass();
    await item.click();
    await page.getByRole("combobox", { name: "Ny besättning" }).fill("GX1");
    await page.getByRole("option", { name: /GX1/ }).first().click();
    await page
      .getByRole("radio", { name: "Nej, men köparen har e-post" })
      .check();
    await buyer(page).fill(NAME);
    await page.getByRole("textbox", { name: /^Ort/ }).fill("Teststad");
    await page.getByRole("textbox", { name: /^Postadress/ }).fill(ADDRESS);
    await page
      .getByRole("textbox", { name: /^E-post/ })
      .fill("kopare@example.com");

    const copy = await pictureOfBuyer(page, "Köparens namn *");
    for (const typed of [
      NAME,
      "Teststad",
      "Påhittade gatan",
      "kopare@example.com",
    ])
      expect(copy).not.toContain(typed);
    expect(copy).toContain(">dolt<"); // the summary's buyer herd, marked in the dialog
    expect(copy).toContain("Bekräfta försäljning");
    // Nothing is sold: the dialog is left open and the page reloaded.
  });

  // #673. The sheet is open while the picture is taken, with its own fields typed in.
  for (const width of [375, 1280])
    test(`${width} px: Ta bild av sidan shows the window, the dialog and the page behind it`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 740 });
      await keepCopy(page);
      await openBevis(page);
      // The page behind is scrolled, and the dialog gets a colour to find in the picture.
      const paper = await page.evaluate(() => {
        document.querySelector("main")!.style.minHeight = "2000px";
        window.scrollTo(0, 600);
        const el = document.querySelector<HTMLElement>(".MuiDialog-paper")!;
        el.style.background = "rgb(255, 0, 255)";
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top };
      });
      await tab(page).click();
      await dialog(page)
        .getByLabel("Beskriv med egna ord")
        .fill("Skrivet i Tyck till");
      await dialog(page)
        .getByRole("button", { name: "Ta bild av sidan" })
        .click();
      const img = dialog(page).getByRole("img", {
        name: "Bild av det som syntes i fönstret",
      });
      await expect(img).toBeVisible({ timeout: 20000 });
      const copy = (await page.locator("html").getAttribute("data-copy"))!;
      expect(copy).toContain("Vet du köparens namn och adress?");
      expect(copy).toContain("<main"); // the page behind the dialog
      expect(copy).toContain('value="ifyllt"');
      for (const unseen of [
        NAME,
        "Påhittade gatan",
        "Skrivet i Tyck till",
        TITLE,
      ])
        expect(copy).not.toContain(unseen);
      expect(await shapeOf(img)).toBeCloseTo(width / 740, 2);
      // Inside the paper's corner, where the window has it.
      expect(await isMagenta(img, paper.left + 8, paper.top + 8, width)).toBe(
        true,
      );
      if (paper.left > 16)
        expect(await isMagenta(img, paper.left - 8, paper.top + 8, width)).toBe(
          false,
        );
      await noHorizontalScroll(page);
    });
});

test.describe("Tyck till, utloggad", () => {
  test.use({ storageState: LOGGED_OUT });

  test("opens from the sign-in page", async ({ page }) => {
    await page.goto("/stamboken-online");
    await page
      .locator("p", { hasText: "Kommer du inte in?" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("opens from the verification page without a login", async ({ page }) => {
    await page.goto(
      "/stamboken/verifiera/00000000-0000-0000-0000-000000000000",
    );
    await page.getByRole("button", { name: "Tyck till", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByText("Vem får läsa det du skriver?"),
    ).toBeHidden();
  });

  test("the tab at the edge opens it on the public site", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Tyck till om sidan" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByLabel("Din e-postadress")).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("asks for an address and answers to it", async ({ page }) => {
    await page.goto("/stamboken-online");
    await page
      .locator("p", { hasText: "Kommer du inte in?" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Något fungerar inte");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(dialog(page).getByText(/Skriv en e-postadress/)).toBeVisible();
    await expect(dialog(page).getByLabel("Din e-postadress")).toBeFocused();
    await dialog(page).getByLabel("Din e-postadress").fill("anna@exempel.se");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText(
        "Behöver vi svara skriver vi till anna@exempel.se.",
      ),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Bara föreningen kan läsa den."),
    ).toBeVisible();
  });
});
