import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { test, expect, type Browser, type Locator } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #409: a helper asks genbanksansvarig to look at a case, which stays with the helper. #410: who just opened a case
// that nobody has.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

const run = (code: string) =>
  execFileSync("docker", ["exec", "-i", container, "python3", "-"], {
    input: `
import json, uuid, utils.database as db
from utils import inbox
db.DATABASE.connect(reuse_if_open=True)
${code}`,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .at(-1)!; // the app logs to stdout too

/** A case of the helper's own, and the names the two are shown by. */
const taken = (): {
  id: number;
  subject: string;
  helper: string;
  manager: string;
} =>
  JSON.parse(
    run(`
who = lambda name: db.User.get((db.User.username == name) | (db.User.email == name))
helper, manager = who("${TEST_USERS.helper.username}"), who("${TEST_USERS.manager.username}")
subject = f"Fråga {uuid.uuid4().hex[:8]}"
item = db.InboxItem.create(kind="mail", genebank=db.Genebank.get(db.Genebank.name == "Gotlandskanin"),
    sender_address="avsandare@example.com", message="Hej!", received_at=inbox.now(), state="tagen",
    state_changed_at=inbox.now(), assigned_to=helper, assigned_at=inbox.now())
db.InboxEvent.create(item=item, kind="inkommen", at=inbox.now(), detail={"documents": 0, "subject": subject})
names = inbox.person_names([helper.id, manager.id])
print(json.dumps({"id": item.id, "subject": subject, "helper": names[helper.id], "manager": names[manager.id]}))
`),
  );

async function signIn(
  browser: Browser,
  baseURL: string | undefined,
  user: { username: string; password: string },
  width: number,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: 812 },
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", { data: user });
  expect(login.ok(), await login.text()).toBeTruthy();
  return context.newPage();
}

/** Writes in the form behind the button, which does nothing until the page has loaded its scripts. */
async function write(button: Locator, field: Locator, text: string) {
  await expect(async () => {
    if (await button.isVisible()) await button.click();
    await expect(field).toBeVisible({ timeout: 1000 });
  }).toPass();
  await field.fill(text);
}

for (const width of [375, 1280]) {
  test(`a colleague is asked to look at a case, and it waits for the answer, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const { id, subject, helper, manager } = taken();
    const [asker, asked] = [
      await signIn(browser, baseURL, TEST_USERS.helper, width),
      await signIn(browser, baseURL, TEST_USERS.manager, width),
    ];

    await asker.goto(`/stamboken/inkorg?arende=${id}`);
    await write(
      asker.getByRole("button", { name: "Be en kollega titta" }),
      asker.getByRole("textbox", { name: "Vad vill du fråga?" }),
      "Är det samma kanin?",
    );
    await asker.getByRole("radio", { name: "Ingen särskild person" }).check();
    await asker
      .getByRole("combobox", { name: "Vem ska titta?" })
      .selectOption({ label: manager });
    await asker.getByRole("button", { name: `Fråga ${manager}` }).click();
    await expect(
      asker.getByText(`Du har bett ${manager} titta. Inget svar än.`),
    ).toBeVisible();

    const row = asked.getByRole("link").filter({ hasText: subject });
    await asked.goto("/stamboken/inkorg");
    await expect(row).toContainText(`${helper} vill att du tittar`);
    await row.click();
    const answer = asked.getByRole("button", { name: `Svara ${helper}` });
    await expect(answer).toBeVisible();
    await expect(
      asked.getByText(`Ärendet ligger kvar hos ${helper}.`),
    ).toBeVisible();
    // read is not answered
    await asked.goto("/stamboken/inkorg");
    await expect(row).toContainText(`${helper} vill att du tittar`);
    await row.click();
    await write(
      answer,
      asked.getByRole("textbox", { name: `Svar till ${helper}` }),
      "Ja, det är det.",
    );
    const { violations } = await new AxeBuilder({ page: asked })
      .include("article")
      .analyze();
    expect(violations).toEqual([]);
    await asked.getByRole("button", { name: "Spara svaret" }).click();
    await expect(asked.getByText(`Du har svarat ${helper}:`)).toBeVisible();
    await expect(answer).toHaveCount(0);
    await asked.goto("/stamboken/inkorg");
    await expect(
      asked.getByRole("link").filter({ hasText: "vill att du tittar" }).filter({
        hasText: subject,
      }),
    ).toHaveCount(0);

    const mine = asker.getByRole("link").filter({ hasText: subject });
    await asker.goto("/stamboken/inkorg");
    await expect(mine).toContainText("En kollega har svarat dig");
    await mine.click();
    await expect(
      asker.locator("p", { hasText: `${manager} svarade:` }),
    ).toContainText("Ja, det är det.");
    await expect(asker.getByText(/Inget svar än/)).toHaveCount(0);

    run(
      `db.InboxItem.update(state="klar", closed_at=inbox.now()).where(db.InboxItem.id == ${id}).execute()`,
    );
    await asker.context().close();
    await asked.context().close();
  });
}

for (const width of [375, 1280]) {
  test(`a case that nobody has says who just opened it, until it is taken, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const { id, subject, manager } = taken();
    run(
      `db.InboxItem.update(state="ny", assigned_to=None, assigned_at=None).where(db.InboxItem.id == ${id}).execute()`,
    );
    const [one, other] = [
      await signIn(browser, baseURL, TEST_USERS.manager, width),
      await signIn(browser, baseURL, TEST_USERS.helper, width),
    ];
    const opened = `${manager} öppnade ärendet kl. `;
    await one.goto(`/stamboken/inkorg?arende=${id}`);
    await expect(one.getByRole("heading", { name: subject })).toBeVisible();
    await expect(
      one.getByRole("article").getByText(/öppnade ärendet kl/),
    ).toHaveCount(0); // one's own

    await other.goto("/stamboken/inkorg?visa=nya");
    const row = other.getByRole("link").filter({ hasText: subject });
    await expect(row).toContainText(opened);
    await other.goto(`/stamboken/inkorg/${id}`);
    await expect(other.getByText(opened)).toBeVisible();
    const axe = await new AxeBuilder({ page: other }).include("main").analyze();
    expect(axe.violations).toEqual([]);

    run(
      `db.InboxItem.update(state="tagen", assigned_to=db.InboxEvent.get(db.InboxEvent.item == ${id}, db.InboxEvent.kind == "oppnad").user).where(db.InboxItem.id == ${id}).execute()`,
    );
    await other.reload();
    await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(other.getByText(opened)).toHaveCount(0);

    run(
      `db.InboxItem.update(state="klar", closed_at=inbox.now()).where(db.InboxItem.id == ${id}).execute()`,
    );
    await one.context().close();
    await other.context().close();
  });
}
