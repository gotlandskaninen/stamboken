import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import "@/i18n";
import { IdentitySection } from "@/components/individual/IdentitySection";
import type { Individual } from "@/redux/api/apiSlice";

vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue(null),
}));

const theme = createTheme();

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

const mockIndividual = {
  number: "G1274-2301",
  certificate: null,
  digital_certificate: "D-1234",
  color: "Svart",
  color_note: "Vit bröstfläck",
  eye_color: "Brun",
  claw_color: "Svart",
  belly_color: "Grå",
  hair_notes: "Normal",
  is_registered: true,
} as Individual;

afterEach(cleanup);

describe("IdentitySection", () => {
  it("renders color fields", () => {
    renderWithTheme(
      <IdentitySection
        individual={mockIndividual}
        isEditing={false}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(screen.getAllByText("Svart")).toHaveLength(2); // color + claw_color
    expect(screen.getByText("Vit bröstfläck")).toBeDefined();
  });

  it("IdentitySection visar numret före namnet", () => {
    renderWithTheme(
      <IdentitySection
        individual={{ ...mockIndividual, color: "Viltgrå", color_id: 22 }}
        isEditing={false}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(screen.getByText("22 Viltgrå")).toBeDefined();
  });

  it("redigeringsläget visar den sparade färgen även när listan saknas", () => {
    renderWithTheme(
      <IdentitySection
        individual={{
          ...mockIndividual,
          color: "Viltgrå",
          color_id: 22,
          herd: "G1",
        }}
        isEditing={true}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(
      (screen.getByDisplayValue("22 Viltgrå") as HTMLInputElement).value,
    ).toBe("22 Viltgrå");
  });

  it("shows empty fields with dash", () => {
    const emptyIndividual = {
      ...mockIndividual,
      eye_color: null,
      belly_color: null,
    } as Individual;
    renderWithTheme(
      <IdentitySection
        individual={emptyIndividual}
        isEditing={false}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    // Empty fields should show dash instead of being hidden
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThanOrEqual(2);
  });

  it("Päls: valet Rex anropar onFieldChange med true, Normal med false", () => {
    const onFieldChange = vi.fn();
    const { rerender } = renderWithTheme(
      <IdentitySection
        individual={{ ...mockIndividual, rex: false }}
        isEditing={true}
        formData={{}}
        onFieldChange={onFieldChange}
      />,
    );
    expect(screen.getByText("Päls")).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
    expect(onFieldChange).toHaveBeenLastCalledWith("rex", true);
    rerender(
      <ThemeProvider theme={theme}>
        <IdentitySection
          individual={{ ...mockIndividual, rex: false }}
          isEditing={true}
          formData={{ rex: true }}
          onFieldChange={onFieldChange}
        />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Normal" }));
    expect(onFieldChange).toHaveBeenLastCalledWith("rex", false);
  });

  it("Namn och Kön går att ändra när kaninen saknar intyg (#368)", () => {
    const onFieldChange = vi.fn();
    renderWithTheme(
      <IdentitySection
        individual={{
          ...mockIndividual,
          digital_certificate: null,
          is_registered: false,
          name: "Kort",
          sex: "female",
        }}
        isEditing={true}
        formData={{}}
        onFieldChange={onFieldChange}
      />,
    );
    const name = screen.getByRole("textbox", { name: "Namn" });
    expect((name as HTMLInputElement).value).toBe("Kort");
    expect(name.getAttribute("maxlength")).toBe("50");
    fireEvent.change(name, { target: { value: "Prefix Fullt Namn" } });
    expect(onFieldChange).toHaveBeenLastCalledWith("name", "Prefix Fullt Namn");
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Kön" }));
    expect(screen.queryByRole("option", { name: /Okänt/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Hane" }));
    expect(onFieldChange).toHaveBeenLastCalledWith("sex", "male");
  });

  it("med intyg går namnet att ändra (#368)", () => {
    renderWithTheme(
      <IdentitySection
        individual={{ ...mockIndividual, name: "Intygsnamn" }}
        isEditing={true}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(
      (screen.getByRole("textbox", { name: "Namn" }) as HTMLInputElement).value,
    ).toBe("Intygsnamn");
  });

  it("Päls visas som text utanför redigering", () => {
    renderWithTheme(
      <IdentitySection
        individual={{ ...mockIndividual, rex: true }}
        isEditing={false}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(screen.getByText("Rex")).toBeDefined();
  });
});

describe("IdentitySection kön på intyg (#368)", () => {
  const edit = (individual: Partial<Individual>) =>
    renderWithTheme(
      <IdentitySection
        individual={{ ...mockIndividual, sex: "female", ...individual }}
        isEditing={true}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );

  it("visar könsväljaren med en ärendetext för köparen av en kanin med intyg", () => {
    edit({ sex_by_request: true });
    const select = screen.getByRole("combobox", { name: "Kön" });
    expect(select.getAttribute("aria-disabled")).not.toBe("true");
    expect(
      screen.getByText(
        "Könet står på intyget. Ändringen skickas till genbanksansvarig.",
      ),
    ).toBeDefined();
  });

  it("ett öppet ärende stänger väljaren och säger att det väntar", () => {
    edit({
      sex_by_request: true,
      sex_request: {
        item_id: 1,
        before: "female",
        after: "male",
        received_at: "2026-12-01T10:00:00Z",
        sender: null,
      },
    });
    expect(
      screen
        .getByRole("combobox", { name: "Kön" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      screen.getByText("Ändringen till hane väntar hos genbanksansvarig."),
    ).toBeDefined();
  });

  it("genbanksansvarig ändrar kön också när ett ärende väntar", () => {
    edit({
      sex_editor: true,
      sex_request: {
        item_id: 1,
        before: "female",
        after: "male",
        received_at: "2026-12-01T10:00:00Z",
        sender: "Testa Testsson",
      },
    });
    expect(
      screen
        .getByRole("combobox", { name: "Kön" })
        .getAttribute("aria-disabled"),
    ).not.toBe("true");
    expect(screen.queryByText(/väntar hos genbanksansvarig/)).toBeNull();
  });

  it("uppfödaren ändrar kön på intyget utan ärendetext", () => {
    edit({});
    const select = screen.getByRole("combobox", { name: "Kön" });
    expect(select.getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.queryByText(/står på intyget/)).toBeNull();
  });

  it("genbanksansvarig får ingen text", () => {
    edit({ sex_editor: true });
    expect(screen.queryByText(/står på intyget/)).toBeNull();
  });
});
