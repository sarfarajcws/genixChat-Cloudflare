import { LIMITS } from "../lib/constants.js";

const canvasToBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Resizes/compresses a picked photo into a square avatar of at most 64 KB, on the device.
 * Center-crops, then steps quality and size down until it fits. Uses WebP when the browser can
 * encode it, JPEG otherwise. The original file never leaves the device.
 */
export async function prepareAvatar(file) {
  if (!file?.type?.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 25 * 1024 * 1024) throw new Error("That image is too large to process.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("That image couldn't be read. Try a JPEG or PNG.");
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;

  for (const size of [320, 256, 192, 128]) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
    for (const quality of [0.86, 0.75, 0.62, 0.5]) {
      let blob = await canvasToBlob(canvas, "image/webp", quality);
      if (!blob || blob.type !== "image/webp") blob = await canvasToBlob(canvas, "image/jpeg", quality);
      if (blob && blob.size <= LIMITS.AVATAR_MAX_BYTES) {
        bitmap.close?.();
        return blob;
      }
    }
  }
  bitmap.close?.();
  throw new Error("Couldn't make that image small enough. Try another one.");
}
