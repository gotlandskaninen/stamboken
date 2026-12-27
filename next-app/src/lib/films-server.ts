import { unstable_cache } from "next/cache";
import { getPayload } from "payload";
import config from "@payload-config";
import { REPORT_FILM, type Films } from "./films";

const loadFilms = unstable_cache(
  async (): Promise<Films> => {
    const payload = await getPayload({ config });
    const { docs } = await payload.find({
      collection: "media",
      where: { film: { exists: true }, mimeType: { equals: "video/mp4" } },
      sort: "-updatedAt",
      depth: 1, // the still's url
      pagination: false,
    });
    const films: Films = {};
    for (const { film, filmFormat, filmStill, url } of docs) {
      if (!film || !filmFormat || !url) continue;
      const formats = (films[film] ??= {});
      // Two files for the same place: the one saved last is shown.
      formats[filmFormat] ??= {
        url,
        poster:
          (filmStill && typeof filmStill === "object" && filmStill.url) ||
          undefined,
      };
    }
    return films;
  },
  ["films"],
  // Expired by every change in the media library (hooks/revalidateCache.ts).
  { tags: ["films"] },
);

/** The films in the media library; none when the CMS does not answer (never cached). */
export async function getFilms(): Promise<Films> {
  try {
    return await loadFilms();
  } catch {
    return {};
  }
}

/** Whether the pages for the yearly report have a film to link to. */
export async function hasReportFilm(): Promise<boolean> {
  return !!(await getFilms())[REPORT_FILM];
}
