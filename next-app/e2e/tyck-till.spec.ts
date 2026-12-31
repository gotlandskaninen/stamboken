import { test, expect, type Locator, type Page } from "../e2e-shared/test";
import { loginAndSaveState } from "../e2e-shared/auth";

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

  test("on a phone nothing lies over Mer or the photo button", async ({
    page,
  }) => {
    await page.goto("/stamboken/individ/G1274-2113");
    const buttons = [
      page.getByRole("button", { name: "Mer", exact: true }),
      page.getByRole("button", { name: "Lägg till bilder" }),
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

// #748: the association answers to the address in the matrikel, else to the account's.
test.describe("Tyck till, adressen vi svarar till", () => {
  test.use({ storageState: LOGGED_OUT });
  const KEEPER = "test-keeper-matrikel@example.org"; // the account has another one
  for (const [role, address, changes] of [
    ["keeper", KEEPER, true],
    ["member", "test-member@test.local", true],
    ["manager", "test-gk-mgr@test.local", false], // no person in the matrikel
  ] as const)
    for (const width of [375, 1280])
      test(`${role}, ${width} px: the form and the receipt name the same address`, async ({
        page,
        context,
      }, info) => {
        await page.setViewportSize({ width, height: 740 });
        await loginAndSaveState(
          page,
          context,
          role,
          info.outputPath("state.json"),
        );
        await page.goto("/stamboken/profil");
        await page
          .getByRole("contentinfo")
          .getByRole("button", { name: "Tyck till" })
          .click();
        const line = dialog(page).getByText(`Vi mejlar dig på ${address}`);
        await expect(line).toBeVisible();
        const change = dialog(page).getByRole("link", { name: "Byt adress" });
        await expect(change).toHaveCount(changes ? 1 : 0);
        await noHorizontalScroll(page);
        if (changes) {
          const opened = context.waitForEvent("page");
          await change.click();
          const tab = await opened;
          await expect(tab.getByLabel("E-post", { exact: true })).toHaveValue(
            address,
          );
          await tab.close();
        }
        if (width === 1280) return; // an account may send five an hour
        await fillIn(page, "Något fungerar inte");
        await dialog(page).getByRole("button", { name: "Skicka" }).click();
        await expect(
          dialog(page).getByText(
            `Behöver vi svara skriver vi till ${address}.`,
          ),
        ).toBeVisible();
      });
});

// The preview's width over its height, from the JPEG itself.
const shapeOf = (img: Locator) =>
  img.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight);

// The colour of the JPEG where the window, `width` wide, has the point x, y.
const colorAt = (img: Locator, x: number, y: number, width: number) =>
  img.evaluate(
    (el: HTMLImageElement, at) => {
      const canvas = document.createElement("canvas");
      canvas.width = el.naturalWidth;
      canvas.height = el.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(el, 0, 0);
      const k = el.naturalWidth / at.width;
      return [...ctx.getImageData(at.x * k, at.y * k, 1, 1).data].slice(0, 3);
    },
    { x, y, width },
  );
const isMagenta = async (...at: Parameters<typeof colorAt>) => {
  const [r, g, b] = await colorAt(...at);
  return r > 240 && g < 20 && b > 240;
};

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
      await page.getByRole("button", { name: "Mer", exact: true }).click();
      await expect(item).toBeVisible({ timeout: 2000 });
    }).toPass();
    await item.click();
    await page
      .getByRole("group", { name: "Vet du köparens namn och adress?" })
      .getByRole("radio", { name: "Ja" })
      .check();
    await buyer(page).fill(NAME);
    await page.getByLabel(/^Gatuadress/).fill(ADDRESS);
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
    const herd = page.getByRole("combobox", { name: "Ny besättning" });
    await page.goto("/stamboken/individ/G1274-2113");
    await expect(async () => {
      await page.getByRole("button", { name: "Sälj eller flytta" }).click();
      await expect(herd).toBeVisible({ timeout: 2000 });
    }).toPass();
    await herd.fill("GX1");
    await page.getByRole("option", { name: /GX1/ }).first().click();
    await page
      .getByRole("radio", { name: "Nej, men köparen har e-post" })
      .check();
    await buyer(page).fill(NAME);
    await page.getByRole("textbox", { name: /^Gatuadress/ }).fill(ADDRESS);
    await page.getByRole("textbox", { name: /^Postnummer/ }).fill("623 55");
    await page.getByRole("textbox", { name: /^Postort/ }).fill("Teststad");
    await page
      .getByRole("textbox", { name: /^E-post/ })
      .fill("kopare@example.com");

    const copy = await pictureOfBuyer(page, "Köparens namn *");
    for (const typed of [
      NAME,
      "Teststad",
      "623 55", // also in the question under Postort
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

  // #673: what is on the page here is put there by the test.
  test.describe("Ta bild av sidan", () => {
    const VIEW = "Bild av det som syntes i fönstret";
    const MAGENTA = "rgb(255, 0, 255)";
    // In a zoomed window a click lands beside the button: the events go straight to it.
    async function openSheet(page: Page) {
      const opener = page
        .locator("p", { hasText: "Kommer du inte in?" })
        .getByRole("button", { name: "Tyck till" });
      await expect(async () => {
        await opener.dispatchEvent("click");
        await expect(dialog(page)).toBeVisible({ timeout: 2000 });
      }).toPass();
    }
    async function take(page: Page, button = "Ta bild av sidan") {
      await dialog(page)
        .getByRole("button", { name: button, exact: true })
        .dispatchEvent("click");
      // Done, with or without a picture: the button waits while it is taken.
      await expect(
        dialog(page).getByRole("button", { name: /^(Ta om bilden|Ta bild)/ }),
      ).toBeEnabled({ timeout: 20000 });
      const img = dialog(page).getByRole("img", { name: VIEW });
      await expect(img).toBeVisible();
      return img;
    }

    test.describe(() => {
      // The pictures that answer 500 are the test's own.
      test.use({ tillatnaFel: /svar 500: .*\/e2e-bild\// });

      test("a picture on the page that cannot be fetched does not stop it", async ({
        page,
      }) => {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"/>`;
        let shown = false;
        await page.route("**/e2e-bild/**", (route) => {
          const url = route.request().url();
          if (url.endsWith("/500")) return route.fulfill({ status: 500 });
          // Shown on the page, and gone when it is fetched for the copy.
          if (url.endsWith("/borta") && !shown) {
            shown = true;
            return route.fulfill({ contentType: "image/svg+xml", body: svg });
          }
          return route.fulfill({ status: 404 });
        });
        await page.goto("/stamboken-online");
        await openSheet(page);
        await page.evaluate(async () => {
          const add = (name: string, css = "", lazy = false) => {
            const img = new Image(60, 60);
            if (lazy) img.loading = "lazy";
            img.style.cssText = css;
            img.src = `/e2e-bild/${name}`;
            document.body.append(img);
            return new Promise((r) => (img.onload = img.onerror = r));
          };
          await Promise.all([add("500"), add("borta")]);
          void add("lat/500", "position:absolute;top:20000px", true);
        });
        await take(page);
      });

      // The error page of the second one fails the first copy: both keep their places in the next.
      for (const names of [["404"], ["404", "500"]])
        test(`missing pictures keep their places: ${names.join(" and ")}`, async ({
          page,
        }) => {
          await page.route("**/e2e-bild/*", (route) =>
            route.fulfill({ status: Number(route.request().url().slice(-3)) }),
          );
          await page.goto("/stamboken-online");
          await openSheet(page);
          await page.evaluate(
            async ({ color, names }) => {
              const card = document.createElement("div");
              card.style.cssText = "position:fixed;top:0;left:0;z-index:9999";
              for (const name of names) {
                const img = new Image();
                img.style.cssText = "display:block;width:60px;height:60px";
                img.src = `/e2e-bild/${name}`;
                card.append(img);
              }
              card.insertAdjacentHTML(
                "beforeend",
                `<div style="width:60px;height:60px;background:${color}"></div>`,
              );
              document.body.append(card);
              await Promise.all(
                [...card.querySelectorAll("img")].map(
                  (img) => new Promise((r) => (img.onerror = r)),
                ),
              );
            },
            { color: MAGENTA, names },
          );
          const img = await take(page);
          const below = names.length * 60;
          expect(await isMagenta(img, 30, below - 30, 375)).toBe(false);
          expect(await isMagenta(img, 30, below + 30, 375)).toBe(true);
        });
    });

    test("each picture on the page is itself, also in Ta om bilden", async ({
      page,
    }) => {
      await page.route("**/e2e-bild?*", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="${new URL(route.request().url()).searchParams.get("farg")}"/></svg>`,
        }),
      );
      await page.goto("/stamboken-online");
      await openSheet(page);
      await page.evaluate(() =>
        Promise.all(
          ["magenta", "lime", "blue"].map((color, i) => {
            const img = new Image(60, 60);
            img.style.cssText = `position:fixed;top:0;left:${i * 100}px;z-index:9999`;
            img.src = `/e2e-bild?farg=${color}`;
            document.body.append(img);
            return new Promise((r) => (img.onload = r));
          }),
        ),
      );
      for (const button of ["Ta bild av sidan", "Ta om bilden"]) {
        const img = await take(page, button);
        const magenta = [];
        for (const x of [30, 130, 230])
          magenta.push(await isMagenta(img, x, 30, 375));
        expect(magenta, button).toEqual([true, false, false]);
      }
    });

    // The copy's inline styles took the browser's own look from both (Chromium).
    test("an empty progress bar and an empty field do not look filled in", async ({
      page,
    }) => {
      await page.goto("/stamboken-online");
      await openSheet(page);
      await page.evaluate((color) => {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<style>.e2e-falt::placeholder { color: ${color}; opacity: 1; }</style>
          <div style="position:fixed;top:0;left:0;z-index:9999;background:#fff">
            <progress max="24" value="0" style="display:block;width:300px;height:60px"></progress>
            <input class="e2e-falt" placeholder="████" style="display:block;width:300px;height:60px;padding:0;border:0;font-size:60px;color:#000">
          </div>`,
        );
      }, MAGENTA);
      const img = await take(page);
      const bar = await colorAt(img, 150, 30, 375);
      expect(Math.min(...bar), `the bar is rgb(${bar})`).toBeGreaterThan(220);
      expect(await isMagenta(img, 20, 90, 375)).toBe(true);
    });

    // A size a little too small lets more words onto a line than the window has.
    test("text is as wide as in the window, also at a size with decimals", async ({
      page,
    }) => {
      await page.goto("/stamboken-online");
      await openSheet(page);
      const width = await page.evaluate((color) => {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div style="position:fixed;inset:0 0 auto 0;height:60px;z-index:9999;background:#fff;font-size:31.9px;line-height:60px;white-space:nowrap">
            <span id="e2e-rad" style="color:${color};background:${color}">Omkring 400 medlem</span>
          </div>`,
        );
        return document.querySelector("#e2e-rad")!.getBoundingClientRect()
          .width;
      }, MAGENTA);
      const img = await take(page);
      expect(await isMagenta(img, width - 4, 30, 375)).toBe(true);
      expect(await isMagenta(img, width + 3, 30, 375)).toBe(false);
    });

    // As the buttons of the tour's invitation on Min besättning.
    test("a row that just holds its buttons does not wrap", async ({
      page,
    }) => {
      await page.goto("/stamboken-online");
      await openSheet(page);
      await page.evaluate((color) => {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div style="position:fixed;top:0;left:0;z-index:9999;display:flex;flex-wrap:wrap">
            <div style="width:92.421875px;height:40px;background:#fff"></div>
            <div style="width:81.484375px;height:40px;background:${color}"></div>
          </div>`,
        );
      }, MAGENTA);
      const img = await take(page);
      expect(await isMagenta(img, 130, 20, 375)).toBe(true);
      expect(await isMagenta(img, 40, 60, 375)).toBe(false);
    });

    test("the row of a picture that is being taken has its text on one line", async ({
      page,
    }) => {
      await page.goto("/stamboken-online");
      await openSheet(page);
      // The picture is never finished.
      await page.evaluate(() => {
        HTMLImageElement.prototype.decode = () => new Promise(() => {});
      });
      await dialog(page)
        .getByRole("button", { name: "Ta bild av sidan" })
        .click();
      const text = dialog(page).getByText("Tar bild av sidan …");
      const { height } = (await text.boundingBox())!;
      expect(height).toBeLessThan(30);
    });

    // As the inbox's undo bar, in the case pane that scrolls.
    test("a fixed bar in a scrolled box is where the window has it", async ({
      page,
    }) => {
      await page.goto("/stamboken-online");
      await openSheet(page);
      await page.evaluate((color) => {
        const box = document.createElement("div");
        box.style.cssText =
          "position:absolute;top:0;left:0;width:200px;height:200px;overflow:auto;z-index:9999";
        box.innerHTML = `<div style="height:1000px"><div style="position:fixed;bottom:16px;left:50%;transform:translateX(-50%);width:100px;height:40px;background:${color}"></div></div>`;
        document.body.append(box);
        box.scrollTop = 300;
      }, MAGENTA);
      const img = await take(page);
      const middle = 740 - 16 - 20;
      expect(await isMagenta(img, 375 / 2, middle, 375)).toBe(true);
      expect(await isMagenta(img, 375 / 2, middle - 40, 375)).toBe(false);
    });

    test.describe("zoomed in with two fingers", () => {
      test.use({ isMobile: true, hasTouch: true });
      test("shows only the part of the window that was in view", async ({
        page,
      }) => {
        await page.goto("/stamboken-online");
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.synthesizePinchGesture", {
          x: 250,
          y: 500,
          scaleFactor: 2,
        });
        // Magenta exactly where the zoom shows the page: the upper half is fixed in
        // the window, the lower lies in the page.
        const seen = await page.evaluate((color) => {
          document.body.style.minHeight = "3000px";
          window.scrollTo(0, 600);
          const v = window.visualViewport!;
          const half = v.height / 2;
          for (const [position, top] of [
            ["fixed", v.offsetTop],
            ["absolute", window.scrollY + v.offsetTop + half],
          ]) {
            const mark = document.createElement("div");
            mark.style.cssText = `position:${position};z-index:9999;left:${v.offsetLeft}px;top:${top}px;width:${v.width}px;height:${half}px;background:${color}`;
            document.body.append(mark);
          }
          return { x: v.offsetLeft, y: v.offsetTop, w: v.width, h: v.height };
        }, MAGENTA);
        expect(seen.w).toBeLessThan(250);
        expect(Math.min(seen.x, seen.y)).toBeGreaterThan(20);
        await openSheet(page);
        // Zoomed out and the page scrolled in the sheet: the picture is of what was in view before it.
        await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
        await page.evaluate(() => window.scrollTo(0, 800));
        const img = await take(page);
        expect(await page.evaluate(() => window.scrollY)).toBe(800);
        expect(await shapeOf(img)).toBeCloseTo(seen.w / seen.h, 1);
        for (const [x, y] of [
          [4, 4],
          [seen.w - 4, 4],
          [4, seen.h - 4],
          [seen.w - 4, seen.h - 4],
        ])
          expect(await isMagenta(img, x, y, seen.w), `${x}, ${y}`).toBe(true);
      });
    });
  });
});
