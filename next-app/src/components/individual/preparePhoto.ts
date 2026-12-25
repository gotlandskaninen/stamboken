/** The server's limit per file. */
export const MAX_FILE_SIZE = 25 * 1024 * 1024;

/**
 * The photo as it is sent: without the tick at most 1 600 px and about 500 kB, with it 4 000 px and no size
 * limit, for print. What the browser cannot read (HEIC) goes as it is.
 */
export async function preparePhoto(
  input: Blob,
  ticked: boolean,
): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(input, {
      imageOrientation: "from-image",
    });
  } catch {
    return input;
  }
  const side = ticked ? 4000 : 1600;
  const ratio = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * ratio);
  canvas.height = Math.round(bitmap.height * ratio);
  // iPhones run out of canvas memory with eight large photos: give it back at once
  const free = () => {
    canvas.width = 0;
    canvas.height = 0;
  };
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    free();
    return input;
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close(); // phone photos are large: free the pixels at once
  const encode = (quality: number) =>
    new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
  let quality = ticked ? 0.85 : 0.8;
  let blob = await encode(quality);
  while (!ticked && blob && blob.size > 500 * 1024 && quality > 0.3) {
    quality -= 0.1;
    blob = await encode(quality);
  }
  free();
  return blob ?? input;
}
