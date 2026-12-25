import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Download,
  type Locator,
  type Page,
} from "@playwright/test";

// #703: several photos per rabbit. Each flow has a G1274 rabbit no other spec uses; its photos and sale are taken away
// before and after, so the spec can run again on the same database. Pictures are one colour each, made here.
const RABBIT = {
  photos: "G1274-2252",
  sale: "G1274-2262",
  look: "G1274-2358",
  paper: "G1274-2363",
};
const BUYER_HERD = "G1500";
const PHONE = 375;
const WIDTHS = [1280, PHONE];
// a run by hand names its API container, as for mutation-kop-draktig-hona
const container = process.env.E2E_API_CONTAINER ?? "test-api";

type Colour = "red" | "green" | "blue";
type Photo = {
  id: string;
  first: boolean;
  allowed: boolean;
  photographer: string | null;
};

test.describe.configure({ timeout: 120_000 });

async function as(browser: Browser, state: string, width = 1280) {
  const context = await browser.newContext({
    storageState: `e2e/.auth/${state}.json`,
    viewport: { width, height: width === PHONE ? 812 : 900 },
  });
  const page = await context.newPage();
  // without it the admin pages ask for production
  await context.addCookies([
    { name: "sb_mode", value: "prod", url: test.info().project.use.baseURL! },
  ]);
  return { context, page };
}

/** JPEG files of one colour each, drawn by the browser. */
async function pictures(page: Page, ...colours: Colour[]) {
  const drawn = await page.evaluate((list) => {
    const hex = { red: "#c00000", green: "#00a000", blue: "#0000c0" };
    return list.map((colour) => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 600;
      const g = canvas.getContext("2d")!;
      g.fillStyle = hex[colour];
      g.fillRect(0, 0, 800, 600);
      return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
    });
  }, colours);
  return drawn.map((base64, i) => ({
    name: `${colours[i]}.jpg`,
    mimeType: "image/jpeg",
    buffer: Buffer.from(base64, "base64"),
  }));
}

/** Waits until the picture shows that colour. */
async function expectColour(img: Locator, colour: Colour) {
  await expect
    .poll(() =>
      img.evaluate((element: HTMLImageElement) => {
        if (!element.complete || !element.naturalWidth) return "not loaded";
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const g = canvas.getContext("2d")!;
        g.drawImage(element, 0, 0, 1, 1);
        const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
        const top = Math.max(r, gr, b);
        return top === r ? "red" : top === gr ? "green" : "blue";
      }),
    )
    .toBe(colour);
}

async function photosOf(
  request: APIRequestContext,
  number: string,
): Promise<Photo[]> {
  const response = await request.get(`/api/v2/individual/${number}/foton`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).photos;
}

async function upload(
  page: Page,
  number: string,
  colour: Colour,
  allowed = false,
) {
  const rabbit = await page.request.get(`/api/individual/${number}`);
  const [file] = await pictures(page, colour);
  const response = await page.request.post(
    `/api/v2/individual/${number}/foton`,
    {
      multipart: {
        file,
        id: randomUUID(),
        individual_id: String((await rabbit.json()).id),
        allowed: String(allowed),
        photographer: allowed ? "Testfotograf" : "",
      },
    },
  );
  expect(response.status()).toBe(201);
  return (await response.json()).id as string;
}

/** As admin: takes back a sale to the buyer and removes the rabbit's photos. */
async function reset(browser: Browser, number: string) {
  const { context } = await as(browser, "admin");
  const api = context.request;
  const history = await api.get(`/api/v2/individual/${number}/herd-tracking`);
  expect(history.ok()).toBeTruthy();
  for (const row of (await history.json()).rows) {
    if (row.voided_at || row.herd?.herd !== BUYER_HERD) continue;
    const voided = await api.post(`/api/v2/herd-tracking/${row.id}/void`, {
      data: { reason: "Testet återställer", operation_id: randomUUID() },
    });
    expect(voided.ok()).toBeTruthy();
  }
  for (const { id } of await photosOf(api, number))
    expect((await api.delete(`/api/v2/foton/${id}`)).status()).toBe(204);
  await context.close();
}

const section = (page: Page) => page.getByRole("region", { name: /^Bilder/ });
const large = (page: Page) =>
  section(page)
    .getByRole("button", { name: /^Förstora bilden/ })
    .getByRole("img");
const thumb = (page: Page, n: number) =>
  section(page).getByRole("button", { name: new RegExp(`^Visa bild ${n}\\b`) });

async function openRabbit(page: Page, number: string, photos: number) {
  await page.goto(`/stamboken/individ/${number}`);
  await expect(
    section(page).getByRole("heading", { name: `Bilder (${photos})` }),
  ).toBeVisible({ timeout: 60_000 });
}

/** Opens the large photo; a click before React has hydrated the button is lost. */
async function openViewer(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(async () => {
    await section(page)
      .getByRole("button", { name: /^Förstora bilden/ })
      .click();
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();
  return dialog;
}

/** #703: on a phone every button is at least 44 px high and nothing scrolls sideways. */
async function expectFitsPhone(page: Page, within: Locator) {
  const buttons = await within.getByRole("button").all();
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    const box = await button.boundingBox();
    expect(box!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

for (const width of WIDTHS) {
  test(`ägaren lägger till tre bilder, byter profilbild och tar bort en vid ${width} px`, async ({
    browser,
  }) => {
    const number = RABBIT.photos;
    await reset(browser, number);
    const { context, page } = await as(browser, "gk-owner", width);
    try {
      await page.goto(`/stamboken/individ/${number}`);
      const add = section(page).getByRole("button", {
        name: "Lägg till bilder",
      });
      await expect(add).toBeVisible({ timeout: 60_000 });
      await page
        .getByTestId("photo-files")
        .setInputFiles(await pictures(page, "red", "green", "blue"));
      const dialog = page.getByRole("dialog", { name: "Lägg till 3 bilder" });
      await dialog
        .getByRole("checkbox", { name: /^Föreningen får använda bilderna/ })
        .check();
      await dialog.getByLabel("Fotograf (om du vill)").fill("Testfotograf");
      await dialog.getByRole("button", { name: "Ladda upp" }).click();
      await expect(page.getByText("3 bilder är uppladdade.")).toBeVisible({
        timeout: 60_000,
      });

      await openRabbit(page, number, 3);
      await expectColour(large(page), "red");
      await thumb(page, 3).click();
      await expectColour(large(page), "blue");
      await section(page)
        .getByRole("button", { name: "Gör till profilbild" })
        .click();
      await expect(
        page.getByText("Bilden är nu kaninens profilbild."),
      ).toBeVisible();

      // the order is now blue, red, green: red goes
      await thumb(page, 2).click();
      await expectColour(large(page), "red");
      const viewer = await openViewer(page);
      if (width === PHONE) await expectFitsPhone(page, viewer);
      await viewer.getByRole("button", { name: "Ta bort bilden" }).click();
      if (width === PHONE) await expectFitsPhone(page, viewer);
      await viewer.getByRole("button", { name: "Ja, ta bort bilden" }).click();
      await expect(page.getByText("Bilden är borttagen.")).toBeVisible();

      await openRabbit(page, number, 2);
      await expectColour(large(page), "blue");
      await expect(thumb(page, 1)).toHaveAccessibleName(/Profilbild/);
      await expectColour(thumb(page, 1).locator("img"), "blue");
      await expectColour(thumb(page, 2).locator("img"), "green");
      expect(
        (await photosOf(page.request, number)).map((p) => [
          p.first,
          p.allowed,
          p.photographer,
        ]),
      ).toEqual([
        [true, true, "Testfotograf"],
        [false, true, "Testfotograf"],
      ]);
      // Beside the name: the public file, which only a stack with nginx serves (not CI's `next dev`)
      const header = `/uppladdningar/kaniner/${number}.jpg`;
      if ((await page.request.get(header)).ok())
        await expectColour(
          page
            .getByRole("button", { name: "Förstora bilden", exact: true })
            .getByRole("img"),
          "blue",
        );
      if (width === PHONE) await expectFitsPhone(page, section(page));
    } finally {
      await context.close();
      await reset(browser, number);
    }
  });
}

test("genbanksansvarig laddar ned en tillåten bild och uttaget står i loggen", async ({
  browser,
}) => {
  const number = RABBIT.photos;
  await reset(browser, number);
  const owner = await as(browser, "gk-owner");
  const manager = await as(browser, "gk-manager");
  const admin = await as(browser, "admin");
  try {
    const id = await upload(owner.page, number, "green", true);

    const { page } = manager;
    await page.goto("/stamboken/admin/bilder");
    const card = page
      .getByRole("listitem")
      .filter({ has: page.locator(`img[src*="${id}"]`) });
    await expect(card).toContainText(number, { timeout: 60_000 });
    await expect(card).toContainText("Foto: Testfotograf");
    await expectColour(card.getByRole("img"), "green");
    let download!: Download;
    // a click before React has hydrated the button is lost
    await expect(async () => {
      const event = page.waitForEvent("download", { timeout: 10_000 });
      await card.getByRole("button", { name: /^Ladda ned/ }).click();
      download = await event;
    }).toPass();
    expect(download.suggestedFilename()).toContain(number);
    expect(download.suggestedFilename()).toMatch(/\.jpg$/);
    const file = await readFile(await download.path());
    expect([...file.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

    const log = admin.page;
    await log.goto(
      "/stamboken/admin/system/audit?table=rabbit_photo&op=READ&changed_by=test-gk-manager",
    );
    const raw = log.getByRole("button", { name: "Visa rådata" });
    await expect(async () => {
      await log
        .getByRole("button", { name: /Uttag: en bild till föreningen/ })
        .first()
        .click();
      await expect(raw).toBeVisible({ timeout: 2000 });
    }).toPass();
    await raw.click();
    // the newest row is this run's photo
    await expect(log.locator("pre").filter({ hasText: id })).toBeVisible();
  } finally {
    await owner.context.close();
    await manager.context.close();
    await admin.context.close();
    await reset(browser, number);
  }
});

/** The sale dialog; a click before React has hydrated the button is lost. */
async function openSale(page: Page) {
  const dialog = page.getByRole("dialog", { name: /^Sälj / });
  await expect(async () => {
    await page.getByRole("button", { name: "Sälj eller flytta" }).click();
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();
  return dialog;
}

async function pickHerd(page: Page, dialog: Locator, herd: string) {
  await dialog.getByRole("combobox", { name: "Ny besättning" }).fill(herd);
  await page.getByRole("option", { name: new RegExp(`^${herd}\\b`) }).click();
}

for (const width of WIDTHS) {
  test(`bilderna följer med till en annan besättning vid ${width} px`, async ({
    browser,
  }) => {
    const number = RABBIT.sale;
    await reset(browser, number);
    const seller = await as(browser, "gk-owner", width);
    const buyer = await as(browser, "gk-empty", width);
    try {
      await upload(seller.page, number, "red");
      await upload(seller.page, number, "green", true);

      await openRabbit(seller.page, number, 2);
      const sale = await openSale(seller.page);
      await pickHerd(seller.page, sale, BUYER_HERD);
      await expect(
        sale.getByText(
          "Kaninens 2 bilder följer med till den nya ägaren. Ta bort dem du inte vill lämna över innan du säljer.",
        ),
      ).toBeVisible();
      await sale.getByRole("checkbox", { name: /^Jag har tagit del/ }).check();
      await sale.getByRole("button", { name: "Bekräfta försäljning" }).click();
      await expect(seller.page.getByText(/ är såld till /).first()).toBeVisible(
        { timeout: 30_000 },
      );

      const { page } = buyer;
      await openRabbit(page, number, 2);
      await expectColour(large(page), "red");
      const viewer = await openViewer(page);
      const tick = viewer.getByRole("checkbox", {
        name: /^Föreningen får använda bilderna/,
      });
      const remove = viewer.getByRole("button", { name: "Ta bort bilden" });
      await expect(remove).toBeVisible();
      await expect(tick).toHaveCount(0);
      await viewer.getByRole("button", { name: "Nästa" }).click();
      await expectColour(viewer.getByRole("img"), "green");
      // the seller's tick: the buyer may take it back, not give it
      await expect(
        viewer.getByRole("button", { name: "Ta bort krysset" }),
      ).toBeVisible();
      await expect(tick).toHaveCount(0);
      await viewer.getByRole("button", { name: "Förra" }).click();
      await expectColour(viewer.getByRole("img"), "red");
      await remove.click();
      await viewer.getByRole("button", { name: "Ja, ta bort bilden" }).click();
      await expect(page.getByText("Bilden är borttagen.")).toBeVisible();

      await openRabbit(page, number, 1);
      await expectColour(large(page), "green");
    } finally {
      await seller.context.close();
      await buyer.context.close();
      await reset(browser, number);
    }
  });
}

test("säljdialogen säger vad som händer med bilden för en köpare utanför och en medlem utan besättning", async ({
  browser,
}) => {
  const number = RABBIT.look;
  await reset(browser, number);
  const { context, page } = await as(browser, "gk-owner");
  try {
    await upload(page, number, "red");
    await openRabbit(page, number, 1);
    const sale = await openSale(page);
    await pickHerd(page, sale, "GX1");
    const outside =
      "Köparen får inte bilden. Den ligger kvar på kaninens sida i Stamboken.";
    const waits =
      "Bilden ligger kvar på kaninens sida i Stamboken. Startar köparen en besättning och kaninen flyttas dit följer den med.";
    // nothing until the kind of buyer is chosen
    await expect(sale.getByTestId("sell-buyer")).toBeVisible();
    await expect(sale.getByText(outside)).toHaveCount(0);
    await sale.getByRole("radio", { name: /såld utanför genbanken/ }).check();
    await expect(sale.getByText(outside)).toBeVisible();
    await sale.getByRole("radio", { name: "Medlem utan besättning" }).check();
    await expect(sale.getByText(waits)).toBeVisible();
    await expect(sale.getByText(outside)).toHaveCount(0);
  } finally {
    await context.close();
    await reset(browser, number);
  }
});

test("den som bara får titta ser bilderna utan knappar för att ändra", async ({
  browser,
}) => {
  const number = RABBIT.look;
  await reset(browser, number);
  const owner = await as(browser, "gk-owner");
  const looker = await as(browser, "gk-empty", PHONE);
  try {
    await upload(owner.page, number, "red", true);
    await upload(owner.page, number, "green");
    const { page } = looker;
    await openRabbit(page, number, 2);
    await expectColour(large(page), "red");
    await thumb(page, 2).click();
    await expectColour(large(page), "green");
    const changing =
      /^(Lägg till bilder|Gör till profilbild|Ta bort|Spara fotografen)/;
    await expect(
      section(page).getByRole("button", { name: changing }),
    ).toHaveCount(0);
    const viewer = await openViewer(page);
    for (const colour of ["green", "red"] as const) {
      await expectColour(viewer.getByRole("img"), colour);
      await expect(viewer.getByRole("button", { name: changing })).toHaveCount(
        0,
      );
      await expect(viewer.getByRole("checkbox")).toHaveCount(0);
      await viewer.getByRole("button", { name: "Förra" }).click();
    }
  } finally {
    await owner.context.close();
    await looker.context.close();
    await reset(browser, number);
  }
});

function paper(argument: { number: string } | { item: number }) {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify(argument)],
    {
      input: readFileSync(new URL("fixtures/pappersintyg.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

test("pappersintyget sist i raden går inte att ta bort", async ({
  browser,
}) => {
  test.skip(
    process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
    "Requires the CI test API",
  );
  const number = RABBIT.paper;
  await reset(browser, number);
  const { context, page } = await as(browser, "gk-owner");
  const { item } = paper({ number });
  try {
    await upload(page, number, "red");
    await openRabbit(page, number, 1);
    await section(page).getByRole("button", { name: "Visa intyget" }).click();
    await large(page).click();
    const viewer = page.getByRole("dialog", { name: "Intyg", exact: true });
    await expect(
      viewer.getByRole("img", { name: `Intyget för ${number}` }),
    ).toBeVisible();
    const change = viewer.getByRole("button", {
      name: /^(Ta bort bilden|Gör till profilbild)$/,
    });
    await expect(change).toHaveCount(0);
    // the photo beside it has the button
    await viewer.getByRole("button", { name: "Förra" }).click();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Ta bort bilden" }),
    ).toBeVisible();
  } finally {
    await context.close();
    paper({ item });
    await reset(browser, number);
  }
});
