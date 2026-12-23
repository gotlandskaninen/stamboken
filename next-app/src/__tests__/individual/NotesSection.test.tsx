import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@/i18n";
import { NotesSection } from "@/components/individual/NotesSection";
import type { Individual } from "@/redux/api/apiSlice";

afterEach(cleanup);

describe("NotesSection", () => {
  it("edits the notes and says that a digital certificate prints them", () => {
    const onFieldChange = vi.fn();
    render(
      <NotesSection
        individual={{ notes: "Lugn och fin kanin." } as Individual}
        formData={{}}
        onFieldChange={onFieldChange}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Anteckningar" });
    expect((field as HTMLTextAreaElement).value).toBe("Lugn och fin kanin.");
    fireEvent.change(field, { target: { value: "Ny" } });
    expect(onFieldChange).toHaveBeenCalledWith("notes", "Ny");
    expect(screen.getByText("Syns på ett digitalt intyg.")).toBeDefined();
  });
});
