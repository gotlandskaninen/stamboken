import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
} from "@testing-library/react";
import "@/i18n";
import { PaperCertificate } from "@/components/individual/PaperCertificate";
import { ModeProvider } from "@/lib/mode-context";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const inMode = (mode: "demo" | "prod") =>
  render(
    <ModeProvider mode={mode}>
      <PaperCertificate number="G9001-2512" title="Pappersintyg 12" />
    </ModeProvider>,
  );

describe("PaperCertificate", () => {
  it("opens over the page, and Förstora shows it at reading size (#676)", async () => {
    inMode("prod");
    expect(screen.queryByRole("link")).toBeNull(); // no tab of its own
    fireEvent.click(screen.getByRole("button", { name: "Visa intyget" }));
    expect(
      screen.getByRole("dialog", { name: "Pappersintyg 12" }),
    ).toBeInTheDocument();
    const sheet = screen.getByRole("img", { name: "Bild av pappersintyget" });
    expect(sheet).toHaveAttribute(
      "src",
      "/api/v2/individual/G9001-2512/paper-certificate",
    );
    const before = sheet.className;
    fireEvent.click(screen.getByRole("button", { name: "Förstora" }));
    expect(sheet.className).not.toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    await waitForElementToBeRemoved(() => screen.queryByRole("dialog"));
  });

  it("reads the copy from the demo API in demo mode", () => {
    vi.stubEnv("NEXT_PUBLIC_API_TEST_URL", "/api-test");
    inMode("demo");
    fireEvent.click(screen.getByRole("button", { name: "Visa intyget" }));
    expect(
      screen.getByRole("img", { name: "Bild av pappersintyget" }),
    ).toHaveAttribute(
      "src",
      "/api-test/v2/individual/G9001-2512/paper-certificate",
    );
  });
});
