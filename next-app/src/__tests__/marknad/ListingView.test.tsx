import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ListingView } from "@/components/marknad/ListingView";
import { listing, rabbit } from "./fixtures";

afterEach(cleanup);
const view = (over: Parameters<typeof listing>[0] = {}) =>
  render(
    <ListingView listing={listing(over)} contact={null} onTestHost={false} />,
  );
const photos = [
  { id: "p1", photographer: "Fotograf Test" },
  { id: "p2", photographer: null },
];

describe("ListingView", () => {
  it('shows mother and father, and "Foto saknas" without a photo', () => {
    view();
    expect(
      screen.getByRole("heading", { level: 2, name: "Mor och far" }),
    ).toBeTruthy();
    expect(screen.getByText("Mora")).toBeTruthy();
    expect(screen.getByText("Faro")).toBeTruthy();
    expect(screen.getAllByText("Foto saknas")).toHaveLength(1);
    expect(screen.getByAltText("Far: Faro, gul").getAttribute("src")).toBe(
      "/api/v2/marknad/7/bild/f1?s=liten",
    );
  });

  it('shows "Okänd" for a missing father', () => {
    view({ rabbits: [rabbit({ father: null })] });
    expect(screen.getByText("Okänd")).toBeTruthy();
    // a parent without a name is known, just not named
    view({
      rabbits: [rabbit({ father: { name: null, color: "gul", photo: null } })],
    });
    expect(screen.getByText("Utan namn")).toBeTruthy();
    expect(screen.getAllByText("Okänd")).toHaveLength(1);
  });

  it("renders the text as text", () => {
    const long = "x".repeat(200);
    const { container } = view({ body: `<b>x</b> 🐇\nrad två ${long}` });
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain(`<b>x</b> 🐇\nrad två ${long}`);
    expect(container.querySelector("a[href*='x']")).toBeNull();
  });

  it("has no empty picture frame without photos", () => {
    const { container } = view({
      rabbits: [rabbit({ mother: null, father: null })],
    });
    expect(container.querySelector("img, figure")).toBeNull();
  });

  it("removes a picture that cannot be fetched, and its frame", () => {
    const { container } = view({
      rabbits: [rabbit({ photos, mother: null, father: null })],
    });
    expect(screen.getByText("Foto: Fotograf Test")).toBeTruthy();
    const main = () => screen.getByAltText(/^Bild \d av \d: Testa/);
    fireEvent.error(main());
    expect(main().getAttribute("src")).toBe("/api/v2/marknad/7/bild/p2?s=stor");
    fireEvent.error(main());
    expect(container.querySelector("img, figure")).toBeNull();
    expect(screen.queryByRole("button", { name: /bild/i })).toBeNull();
  });

  it("leaves out a picture that had failed before the page was ready", () => {
    const proto = HTMLImageElement.prototype;
    const complete = vi.spyOn(proto, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(proto, "naturalWidth", "get").mockReturnValue(0);
    const { container } = view({
      rabbits: [rabbit({ photos, mother: null, father: null })],
    });
    expect(container.querySelector("img, figure")).toBeNull();
    complete.mockRestore();
    width.mockRestore();
  });

  it("changes picture with the thumbnails", () => {
    view({ rabbits: [rabbit({ photos })] });
    const second = screen.getByRole("button", { name: "Visa bild 2 av 2" });
    fireEvent.click(second);
    expect(second.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByAltText(/^Bild 2 av 2/).getAttribute("src")).toContain(
      "/p2?s=stor",
    );
  });

  it("shows the badge with what has been checked", () => {
    view();
    expect(
      screen.getByText("Verifierad av Föreningen Gotlandskaninen"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Testa har ett digitalt genbanksintyg. Det är utfärdat i Stamboken och signerat av Föreningen Gotlandskaninen. Märket gäller intyget. Det säger inget om kaninens hälsa.",
      ),
    ).toBeTruthy();
  });

  it("has no badge without a checked certificate", () => {
    view({
      rabbits: [rabbit({ name: null, badge: null, certificate: "papper" })],
    });
    expect(screen.queryByText(/Verifierad/)).toBeNull();
    expect(
      screen.getByText("Kaninen har ett genbanksintyg på papper."),
    ).toBeTruthy();
  });

  it("shows only what the server sent: month for outsiders, date and numbers for members", () => {
    const { container, unmount } = view();
    expect(container.textContent).toContain("Född i maj 2026");
    expect(container.textContent).not.toContain("Intygsnummer");
    unmount();
    const member = view({
      rabbits: [
        rabbit({
          number: "G9901-2601",
          certificate_number: "test-77",
          birth_date: "2026-05-04",
        }),
      ],
    });
    expect(member.container.textContent).toContain("Född 4 maj 2026");
    expect(member.container.textContent).toContain("G9901-2601");
    expect(member.container.textContent).toContain("Intygsnummer: test-77");
  });

  it("names each rabbit when there are several", () => {
    view({
      title: "Testa och Testo",
      rabbits: [rabbit(), rabbit({ name: "Testo", sex: "male" })],
    });
    const scope = screen.getByRole("heading", { level: 2, name: "Testo" });
    expect(
      within(scope.closest("section")!).getByRole("heading", {
        level: 3,
        name: "Mor och far",
      }),
    ).toBeTruthy();
  });

  it("shows a draft that has nothing filled in", () => {
    view({ town: null, price: null, audience: null, rabbits: [], title: "" });
    expect(screen.getByText("Säljes")).toBeTruthy();
  });
});
