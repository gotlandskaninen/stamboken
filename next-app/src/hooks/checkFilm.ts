import { ValidationError, type CollectionBeforeOperationHook } from "payload";
import { FILM_NAMES } from "../lib/films";

export const filmNameError = (film: unknown) =>
  !film ||
  (FILM_NAMES as readonly unknown[]).includes(film) ||
  `Skriv ett av namnen: ${FILM_NAMES.join(", ")}.`;

export const filmFormatError = (film: unknown, format: unknown) =>
  !film ||
  format === "staende" ||
  format === "liggande" ||
  "Välj filmens format.";

/**
 * Payload deletes the old file before it validates the fields, so a refused
 * change would still lose the film. The film is therefore checked here, before
 * a file is written or removed. Its details belong to an mp4 only.
 */
export const checkFilmBeforeFileSwap: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if ((operation !== "create" && operation !== "update") || !req.file) return;
  const { id, data: sent } = args as {
    id?: number | string;
    data?: Record<string, unknown>;
  };
  // A bulk change would remove every matching post's file without the check below.
  if (operation === "update" && !id)
    throw new ValidationError(
      {
        collection: "media",
        errors: [{ path: "file", message: "Byt en fil i taget." }],
      },
      req.t,
    );
  const saved = id
    ? await req.payload.findByID({ collection: "media", id, depth: 0, req })
    : undefined;
  const data: Record<string, unknown> = { ...saved, ...sent };
  if (!data.film) return;

  const errors: { path: string; message: string }[] = [];
  const check = (path: string, result: true | string) => {
    if (result !== true) errors.push({ path, message: result });
  };
  check("alt", !!data.alt || "Skriv en alt-text.");
  check("film", filmNameError(data.film));
  check("filmFormat", filmFormatError(data.film, data.filmFormat));
  // On the name's field: the form has no field for the file, and would hide the message.
  check(
    "film",
    req.file.mimetype === "video/mp4" ||
      "En film är en mp4-fil. Töm Filmens namn för att byta till en annan fil.",
  );
  if (data.filmStill) {
    const { docs } = await req.payload.find({
      collection: "media",
      where: {
        id: { equals: data.filmStill },
        mimeType: { contains: "image" },
      },
      depth: 0,
      limit: 1,
      req,
    });
    check("filmStill", docs.length > 0 || "Stillbilden ska vara en bild.");
  }
  if (errors.length)
    throw new ValidationError({ collection: "media", errors }, req.t);
};
