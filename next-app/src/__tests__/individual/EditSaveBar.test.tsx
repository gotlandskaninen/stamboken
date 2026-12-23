import React from "react";
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import i18n from "i18next";
import { EditSaveBar } from "@/components/individual/EditSaveBar";

const theme = createTheme();

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("sv");
});

describe("EditSaveBar", () => {
  it("visar Avbryt som text utan ram (docs/design/knappar.md)", () => {
    render(
      <EditSaveBar
        isDirty={false}
        isSaving={false}
        onSave={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Avbryt" }).className).toContain(
      "MuiButton-text",
    );
  });

  it("shows the row with Spara disabled before anything is changed", () => {
    const onCancel = vi.fn();
    renderWithTheme(
      <EditSaveBar
        isDirty={false}
        isSaving={false}
        onSave={() => {}}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Inga ändringar än");
    expect(
      (screen.getByRole("button", { name: "Spara" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  // The same live region stays mounted, so a screen reader hears the new text.
  it("changes the text of the same status region", () => {
    const bar = (isDirty: boolean) => (
      <ThemeProvider theme={theme}>
        <EditSaveBar
          isDirty={isDirty}
          isSaving={false}
          onSave={() => {}}
          onCancel={() => {}}
        />
      </ThemeProvider>
    );
    const { rerender } = render(bar(false));
    const status = screen.getByRole("status");
    rerender(bar(true));
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("Ändringar som inte är sparade");
    expect(
      (screen.getByRole("button", { name: "Spara" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("shows save and cancel buttons when dirty", () => {
    renderWithTheme(
      <EditSaveBar
        isDirty={true}
        isSaving={false}
        onSave={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("Spara")).toBeDefined();
    expect(screen.getByText("Avbryt")).toBeDefined();
  });

  it("calls onSave when save is clicked", () => {
    const onSave = vi.fn();
    renderWithTheme(
      <EditSaveBar
        isDirty={true}
        isSaving={false}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("Spara"));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("disables save button when saving", () => {
    renderWithTheme(
      <EditSaveBar
        isDirty={true}
        isSaving={true}
        onSave={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("Sparar...")).toBeDefined();
  });

  // The draft notice and the tour tell the user to press these buttons by name (#676).
  it.each([
    ["sv", "Inga ändringar än"],
    ["en", "No changes yet"],
    ["de", "Noch keine Änderungen"],
  ])(
    "knapparna heter som anvisningarna säger (%s)",
    async (language, noChanges) => {
      await i18n.changeLanguage(language);
      renderWithTheme(
        <EditSaveBar
          isDirty={false}
          isSaving={false}
          onSave={() => {}}
          onCancel={() => {}}
        />,
      );
      const [cancel, save] = screen
        .getAllByRole("button")
        .map((button) => button.textContent);
      expect(i18n.t("individual.edit.draftNotice")).toContain(cancel);
      expect(i18n.t("individual.edit.draftNotice")).toContain(save);
      expect(i18n.t("tour.steps.redigera.text")).toContain(save);
      expect(i18n.t("tour.steps.redigera.text")).toContain(
        i18n.t("individual.edit.editButton"),
      );
      expect(screen.getByRole("status").textContent).toBe(noChanges);
    },
  );
});
