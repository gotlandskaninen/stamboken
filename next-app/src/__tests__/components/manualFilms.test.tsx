import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ManualArticle } from "@/components/manual/ManualArticle";
import { FILM_NAMES, type Films } from "@/lib/films";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const URL = "https://gotlandskaninen.se/stamboken-online/manual#film-";
const FILM = `## Årsrapport\n\n[Film: Så gör du årsrapporten](${URL}sa-gor-du-arsrapporten)\n\nTexten står kvar.\n`;
const BOTH: Films = {
  "sa-gor-du-arsrapporten": {
    staende: { url: "/s.mp4", poster: "/s.jpg" },
    liggande: { url: "/l.mp4", poster: "/l.jpg" },
  },
};

function screenWidth(px: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: px >= Number(/min-width:\s*(\d+)/.exec(query)?.[1]),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}
async function show(markdown: string, films?: Films) {
  const article = await ManualArticle({
    markdown,
    films,
    imageDir: "",
    imageUrl: "",
    partsLabel: "Delar",
  });
  const { rerender, container } = render(article);
  return { container, again: () => rerender(article) };
}
const video = () =>
  screen.getByLabelText<HTMLVideoElement>("Film: Så gör du årsrapporten");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("films in the manual", () => {
  it.each([
    [375, "/s"],
    [1280, "/l"],
  ])("at %i px shows %s with its still, fetched on play", async (px, file) => {
    screenWidth(px);
    await show(FILM, BOTH);
    expect(video().getAttribute("src")).toBe(`${file}.mp4`);
    expect(video().getAttribute("poster")).toBe(`${file}.jpg`);
    expect(video().getAttribute("preload")).toBe("none");
    expect(video().controls).toBe(true);
    expect(screen.queryByRole("link", { name: /^Film/ })).toBeNull();
  });

  it("keeps the file when the phone is turned", async () => {
    screenWidth(375);
    const { again } = await show(FILM, BOTH);
    screenWidth(932);
    again();
    expect(video().getAttribute("src")).toBe("/s.mp4");
  });

  it("uses the only format there is", async () => {
    screenWidth(1280);
    await show(FILM, {
      "sa-gor-du-arsrapporten": { staende: { url: "/s.mp4" } },
    });
    expect(video().getAttribute("src")).toBe("/s.mp4");
  });

  it("leaves only the anchor for a missing film", async () => {
    screenWidth(1280);
    const { container } = await show(FILM);
    expect(container.querySelector("video, figure")).toBeNull();
    expect(
      container.querySelector("#film-sa-gor-du-arsrapporten"),
    ).toBeTruthy();
    expect(screen.queryByText(/^Film/)).toBeNull();
    expect(screen.getByText("Texten står kvar.")).toBeTruthy();
  });

  it("stand first in the report's section, in order, under known names", () => {
    const section = MANUAL.split("#### Årsrapport för en besättning\n")[1];
    const start = section.slice(0, section.indexOf("\nRapporten för ett"));
    const names = [...start.matchAll(/^\[Film: .+\]\((.+)\)$/gm)].map((m) =>
      m[1].replace(URL, ""),
    );
    expect(names).toEqual([...FILM_NAMES]);
  });
});
