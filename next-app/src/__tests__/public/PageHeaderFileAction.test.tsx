import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageHeader } from "@/components/public/PageHeader";

// Marks every next/link, so that the test can tell it from a plain <a>.
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: any) => (
    <a data-next-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe("PageHeader file action", () => {
  it("links a file with a plain anchor, which is never prefetched", () => {
    render(
      <PageHeader
        section="Köpa och sälja"
        title="Köpa och sälja en kanin"
        action={{
          label: "Ladda ner försäljningsbeviset (PDF)",
          href: "/api/v2/blanketter/publik/forsaljningsbevis.pdf",
          file: true,
        }}
      />,
    );
    const button = screen.getByRole("link", {
      name: "Ladda ner försäljningsbeviset (PDF)",
    });
    expect(button.getAttribute("href")).toBe(
      "/api/v2/blanketter/publik/forsaljningsbevis.pdf",
    );
    expect(button.hasAttribute("data-next-link")).toBe(false);
  });

  it("keeps next/link for a page", () => {
    render(
      <PageHeader
        section="Bli medlem"
        title="Bli medlem"
        action={{ label: "Ansök om medlemskap", href: "/ansok" }}
      />,
    );
    const button = screen.getByRole("link", { name: "Ansök om medlemskap" });
    expect(button.hasAttribute("data-next-link")).toBe(true);
  });
});
