// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getFilms, hasReportFilm } from "@/lib/films-server";

const find = vi.hoisted(() => vi.fn());
// A cache that keeps the first answer, as a read in flight during a delete could leave one (#753).
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => {
    let hit: Promise<unknown> | undefined;
    return () => (hit ??= fn());
  },
}));
vi.mock("@payload-config", () => ({ default: {} }));
vi.mock("payload", () => ({ getPayload: async () => ({ find }) }));

const file = (url: string, filmFormat = "staende") => ({
  film: "sa-gor-du-arsrapporten",
  filmFormat,
  url,
});

afterEach(() => {
  vi.useRealTimers();
  find.mockReset();
});

describe("the films read from the media library", () => {
  it("keeps the file saved last, and reads again at every call", async () => {
    find.mockResolvedValueOnce({
      docs: [
        {
          ...file("/ny.mp4"),
          filmStill: { url: "/ny.jpg", mimeType: "image/jpeg" },
        },
        file("/gammal.mp4"),
        {
          ...file("/l.mp4", "liggande"),
          filmStill: { url: "/x.mp4", mimeType: "video/mp4" },
        },
      ],
    });
    expect(await getFilms()).toEqual({
      "sa-gor-du-arsrapporten": {
        staende: { url: "/ny.mp4", poster: "/ny.jpg" },
        liggande: { url: "/l.mp4", poster: undefined },
      },
    });
    find.mockResolvedValueOnce({ docs: [] });
    expect(await hasReportFilm()).toBe(false);
  });

  it("has none when the CMS fails", async () => {
    find.mockRejectedValueOnce(new Error("down"));
    expect(await getFilms()).toEqual({});
  });

  it("has none when the CMS hangs, so that the page is shown", async () => {
    vi.useFakeTimers();
    find.mockReturnValueOnce(new Promise(() => {}));
    const films = getFilms();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await films).toEqual({});
  });
});
