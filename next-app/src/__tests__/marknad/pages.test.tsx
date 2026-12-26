import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ApiError, fetchApi } from "@/lib/api";
import AdPage, {
  generateMetadata,
} from "@/app/(app)/(public)/annonser/[id]/page";
import Gone from "@/app/(app)/(public)/annonser/[id]/not-found";
import ListPage from "@/app/(app)/(public)/annonser/page";
import RulesPage from "@/app/(app)/(public)/annonser/regler/page";
import { listing, rabbit } from "./fixtures";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "example.test" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

afterEach(cleanup);
const api = vi.mocked(fetchApi);
let enabled = true;
let answer: () => Promise<unknown>;
beforeEach(() => {
  enabled = true;
  answer = async () =>
    listing({
      body: "Lugn hona.",
      rabbits: [rabbit({ photos: [{ id: "p1", photographer: null }] })],
    });
  api.mockReset();
  api.mockImplementation((async (path: string) =>
    path === "/v2/marknad/status" ? { enabled } : answer()) as typeof fetchApi);
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const gone = async () => {
  throw new ApiError({ status: 404, title: "Not Found", detail: "" });
};

describe("the public pages", () => {
  it("the metadata is fetched without cookies", async () => {
    const meta = await generateMetadata(params("7"));
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith("/v2/marknad/7", {
      byHost: true,
      credentials: "omit",
    });
    expect(meta.title).toBe("Testa");
    expect(meta.openGraph?.images).toEqual([
      "/api/v2/marknad/7/bild/p1?s=stor",
    ]);
  });

  it('is titled "Annons" when an outsider cannot see the ad', async () => {
    answer = gone;
    expect(await generateMetadata(params("7"))).toEqual({ title: "Annons" });
    expect(await generateMetadata(params("x"))).toEqual({ title: "Annons" });
  });

  it("answers not found for a removed ad, and for an address that is no number", async () => {
    await expect(AdPage(params("x"))).rejects.toThrow("NOT_FOUND");
    expect(api).not.toHaveBeenCalledWith(
      expect.stringMatching("x"),
      expect.anything(),
    );
    answer = gone;
    await expect(AdPage(params("7"))).rejects.toThrow("NOT_FOUND");
    render(await Gone());
    expect(
      screen.getByRole("heading", { name: "Annonsen finns inte längre" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Se alla annonser" })
        .getAttribute("href"),
    ).toBe("/annonser");
  });

  it("has no link to the ads when the feature is off", async () => {
    enabled = false;
    await expect(ListPage()).rejects.toThrow("NOT_FOUND");
    await expect(AdPage(params("7"))).rejects.toThrow("NOT_FOUND");
    await expect(RulesPage()).rejects.toThrow("NOT_FOUND");
    render(await Gone());
    expect(
      screen.getByRole("heading", { name: "Sidan kunde inte hittas" }),
    ).toBeTruthy();
    expect(document.querySelector("a[href^='/annonser']")).toBeNull();
  });

  it("lists with the source of the towns", async () => {
    answer = async () => ({ ads: [listing()] });
    render(await ListPage());
    expect(screen.getByText("Orter: GeoNames, CC BY 4.0")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Testa");
  });
});
