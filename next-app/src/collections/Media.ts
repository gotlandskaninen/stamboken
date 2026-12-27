import type { CollectionConfig } from "payload";
import { isEditorOrAdmin } from "../access/isEditorOrAdmin";
import { FILM_NAMES, IMAGE_ONLY } from "../lib/films";
import { keepFilmFiles } from "../hooks/checkFilm";
import {
  revalidatePagesAfterMediaChange,
  revalidatePagesAfterMediaDelete,
} from "../hooks/revalidateCache";

export const Media: CollectionConfig = {
  slug: "media",
  hooks: {
    beforeOperation: [keepFilmFiles],
    afterChange: [revalidatePagesAfterMediaChange],
    afterDelete: [revalidatePagesAfterMediaDelete],
  },
  access: {
    create: isEditorOrAdmin,
    read: () => true,
    update: isEditorOrAdmin,
    delete: isEditorOrAdmin,
  },
  upload: {
    mimeTypes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/svg+xml",
      "application/pdf",
      "video/mp4",
    ],
    staticDir: "/app/uppladdningar/cms",
    imageSizes: [
      { name: "thumbnail", width: 400, height: 300, position: "centre" },
      { name: "card", width: 768, height: 512, position: "centre" },
    ],
    filesRequiredOnCreate: true,
  },
  fields: [
    {
      name: "alt",
      type: "text",
      required: true,
      label: "Alt-text",
    },
    {
      name: "caption",
      type: "text",
      label: "Bildtext",
      admin: {
        description:
          "Visas under bilden i sidhuvudet och i brödtexten. Ange ras (gotlandskanin eller mellerudskanin) och gärna teckning.",
      },
    },
    {
      type: "collapsible",
      label: "Film i manualen",
      admin: {
        initCollapsed: true,
        description:
          "Bara för en film (mp4) som ska visas i manualen. Byt en film genom att ladda upp den nya som en egen post med samma namn och format, och radera sedan den gamla. Den nya visas direkt.",
      },
      fields: [
        {
          name: "film",
          type: "text",
          label: "Filmens namn",
          index: true,
          admin: { description: `Ett av namnen: ${FILM_NAMES.join(", ")}.` },
          validate: (
            value: string | null | undefined,
            { data }: { data: { mimeType?: string | null } },
          ) => {
            if (!value) return true;
            if (!(FILM_NAMES as readonly string[]).includes(value))
              return `Skriv ett av namnen: ${FILM_NAMES.join(", ")}.`;
            // Unknown in the form before the first save, known to the server.
            return (
              !data?.mimeType ||
              data.mimeType === "video/mp4" ||
              "En film är en mp4-fil."
            );
          },
        },
        {
          name: "filmFormat",
          type: "select",
          label: "Format",
          options: [
            { label: "Stående (9:16), visas på mobil", value: "staende" },
            { label: "Liggande (16:9), visas på dator", value: "liggande" },
          ],
          validate: (
            value: unknown,
            { siblingData }: { siblingData: { film?: string | null } },
          ) => !siblingData?.film || !!value || "Välj filmens format.",
        },
        {
          name: "filmStill",
          type: "upload",
          relationTo: "media",
          label: "Stillbild",
          filterOptions: IMAGE_ONLY,
          admin: {
            description:
              "Bilden som visas innan någon trycker på spela, i samma format som filmen.",
          },
        },
      ],
    },
  ],
};
