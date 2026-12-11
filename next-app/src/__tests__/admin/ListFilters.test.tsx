import "@testing-library/jest-dom/vitest";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

// A URL the router changes: replace() updates what useSearchParams() returns.
const { url, replace } = vi.hoisted(() => {
  const url = {
    query: "",
    listeners: new Set<() => void>(),
    params: new URLSearchParams(),
    go(query: string) {
      url.query = query;
      url.params = new URLSearchParams(query);
      url.listeners.forEach((l) => l());
    },
  };
  const replace = vi.fn((href: string) => url.go(href.split("?")[1] ?? ""));
  return { url, replace };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/lista",
  useSearchParams: () =>
    useSyncExternalStore(
      (l) => {
        url.listeners.add(l);
        return () => url.listeners.delete(l);
      },
      () => url.params,
    ),
}));

import { useSearchParams } from "next/navigation";
import {
  ListFilters,
  ListResults,
  ListSearch,
  ListSelect,
  ListToolbar,
  SEARCH_DELAY_MS,
} from "@/components/admin/ListFilters";

// The page: it applies the URL's first values and hands them to the fields.
function List() {
  const params = useSearchParams();
  return (
    <ListFilters>
      <ListToolbar>
        <ListSearch
          param="search"
          value={params.get("search") ?? ""}
          placeholder="Sök"
          label="Sök"
        />
        <ListSelect
          param="status"
          value={params.get("status") ?? ""}
          label="Status"
          width={150}
          options={[
            { value: "aktiv", label: "Aktiv" },
            { value: "vilande", label: "Vilande" },
          ]}
        />
      </ListToolbar>
      <ListResults>
        <button type="button">Nästa</button>
      </ListResults>
    </ListFilters>
  );
}

function renderList(query: string) {
  url.go(query);
  render(<List />);
  return screen.getByRole("textbox", { name: "Sök" });
}

/** The next replace() stays on its way until the returned function is called. */
function holdNextNavigation() {
  let arrive = () => {};
  replace.mockImplementationOnce(
    (href: string) =>
      new Promise<void>((resolve) => {
        arrive = () => {
          url.go(href.split("?")[1] ?? "");
          resolve();
        };
      }),
  );
  return () => arrive();
}

const type = (box: HTMLElement, value: string) =>
  fireEvent.change(box, { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ListFilters (#467)", () => {
  it("searches after a short pause, keeps the filters and starts on page 1", async () => {
    const box = renderList("status=aktiv&page=3&sort=name");
    type(box, "Ann");
    type(box, "Anna Lind");
    expect(replace).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(
      "/lista?status=aktiv&sort=name&search=Anna+Lind",
      { scroll: false },
    );
    expect(box).toHaveValue("Anna Lind");
  });

  it("leaves the URL alone on load and for spaces only", async () => {
    const box = renderList("search=Anna");
    expect(box).toHaveValue("Anna");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    type(box, " Anna ");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(replace).not.toHaveBeenCalled();
  });

  it("searches at once on Enter, and an emptied field drops the search", async () => {
    const box = renderList("search=Anna");
    type(box, "Lind");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(replace).toHaveBeenLastCalledWith("/lista?search=Lind", {
      scroll: false,
    });
    type(box, "");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(replace).toHaveBeenLastCalledWith("/lista", { scroll: false });
  });

  it("applies a choice at once and keeps the search", async () => {
    const box = renderList("page=2");
    type(box, "Anna");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /^Status/ }));
    fireEvent.click(screen.getByRole("option", { name: "Vilande" }));
    expect(replace).toHaveBeenLastCalledWith(
      "/lista?search=Anna&status=vilande",
      { scroll: false },
    );
  });

  it("shows what the URL says when it changes from outside (back)", async () => {
    const box = renderList("search=Anna&status=aktiv");
    await act(async () => url.go("search=Lind"));
    expect(box).toHaveValue("Lind");
    expect(screen.getByRole("combobox", { name: /^Status/ })).toHaveTextContent(
      "Alla",
    );
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps what is typed while an earlier search is on its way", async () => {
    const box = renderList("");
    const arrive = holdNextNavigation();
    type(box, "Anna");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    type(box, "Anna Lind");
    await act(async () => arrive());
    expect(box).toHaveValue("Anna Lind");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(replace).toHaveBeenLastCalledWith("/lista?search=Anna+Lind", {
      scroll: false,
    });
  });

  it("makes the list and its page links inert while a result is on its way", async () => {
    const box = renderList("page=1");
    const results = screen.getByRole("button", {
      name: "Nästa",
    }).parentElement!;
    expect(results).not.toHaveAttribute("inert");
    const arrive = holdNextNavigation();
    type(box, "Anna");
    await act(async () => vi.advanceTimersByTime(SEARCH_DELAY_MS));
    expect(results).toHaveAttribute("inert");
    expect(results).toHaveAttribute("aria-busy", "true");
    await act(async () => arrive());
    expect(results).not.toHaveAttribute("inert");
  });

  it("shows the first value of a repeated parameter, as the pages apply it", () => {
    const box = renderList("search=Anna&search=Bo");
    expect(box).toHaveValue("Anna");
  });

  it("shows Alla for a value the list does not offer", () => {
    renderList("status=okand");
    expect(screen.getByRole("combobox", { name: /^Status/ })).toHaveTextContent(
      "Alla",
    );
  });
});
