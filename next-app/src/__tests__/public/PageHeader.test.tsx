import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PageHeader } from "@/components/public/PageHeader";

afterEach(cleanup);

describe("PageHeader breadcrumb", () => {
  it("shows the parent link between Hem and the section", () => {
    render(
      <PageHeader
        section="Rasram"
        title="Rasram"
        parent={{ label: "Gotlandskanin", href: "/gotlandskanin" }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Gotlandskanin" }).getAttribute("href"),
    ).toBe("/gotlandskanin");
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Hem",
      "Gotlandskanin",
    ]);
  });

  it("has only Hem as a link without a parent", () => {
    render(<PageHeader section="Rasram" title="Rasram" />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Hem",
    ]);
  });
});

describe("PageHeader action", () => {
  it("renders the page's one action as a button link under the lede", () => {
    render(
      <PageHeader
        section="Bli medlem"
        title="Bli medlem"
        lede="Medlemskapet kostar 200 kr om året."
        action={{ label: "Ansök om medlemskap", href: "/ansok" }}
      />,
    );
    const button = screen.getByRole("link", { name: "Ansök om medlemskap" });
    expect(button.getAttribute("href")).toBe("/ansok");
    const lede = screen.getByText("Medlemskapet kostar 200 kr om året.");
    expect(
      lede.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("has no button without an action", () => {
    render(<PageHeader section="Historik" title="Historik" />);
    expect(screen.queryByRole("link", { name: /Ansök/ })).toBeNull();
  });
});

describe("PageHeader photo hidden on phones", () => {
  const image = { src: "/foto.jpg", alt: "Kaniner i en hage" };

  it("gives a phone a blank pixel and the photo only from md", () => {
    const { container } = render(
      <PageHeader
        section="Kontakt"
        title="Kontakt"
        image={image}
        hideImageOnPhone
      />,
    );
    const img = screen.getByRole("img", {
      name: "Kaniner i en hage",
      hidden: true,
    });
    expect(img.getAttribute("src")).toMatch(/^data:image\/gif/);
    const source = container.querySelector("picture source");
    expect(source?.getAttribute("srcset")).toBe("/foto.jpg");
    expect(source?.getAttribute("media")).toBe("(min-width: 900px)");
  });

  it("loads the photo directly when it shows on phones too", () => {
    const { container } = render(
      <PageHeader section="Kontakt" title="Kontakt" image={image} />,
    );
    expect(
      screen
        .getByRole("img", { name: "Kaniner i en hage", hidden: true })
        .getAttribute("src"),
    ).toBe("/foto.jpg");
    expect(container.querySelector("picture")).toBeNull();
  });
});
