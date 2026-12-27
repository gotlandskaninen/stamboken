import type { Block } from "payload";
import { IMAGE_ONLY } from "../lib/films";

export const GalleryBlock: Block = {
  slug: "gallery",
  labels: { singular: "Galleri", plural: "Gallerier" },
  fields: [
    {
      name: "images",
      type: "array",
      label: "Bilder",
      minRows: 2,
      fields: [
        {
          name: "image",
          type: "upload",
          relationTo: "media",
          filterOptions: IMAGE_ONLY,
          required: true,
        },
        {
          name: "caption",
          type: "text",
          label: "Bildtext",
        },
      ],
    },
  ],
};
