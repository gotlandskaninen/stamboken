import { ValidationError, type CollectionBeforeOperationHook } from "payload";

/**
 * Payload removes the old file before it validates and writes, so any refused
 * or failed save would lose it, and a player that has it open would break. A
 * video's file is therefore never replaced, in or out, with or without a film
 * name on it: a new film is a post of its own.
 */
export const keepFilmFiles: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if (operation !== "update" || !req.file) return;
  const { id } = args as { id?: number | string };
  const refuse = (path: string, message: string) => {
    throw new ValidationError(
      { collection: "media", errors: [{ path, message }] },
      req.t,
    );
  };
  // A bulk change would remove every matching post's file.
  if (!id) return refuse("file", "Byt en fil i taget.");
  const saved = await req.payload.findByID({
    collection: "media",
    id,
    depth: 0,
    req,
  });
  // On the name's field: the form has no field for the file, and would hide the message.
  if (
    saved.film ||
    saved.mimeType === "video/mp4" ||
    req.file.mimetype === "video/mp4"
  )
    refuse(
      "film",
      "En videofil byts inte ut eller in här. Ladda upp den nya filen som en egen post och radera sedan den gamla.",
    );
};
