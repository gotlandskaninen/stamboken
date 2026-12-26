import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ListingList } from "@/components/marknad/ListingList";
import { listing, rabbit } from "./fixtures";

const listings = [
  listing({ id: 1, title: "Norr", lat: 63.8, lon: 20.3 }),
  listing({ id: 2, title: "Utan ort", lat: null, lon: null }),
  listing({
    id: 3,
    title: "Gotland",
    breed: "mellerudskanin",
    rabbits: [rabbit({ badge: null })],
  }),
];
const towns = {
  towns: [
    ["Hemse", "Gotland", 57.24, 18.37, ["62350"]],
    ["Nyby", "Skåne", 55.6, 13.0, []],
    ["Nyby", "Uppsala", 59.9, 17.6, []],
  ],
};
let fetchMock: ReturnType<typeof vi.fn>;
let position: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => towns }));
  position = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: position },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const list = () =>
  render(<ListingList listings={listings} onTestHost={false} />);
const order = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const field = () => screen.getByLabelText("Var är du?");
const search = (value: string) => {
  fireEvent.focus(field());
  fireEvent.change(field(), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Visa närmast först" }));
};
const near = () =>
  fireEvent.click(screen.getByRole("button", { name: "Nära mig" }));

describe("ListingList", () => {
  it("asks for the towns only when the field gets focus", async () => {
    list();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.focus(field());
    fireEvent.focus(field());
    await waitFor(() =>
      expect(document.querySelectorAll("datalist option")).toHaveLength(3),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v2/marknad/orter");
    expect(field().getAttribute("name")).toBeNull();
  });

  it("sorts by distance after a postal code", async () => {
    list();
    expect(order()).toEqual(["Norr", "Utan ort", "Gotland"]);
    search("623 50");
    await waitFor(() =>
      expect(order()).toEqual(["Gotland", "Norr", "Utan ort"]),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Närmast Hemse, Gotland visas först. Avstånden är fågelvägen.",
    );
    expect(screen.getAllByText(/bort$/)).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Rensa" }));
    expect(document.activeElement).toBe(field());
    expect(order()).toEqual(["Norr", "Utan ort", "Gotland"]);
  });

  it("says so when the town is unknown", async () => {
    list();
    search("Ingenstans");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Vi hittar inte orten. Välj en i listan eller skriv ett postnummer.",
    );
  });

  it("does not guess between two towns with the same name", async () => {
    list();
    search("nyby");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Flera orter",
    );
    search("Nyby, Uppsala");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("says so when the towns cannot be fetched, and tries again", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    list();
    search("Hemse");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Vi kunde inte hämta ortslistan",
    );
    search("Hemse");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(order()[0]).toBe("Gotland");
  });

  it("a refused position keeps the list and asks for a town", () => {
    position.mockImplementation((_ok, refuse) => refuse({ code: 1 }));
    list();
    expect(position).not.toHaveBeenCalled();
    near();
    expect(screen.getByRole("alert").textContent).toBe(
      "Vi fick inte din plats. Skriv din ort i stället.",
    );
    expect(order()).toEqual(["Norr", "Utan ort", "Gotland"]);
  });

  it("the position is in no request", () => {
    position.mockImplementation((ok) =>
      ok({ coords: { latitude: 57.6, longitude: 18.3 } }),
    );
    list();
    near();
    expect(order()).toEqual(["Gotland", "Norr", "Utan ort"]);
    expect(screen.getByRole("status").textContent).toContain("Närmast dig");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain("57.6");
    expect(localStorage.length + sessionStorage.length).toBe(0);
    for (const link of screen.getAllByRole("link"))
      expect(link.getAttribute("href")).not.toContain("?");
  });

  it("filters on breed, and marks only an ad where every rabbit is checked", () => {
    list();
    expect(screen.getAllByText(/Verifierad av/)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Mellerudskanin" }));
    expect(order()).toEqual(["Gotland"]);
    expect(screen.queryByText(/Verifierad av/)).toBeNull();
  });

  it("shows the first photo among all the rabbits", () => {
    const second = rabbit({ photos: [{ id: "p2", photographer: null }] });
    render(
      <ListingList
        listings={[listing({ rabbits: [rabbit(), second] })]}
        onTestHost={false}
      />,
    );
    expect(screen.getByAltText("Bild på Testa").getAttribute("src")).toBe(
      "/api/v2/marknad/7/bild/p2?s=liten",
    );
  });

  it("says when there are none", () => {
    render(<ListingList listings={[]} onTestHost={false} />);
    expect(screen.getByText("Inga annonser här just nu.")).toBeTruthy();
  });
});
