import type { CollectionConfig } from "payload";
import { isEditorOrAdmin } from "../access/isEditorOrAdmin";
import { FILM_NAMES } from "../lib/films";
import {
  revalidatePagesAfterMediaChange,
  revalidatePagesAfterMediaDelete,
} from "../hooks/revalidateCache";

export const Media: CollectionConfig = {
  slug: "media",
  hooks: {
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
          "Bara för en film (mp4) som ska visas i manualen. Byt en film genom att öppna den här och ladda upp en ny fil. Den nya visas direkt.",
      },
      fields: [
        {
          name: "film",
          type: "text",
          label: "Filmens namn",
          index: true,
          admin: { description: `Ett av namnen: ${FILM_NAMES.join(", ")}.` },
          validate: (value: string | null | undefined) =>
            !value ||
            (FILM_NAMES as readonly string[]).includes(value) ||
            `Skriv ett av namnen: ${FILM_NAMES.join(", ")}.`,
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
          filterOptions: { mimeType: { contains: "image" } },
          admin: {
            description:
              "Bilden som visas innan någon trycker på spela, i samma format som filmen.",
          },
        },
      ],
    },
  ],
};
