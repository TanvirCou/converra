import {
  canvasToBlob,
  imageToDataUrl,
  loadImage,
  validateImageFile,
} from "./workspace-logo";

const MAX_SIDE = 640;

/** The size to draw at: never larger than the original, never cropped. */
export function fitWithin(width: number, height: number, side = MAX_SIDE) {
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** JPEG has no transparency, which would otherwise turn black. */
function whiten(context: CanvasRenderingContext2D) {
  context.fillStyle = "#fff";
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
}

/** Shrinks a photo in the browser, so a phone picture uploads in a moment. */
export async function prepareProductImage(file: File): Promise<string> {
  const problem = validateImageFile(file, "Picture", 15);
  if (problem) throw new Error(problem);
  const image = await loadImage(file);
  try {
    const { width, height } = fitWithin(image.width, image.height);
    // JPEG, because WhatsApp and Instagram do not show WebP as a photo.
    return await imageToDataUrl(
      width,
      height,
      (context) => {
        whiten(context);
        context.drawImage(image, 0, 0, width, height);
      },
      "image/jpeg",
    );
  } finally {
    if ("close" in image && typeof image.close === "function") image.close();
  }
}

/** A name every storage and messaging service accepts. */
export const pictureFileName = (name: string) =>
  `${
    name
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
      .trim()
      .slice(0, 60)
      .trim() || "Product"
  }.jpg`;

/** The picture as a JPEG file, whatever it was kept as. */
export async function pictureToSend(
  dataUrl: string,
  name: string,
): Promise<File> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing is unavailable");
  whiten(context);
  context.drawImage(image, 0, 0);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
  return new File([blob], pictureFileName(name), { type: "image/jpeg" });
}
