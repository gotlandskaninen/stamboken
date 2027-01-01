import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NumberVerdict,
  PaperNumberBoxes,
} from "@/components/register/PaperNumberBoxes";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, v?: { number?: string }) => `${key} ${v?.number ?? ""}`,
  }),
}));

const BOXES: Record<string, RegExp> = {
  litter: /numberConflict\.litterBox/,
  kit: /numberConflict\.kitBox/,
};
const box = (name: string) => screen.getByLabelText(BOXES[name]);
const type = (name: string, value: string) =>
  fireEvent.change(box(name), { target: { value } });
const paste = (text: string) =>
  fireEvent.paste(box("litter"), { clipboardData: { getData: () => text } });

afterEach(cleanup);
const given = vi.fn();
function Form({
  prefix,
  start = "",
  error,
}: {
  prefix: string | null;
  start?: string;
  error?: string;
}) {
  const [value, setValue] = useState(start);
  return (
    <PaperNumberBoxes
      prefix={prefix}
      value={value}
      error={error}
      onChange={(number) => {
        given(number);
        setValue(number);
      }}
    />
  );
}

describe("PaperNumberBoxes", () => {
  it("gives the number once both boxes are filled, and keeps one when the other is emptied", () => {
    render(<Form prefix="G1274-26" />);
    type("litter", "01");
    type("kit", "1");
    expect(given).toHaveBeenLastCalledWith("G1274-2611");
    type("kit", "");
    expect(given).toHaveBeenLastCalledWith("");
    expect((box("litter") as HTMLInputElement).value).toBe("01");
  });

  it("gives no number for a two-digit kit, and says why", () => {
    render(<Form prefix="G1274-26" />);
    type("litter", "1");
    type("kit", "12");
    expect(given).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("alert").textContent).toContain("kitRange");
  });

  it("gives no number for a certificate number typed as the litter", () => {
    render(<Form prefix="G1274-26" />);
    type("kit", "1");
    type("litter", "23999");
    expect(given).toHaveBeenLastCalledWith("");
    expect(screen.getByRole("alert").textContent).toContain("litterRange");
  });

  it("keeps saying what is wrong in the box when the save's refusal arrives", () => {
    const { rerender } = render(<Form prefix="G1274-26" />);
    type("litter", "3");
    type("kit", "12");
    rerender(<Form prefix="G1274-26" error="the server's text" />);
    expect(screen.getByRole("alert").textContent).toContain("kitRange");
  });

  it("opens a stored long spelling without changing it", () => {
    given.mockClear();
    render(<Form prefix="G1274-26" start="G1274-26011" />);
    expect(given).not.toHaveBeenCalled();
  });

  it.each([
    ["match", "G1274-2611", "numberConflict.fits G1274-2611"],
    ["conflict", "G1274-2621", "numberConflict.differs G1274-2621"],
    ["conflict", "G1274-2611", ""], // a conflict about something else than the number
  ])("says %s with %s as %j", (status, number, said) => {
    render(
      <NumberVerdict
        typed="G1274-2611"
        check={{ status, stamboken_number: number }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe(said);
  });

  it("shows a held number when the year arrives, and follows a change of year", () => {
    const { rerender } = render(<Form prefix={null} start="G1274-2512" />);
    rerender(<Form prefix="G1274-25" start="G1274-2512" />);
    expect((box("litter") as HTMLInputElement).value).toBe("1");
    expect((box("kit") as HTMLInputElement).value).toBe("2");
    rerender(<Form prefix="G1274-24" start="G1274-2512" />);
    expect(given).toHaveBeenLastCalledWith("G1274-2412");
    expect((box("litter") as HTMLInputElement).value).toBe("1");
  });

  it.each(["G1274-2611", "g1274-2601 01", "26 01 01", "2611"])(
    "spreads a pasted %s over the boxes",
    (text) => {
      render(<Form prefix="G1274-26" />);
      paste(text);
      expect(given).toHaveBeenLastCalledWith("G1274-2611");
    },
  );

  it.each([
    ["G1274-26", "23999"],
    ["G1274-23", "23999"],
  ])("refuses a pasted certificate number (%s)", (prefix, text) => {
    render(<Form prefix={prefix} />);
    paste(text);
    expect(screen.getByRole("alert").textContent).toContain("pasteRefused");
    expect((box("litter") as HTMLInputElement).value).toBe("");
  });

  it("shows a held number of another year whole once the year is known", () => {
    const { rerender } = render(<Form prefix={null} start="G1274-2511" />);
    rerender(<Form prefix="G1274-26" start="G1274-2511" />);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "G1274-2511",
    );
  });

  it("writes another herd's number whole", () => {
    render(<Form prefix="G1274-26" />);
    paste("G1398-2611");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(
      "G1398-2611",
    );
  });
});
