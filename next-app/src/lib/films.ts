// The films in the manual. An editor uploads the files to the media library and
// writes the film's name on them; the manual points a film out by the same name.

/** Names an editor can give a film file. A new film gets its name here and a link in the manual. */
export const FILM_NAMES = [
  "forbered-arsrapporten",
  "sa-gor-du-arsrapporten",
  "kopt-kanin-och-kull",
] as const;

export type FilmFile = { url: string; poster?: string };
/** The same film standing (9:16) for a phone and lying (16:9) for a computer. */
export type Film = { staende?: FilmFile; liggande?: FilmFile };
export type Films = Record<string, Film | undefined>;

/** "Se filmen: så gör du årsrapporten" leads to this heading in the manual, where the films stand first. */
export const REPORT_FILM = "sa-gor-du-arsrapporten";
export const REPORT_FILM_ANCHOR = "#årsrapport-för-en-besättning";

/**
 * The film a link in the manual points out, or null for any other link. The
 * link has the site's full address, so that on GitHub it leads to the player.
 */
export function filmInHref(href: unknown): string | null {
  if (typeof href !== "string") return null;
  return (
    /^https:\/\/gotlandskaninen\.se\/stamboken-online\/manual#film-([a-z0-9-]+)$/.exec(
      href,
    )?.[1] ?? null
  );
}

/** The upload fields that show their file as an image: the library also takes mp4 and pdf. */
export const IMAGE_ONLY = { mimeType: { contains: "image" } };
