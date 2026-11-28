/**
 * Reads listing screenshots on the user's own device with the open-source Tesseract engine
 * (self-hosted under /ocr). Images never leave the browser and no paid or AI service is used.
 */
type Worker = { recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };

let workerPromise: Promise<Worker> | null = null;

async function getWorker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    const base = `${window.location.origin}/ocr`;
    return (await createWorker("eng", 1, {
      workerPath: `${base}/worker.min.js`,
      corePath: base,
      langPath: base,
      gzip: true,
    })) as unknown as Worker;
  })().catch((error) => {
    workerPromise = null;
    throw error;
  });
  return workerPromise;
}

async function loadImage(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Grayscale + contrast stretch, and invert dark-mode screenshots so text is dark on light.
 * This is what lets colored banners like "Price cut: $17K" read reliably.
 */
function prepare(image: ImageBitmap | HTMLImageElement): HTMLCanvasElement {
  const width = "naturalWidth" in image ? image.naturalWidth : image.width;
  const height = "naturalHeight" in image ? image.naturalHeight : image.height;
  const scale = width < 900 ? 2 : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = frame.data;
  const gray = new Uint8ClampedArray(px.length / 4);
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j += 1) {
    const g = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
    gray[j] = g;
    sum += g;
    if (g < min) min = g;
    if (g > max) max = g;
  }
  const dark = sum / gray.length < 110;
  const range = Math.max(1, max - min);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 1) {
    let g = ((gray[j] - min) * 255) / range;
    if (dark) g = 255 - g;
    px[i] = px[i + 1] = px[i + 2] = g;
  }
  ctx.putImageData(frame, 0, 0);
  return canvas;
}

export type OcrProgress = (done: number, total: number) => void;

/** Text from one or more listing screenshots, in order. */
export async function readListingScreenshots(files: File[], onProgress?: OcrProgress): Promise<string> {
  const images = files.filter((f) => f.type.startsWith("image/")).slice(0, 8);
  if (!images.length) return "";
  const worker = await getWorker();
  const parts: string[] = [];
  for (let i = 0; i < images.length; i += 1) {
    onProgress?.(i, images.length);
    const bitmap = await loadImage(images[i]);
    const { data } = await worker.recognize(prepare(bitmap));
    parts.push(data.text);
  }
  onProgress?.(images.length, images.length);
  return parts.join("\n");
}
