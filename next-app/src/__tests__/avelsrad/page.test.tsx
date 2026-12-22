import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AvelsradPage from "@/app/(app)/stamboken/(dashboard)/avelsrad/page";

const mocks = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock("@/lib/api", () => ({ fetchApi: mocks.fetchApi }));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));

afterEach(cleanup);

const show = async () => render(await AvelsradPage());

describe("Avelsråd", () => {
  it("renders the text, and nothing in it can run", async () => {
    mocks.fetchApi.mockResolvedValue({
      text: '## Testråd\n\n- Påhittat råd.\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[klicka](javascript:alert(1))\n\n[Kontakt](https://example.com/kontakt)',
    });
    const { container } = await show();
    expect(screen.getByRole("heading", { name: "Testråd" })).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("Påhittat råd.");
    expect(container.querySelector("script, img, [onerror]")).toBeNull();
    expect(container.innerHTML).not.toContain("javascript:");
    expect(screen.getByRole("link", { name: "Kontakt" })).toHaveAttribute(
      "href",
      "https://example.com/kontakt",
    );
  });

  it("points to genbanksansvarig when there is no file", async () => {
    mocks.fetchApi.mockResolvedValue({ text: null });
    await show();
    expect(screen.getByText(/Fråga genbanksansvarig/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers a retry when the API does not answer", async () => {
    mocks.fetchApi.mockRejectedValue(new Error("down"));
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("gick inte att hämta");
  });
});
