import { test, expect } from "@playwright/test";
import { showAllStatuses } from "../e2e-shared/explorer";

// Auth is handled by storageState (gk-owner) set in playwright.config.ts.
// No mock setup needed — tests run against the real API + seed data.

test.describe("Rabbit Explorer — /alla-kaniner", () => {
  test("page loads with seed data", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    const grid = page.locator(".MuiDataGrid-root");
    await expect(grid).toBeVisible({ timeout: 15000 });
    const rows = page.locator(".MuiDataGrid-row");
    await expect(rows.first()).toBeVisible({ timeout: 10000 });
  });

  test("column headers are visible", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    const visibleHeaders = [
      "Individnummer",
      "Namn",
      "Kön",
      "Födelsedatum",
      "Status",
      "Besättning",
      "Kullstorlek",
      "Mor",
      "Far",
    ];
    for (const header of visibleHeaders) {
      await expect(
        page.locator(`.MuiDataGrid-columnHeader:has-text("${header}")`),
      ).toBeVisible();
    }

    // Färg column may require horizontal scroll
    const scroller = page.locator(".MuiDataGrid-virtualScroller");
    await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(
      page.locator('.MuiDataGrid-columnHeader:has-text("Färg")'),
    ).toBeVisible({ timeout: 5000 });
  });

  test("pagination works at pageSize 25", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    await showAllStatuses(page);

    // Switch to 25 rows per page — use combobox role to avoid strict mode violation
    const pageSizeSelect = page.getByRole("combobox", {
      name: /rader per sida/i,
    });
    await pageSizeSelect.click();
    await page.getByRole("option", { name: "25" }).click();

    // Pagination display uses em-dash (–) and Swedish locale
    const paginationDisplay = page.locator(".MuiTablePagination-displayedRows");
    await expect(paginationDisplay).toContainText(/1–25/);

    // Go to page 2 — seed has >25 GK individuals so next page exists
    const nextButton = page.getByRole("button", { name: /nästa sida/i });
    await expect(nextButton).toBeEnabled();
    await nextButton.click();

    // Page 2 should show a different range (not 1–25)
    await expect(paginationDisplay).not.toContainText(/1–25/);
  });

  test("search filters by name", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Search for a known seed individual (inactive, so status Alla first)
    await showAllStatuses(page);
    const searchField = page.getByPlaceholder(/Sök/);
    await searchField.fill("Visby Viking");

    // Wait for debounce + filtered response — check the row text content
    await expect(page.locator(".MuiDataGrid-row").first()).toContainText(
      "Visby Viking",
      { timeout: 10000 },
    );
  });

  test("sort by column header changes order", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Default sort is birth date desc. One click sorts by name asc. The rows
    // are compared with the sorted response, not with the rows before: the
    // newest rabbit can also be the first by name (inlasningsko.spec.ts).
    const header = page.locator('.MuiDataGrid-columnHeader:has-text("Namn")');
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/api/individuals") &&
          r.url().includes("sort=name&order=asc"),
      ),
      header.click(),
    ]);
    const { items } = await response.json();
    // Two seed rabbits, Dimma the younger: newest first gives the other order.
    expect(
      items
        .map((item: { name: string }) => item.name)
        .filter((name: string) => /^Visby (Blixt|Dimma)$/.test(name)),
    ).toEqual(["Visby Blixt", "Visby Dimma"]);
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const numberCells = page.locator('.MuiDataGrid-cell[data-field="number"]');
    for (let i = 0; i < 3; i++) {
      await expect(numberCells.nth(i)).toHaveText(items[i].number);
    }
  });

  test("opens on Gotlandskanin, Aktiv and newest first", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    const buttons = page.locator('button[title="Genbank"]');
    await expect(buttons).toHaveText([
      "Gotlandskanin",
      "Mellerudskanin",
      "Alla",
    ]);
    await expect(buttons.first()).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator(".MuiFormControl-root", { hasText: "Status" }),
    ).toContainText("Aktiv");

    const statusCells = page.locator('.MuiDataGrid-cell[data-field="status"]');
    const count = await statusCells.count();
    for (let i = 0; i < Math.min(count, 5); i++) {
      await expect(statusCells.nth(i)).toContainText("Aktiv");
    }
    const dates = await page
      .locator('.MuiDataGrid-cell[data-field="birth_date"]')
      .allTextContents();
    expect(dates.length).toBeGreaterThan(1);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  test("status filter shows only inactive individuals", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Open the Status select
    await page
      .locator(".MuiFormControl-root", { hasText: "Status" })
      .locator(".MuiSelect-select")
      .click();
    // Wait for the filtered response: until it arrives the table shows
    // skeleton rows, which are .MuiDataGrid-row too.
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/api/individuals") &&
          r.url().includes("status=inactive"),
      ),
      page.getByRole("option", { name: "Inaktiv", exact: true }).click(),
    ]);

    await page.locator(".MuiDataGrid-row").first().waitFor({ timeout: 10000 });
    const statusCells = page.locator('.MuiDataGrid-cell[data-field="status"]');
    const count = await statusCells.count();
    for (let i = 0; i < Math.min(count, 3); i++) {
      await expect(statusCells.nth(i)).toContainText("Inaktiv");
    }
  });

  test("sex filter shows only female individuals", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Open the Kön select
    await page
      .locator(".MuiFormControl-root", { hasText: "Kön" })
      .locator(".MuiSelect-select")
      .click();
    // Wait for the filtered response: until it arrives the table shows
    // skeleton rows, which are .MuiDataGrid-row too.
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/api/individuals") &&
          r.url().includes("sex=female"),
      ),
      page.getByRole("option", { name: "Hona" }).click(),
    ]);

    // After filtering, visible sex cells should show "Hona", never "Hane"
    await page.locator(".MuiDataGrid-row").first().waitFor({ timeout: 5000 });
    const sexCells = page.locator('.MuiDataGrid-cell[data-field="sex"]');
    const count = await sexCells.count();
    for (let i = 0; i < Math.min(count, 5); i++) {
      await expect(sexCells.nth(i)).toContainText("Hona");
    }
  });

  test("column visibility toggle opens panel with checkboxes", async ({
    page,
  }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Open column selector toolbar button (localeText: toolbarColumnsLabel = "Välj kolumner")
    await page.getByRole("button", { name: "Välj kolumner" }).click();

    // Panel should list columns
    await expect(
      page.getByRole("checkbox", { name: "Individnummer" }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: "Kullstorlek 6v" }),
    ).toBeVisible();
    await expect(page.getByText("Visa/dölj alla")).toBeVisible();
  });

  test("row click navigates to individual page", async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/stamboken/alla-kaniner");
    const firstRow = page.locator(".MuiDataGrid-row").first();
    await expect(firstRow).toBeVisible({ timeout: 15000 });

    const numberCell = firstRow.locator(
      '.MuiDataGrid-cell[data-field="number"]',
    );
    await expect(numberCell).toHaveText(/\d/); // a rabbit, not a skeleton row (#21)
    const number = await numberCell.textContent();

    await firstRow.click();
    await page.waitForURL(/\/stamboken\/individ\//, {
      timeout: 30000,
      waitUntil: "commit",
    });
    expect(page.url()).toContain(`/individ/${number}`);
  });

  test("empty search shows no-rows message", async ({ page }) => {
    await page.goto("/stamboken/alla-kaniner");
    await expect(page.locator(".MuiDataGrid-row").first()).toBeVisible({
      timeout: 15000,
    });

    // Search for a string that matches nothing in seed data
    const searchField = page.getByPlaceholder(/Sök/);
    await searchField.fill("XYZNOTEXISTENTRABBIT99999");

    await expect(
      page.getByRole("grid").getByText("Inga kaniner hittades"),
    ).toBeVisible({
      timeout: 5000,
    });
  });
});
