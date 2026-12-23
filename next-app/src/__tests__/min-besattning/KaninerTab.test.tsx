import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import "@/i18n";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
// The add dialog is loaded with next/dynamic; a stub is enough here.
vi.mock("next/dynamic", () => ({
  default: () => () => <div role="dialog" aria-label="Lägg till kanin" />,
}));

import KaninerTab from "@/app/(app)/stamboken/(dashboard)/min-besattning/KaninerTab";

const rabbit = (over: Record<string, unknown>) =>
  ({
    number: "G9001-2301",
    name: null,
    sex: "female",
    birth_date: "2023-04-01",
    death_date: null,
    alive: true,
    is_active: true,
    certificate: null,
    digital_certificate: null,
    color: null,
    mother: null,
    father: null,
    ...over,
  }) as any;

const herd = [
  rabbit({
    number: "G9001-2312",
    name: "Stina",
    color: "Viltgrå",
    mother: { number: "G9001-2101", name: "Majros" },
    father: { number: "G9002-2005", name: "Bruno" },
    certificate: "123456",
  }),
  // the payload sends a digital certificate as a number
  rabbit({
    number: "G9001-2313",
    name: "Pelle",
    sex: "male",
    digital_certificate: 789,
  }),
  rabbit({
    number: "G9001-1904",
    name: "Gammelmor",
    alive: false,
    death_date: "2025-02-01",
    is_active: false,
  }),
];

const shown = () =>
  screen
    .queryAllByRole("button")
    .map((b) => b.textContent ?? "")
    .filter((t) => /G9001-\d{4}/.test(t));

const search = (q: string) =>
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: q } });

beforeEach(() => {
  nav.search = "tab=individuals&herd=G9001";
  window.history.replaceState(null, "", `/?${nav.search}`);
  window.localStorage.setItem("minBesattning.kaninerView", "list");
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const renderTab = (individuals = herd) =>
  render(
    <KaninerTab individuals={individuals} herdNumber="G9001" genebankId={1} />,
  );

describe("KaninerTab search", () => {
  it("is a search box that does not autocorrect", () => {
    renderTab();
    const box = screen.getByRole("searchbox");
    expect(box).toHaveAttribute("type", "search");
    expect(box).toHaveAttribute("autocorrect", "off");
    expect(box).toHaveAttribute("spellcheck", "false");
  });

  it.each([
    ["G9001 2312"],
    ["90012312"],
    ["G9001–2312"], // en dash pasted from a document
    ["2312 stina"], // two words: number and name
  ])("finds G9001-2312 by %s", (q) => {
    renderTab();
    search(q);
    expect(shown()).toEqual([expect.stringContaining("G9001-2312")]);
  });

  it.each([["Majros"], ["G9002-2005"], ["viltgrå"], ["123456"]])(
    "matches mother, father, colour and certificate: %s",
    (q) => {
      renderTab();
      search(q);
      expect(shown()).toEqual([expect.stringContaining("G9001-2312")]);
    },
  );

  it("reads a number with a space as one number, not as two fields", () => {
    // the herd part matches this rabbit's number and 2312 its father's
    const cousin = rabbit({
      number: "G9001-2501",
      father: { number: "G9002-2312", name: "Kalle" },
    });
    for (const q of ["G9001 2312", "G9001 - 2312", "G9001 – 2312"]) {
      renderTab([...herd, cousin]);
      search(q);
      expect(shown(), q).toEqual([expect.stringContaining("G9001-2312")]);
      cleanup();
    }
  });

  it("follows the address on Back between two searches", () => {
    renderTab();
    search("Pelle");
    window.history.replaceState(null, "", "/?tab=individuals&q=Stina");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("searchbox")).toHaveValue("Stina");
    expect(shown()).toEqual([expect.stringContaining("G9001-2312")]);
  });

  it("does not count an empty certificate number as a certificate", () => {
    renderTab([rabbit({ number: "G9001-1801", certificate: "" })]);
    expect(
      screen.getByRole("button", { name: /Med intyg \(0\)/ }),
    ).toBeVisible();
    expect(screen.queryByText(/^Intyg/)).not.toBeInTheDocument();
  });

  it("matches a digital certificate, which is a number", () => {
    renderTab();
    search("789");
    expect(shown()).toEqual([expect.stringContaining("G9001-2313")]);
  });

  it("counts hits per chip and offers Alla when the chosen chip has none", () => {
    renderTab();
    search("Gammelmor");
    expect(shown()).toEqual([]);
    expect(screen.getByRole("button", { name: /Aktiva \(0\)/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Alla \(1\)/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Visa alla" }));
    expect(shown()).toEqual([expect.stringContaining("G9001-1904")]);
  });

  it("says when nothing matches, apart from an empty herd", () => {
    renderTab();
    search("Okänd");
    expect(screen.getByText(/Ingen kanin matchar/)).toBeVisible();
    cleanup();
    renderTab([]);
    expect(screen.getByText(/Inga kaniner i besättningen ännu/)).toBeVisible();
  });

  it("keeps the search and filter in the address", () => {
    renderTab();
    search("Stina");
    fireEvent.click(screen.getByRole("button", { name: /Alla \(/ }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("q")).toBe("Stina");
    expect(params.get("filter")).toBe("all");
    expect(params.get("tab")).toBe("individuals");
    expect(params.get("herd")).toBe("G9001");
  });

  it("names the tab and herd in the address even if the tab's own navigation is late", () => {
    window.history.replaceState(null, "", "/?tab=overview");
    renderTab();
    search("Stina");
    const params = new URLSearchParams(window.location.search);
    expect(params.get("tab")).toBe("individuals");
    expect(params.get("herd")).toBe("G9001");
  });

  it("starts from the search and filter in the address", () => {
    nav.search = "tab=individuals&q=Gammelmor&filter=all";
    renderTab();
    expect(screen.getByRole("searchbox")).toHaveValue("Gammelmor");
    expect(shown()).toEqual([expect.stringContaining("G9001-1904")]);
    expect(screen.getByRole("button", { name: /Alla \(/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("announces how many rabbits are shown", () => {
    renderTab();
    expect(screen.getByRole("status")).toHaveTextContent("Visar 2 av 3");
  });
});

describe("KaninerTab in another member's herd (#594)", () => {
  it("offers nothing that adds a rabbit", () => {
    render(
      <KaninerTab
        individuals={herd}
        herdNumber="G9001"
        genebankId={1}
        visitor
      />,
    );
    expect(screen.queryByRole("link", { name: /intyg/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Lägg till/ })).toBeNull();
    expect(screen.getByRole("searchbox")).toBeDefined();
  });
});

describe("KaninerTab, the cards (#676)", () => {
  const cards = () => screen.getAllByRole("article");
  const show = (visitor = false) => {
    window.localStorage.setItem("minBesattning.kaninerView", "cards");
    nav.search = "tab=individuals&filter=all";
    render(
      <KaninerTab
        individuals={herd}
        herdNumber="G9001"
        genebankId={1}
        visitor={visitor}
      />,
    );
  };
  const href = (name: string | RegExp, card: HTMLElement) =>
    within(card).getByRole("link", { name }).getAttribute("href");

  it("opens the rabbit from its name, and the form from Ändra uppgifter", () => {
    show();
    const [stina] = cards();
    expect(href("Stina", stina)).toBe("/stamboken/individ/G9001-2312");
    expect(href("Ändra uppgifter, Stina", stina)).toBe(
      "/stamboken/individ/G9001-2312?edit=true",
    );
    fireEvent.click(within(stina).getByRole("button", { name: "Mer, Stina" }));
    expect(
      screen
        .getAllByRole("menuitem")
        .map((item) => [item.textContent, item.getAttribute("href")]),
    ).toEqual([
      ["Sälj eller flytta", "/stamboken/individ/G9001-2312?salj=1&miljo=prod"],
      ["Rapportera död", "/stamboken/individ/G9001-2312?dod=1"],
    ]);
  });

  it("neither sells nor buries a dead rabbit", () => {
    show();
    const dead = cards()[2];
    expect(within(dead).getByText("Död")).toBeVisible();
    expect(href(/^Ändra uppgifter/, dead)).toContain("G9001-1904?edit=true");
    expect(within(dead).queryByRole("button")).toBeNull();
  });

  it("only opens the rabbit in another member's herd", () => {
    show(true);
    const [stina] = cards();
    expect(within(stina).getAllByRole("link")).toHaveLength(1);
    expect(within(stina).queryByRole("button")).toBeNull();
  });
});
