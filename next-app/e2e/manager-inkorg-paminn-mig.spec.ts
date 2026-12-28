import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { test, expect, type Browser } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// "Påminn mig" (#743): the handler chooses the day a case comes back.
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

/** A case of the helper's own, and the name the helper is shown by. */
const taken = (): { id: number; subject: string; helper: string } =>
  JSON.parse(
    run(`
name = "${TEST_USERS.helper.username}"
helper = db.User.get((db.User.username == name) | (db.User.email == name))
subject = f"Påminn {uuid.uuid4().hex[:8]}"
item = db.InboxItem.create(kind="mail", genebank=db.Genebank.get(db.Genebank.name == "Gotlandskanin"),
    sender_address="avsandare@example.com", message="Hej!", received_at=inbox.now(), state="tagen",
    state_changed_at=inbox.now(), assigned_to=helper, assigned_at=inbox.now())
db.InboxEvent.create(item=item, kind="inkommen", at=inbox.now(), detail={"documents": 0, "subject": subject})
print(json.dumps({"id": item.id, "subject": subject, "helper": inbox.person_names([helper.id])[helper.id]}))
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

for (const width of [375, 1280]) {
  test(`a case waits until the day its handler chose, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const { id, subject, helper } = taken();
    const [mine, theirs] = [
      await signIn(browser, baseURL, TEST_USERS.helper, width),
      await signIn(browser, baseURL, TEST_USERS.manager, width),
    ];
    const pane = mine.getByRole("article");
    const remind = pane.getByRole("button", { name: "Påminn mig" });
    const week = pane.getByRole("button", { name: /^Om en vecka/ });
    await mine.goto(`/stamboken/inkorg?arende=${id}`);
    // a click does nothing until the page has loaded its scripts
    await expect(async () => {
      if (!(await week.isVisible())) await remind.click();
      await expect(week).toBeVisible({ timeout: 1000 });
    }).toPass();
    const { violations } = await new AxeBuilder({ page: mine })
      .include("article")
      .analyze();
    expect(violations).toEqual([]);
    await week.click();
    await expect(pane.getByText(/^Du blir påmind den /)).toBeVisible();
    await expect(remind).toHaveCount(0);

    const group = (name: string) =>
      mine
        .getByRole("region", { name })
        .getByRole("link")
        .filter({ hasText: subject });
    await mine.goto("/stamboken/inkorg?visa=vantar");
    await expect(group("Väntar")).toContainText("Du blir påmind den ");
    await theirs.goto(`/stamboken/inkorg?arende=${id}`);
    await expect(
      theirs.getByText(`${helper} följer upp ärendet den `),
    ).toBeVisible();
    await expect(
      theirs.getByRole("button", { name: "Påminn mig" }),
    ).toHaveCount(0);

    run(
      `db.InboxItem.update(follow_up_on=inbox.stockholm_day(inbox.now())).where(db.InboxItem.id == ${id}).execute()`,
    );
    await mine.goto("/stamboken/inkorg?visa=folj");
    await expect(group("Behöver följas upp")).toContainText(
      "Ärendet skulle följas upp i dag",
    );
    await group("Behöver följas upp").click();
    await expect(async () => {
      const remove = pane.getByRole("button", { name: "Ta bort påminnelsen" });
      if (await remove.isVisible()) await remove.click();
      await expect(remind).toBeVisible({ timeout: 1000 });
    }).toPass();

    run(
      `db.InboxItem.update(state="klar", closed_at=inbox.now()).where(db.InboxItem.id == ${id}).execute()`,
    );
    await mine.context().close();
    await theirs.context().close();
  });
}
