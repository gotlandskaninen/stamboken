// @vitest-environment node
import { describe, expect, it } from "vitest";
import { keepFilmFiles } from "@/hooks/checkFilm";

// A new file on a saved post. Payload would remove the old one before it validates (#753).
const swap = (
  saved: { film?: string | null; mimeType: string },
  mimetype: string,
) =>
  keepFilmFiles({
    operation: "update",
    args: { id: 1, data: {} },
    req: {
      file: { mimetype },
      payload: { findByID: async () => saved },
      t: (key: string) => key,
    },
  } as never);

describe("a video's file is never replaced, in or out", () => {
  it.each([
    ["a film", { film: "x", mimeType: "video/mp4" }, "video/mp4"],
    ["an mp4 whose film name is gone", { mimeType: "video/mp4" }, "image/png"],
    ["an image given a video", { mimeType: "image/png" }, "video/mp4"],
  ])("%s", async (_, saved, mimetype) => {
    await expect(swap(saved, mimetype)).rejects.toThrow();
  });

  it("lets an image take another image", async () => {
    await expect(
      swap({ mimeType: "image/png" }, "image/jpeg"),
    ).resolves.toBeUndefined();
  });
});
