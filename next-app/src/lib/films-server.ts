import { getPayload } from "payload";
import config from "@payload-config";
import { REPORT_FILM, type Films } from "./films";

// Read at every page view, never cached: a read in flight while a file is replaced could cache the deleted url.
async function loadFilms(): Promise<Films> {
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
    // The still's own post may have got another kind of file since it was picked.
    const still =
      typeof filmStill === "object" && filmStill?.mimeType?.startsWith("image/")
        ? filmStill.url
        : undefined;
    formats[filmFormat] ??= { url, poster: still || undefined };
  }
  return films;
}

/** The films in the media library; none when the CMS fails or is slow, so the page never waits for a film. */
export async function getFilms(): Promise<Films> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      loadFilms(),
      new Promise<Films>((resolve) => {
        timer = setTimeout(resolve, 2000, {});
      }),
    ]);
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the pages for the yearly report have a film to link to. */
export async function hasReportFilm(): Promise<boolean> {
  return !!(await getFilms())[REPORT_FILM];
}
