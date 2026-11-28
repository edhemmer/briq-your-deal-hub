// Copies the open-source Tesseract OCR engine and English model into public/ocr so the app
// serves them itself. Screenshots are read on the user's device; nothing is uploaded.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const out = join(process.cwd(), "public", "ocr");
mkdirSync(out, { recursive: true });
const tesseractDir = dirname(require.resolve("tesseract.js/package.json"));
const coreDir = dirname(require.resolve("tesseract.js-core/package.json"));
const dataDir = dirname(require.resolve("@tesseract.js-data/eng/package.json"));
const files = [
  [join(tesseractDir, "dist", "worker.min.js"), "worker.min.js"],
  [join(coreDir, "tesseract-core-simd-lstm.wasm.js"), "tesseract-core-simd-lstm.wasm.js"],
  [join(coreDir, "tesseract-core-lstm.wasm.js"), "tesseract-core-lstm.wasm.js"],
  [join(dataDir, "4.0.0_best_int", "eng.traineddata.gz"), "eng.traineddata.gz"],
];
for (const [from, name] of files) {
  if (!existsSync(from)) throw new Error(`OCR asset missing: ${from}`);
  copyFileSync(from, join(out, name));
}
console.log(`OCR assets ready in public/ocr (${files.length} files).`);
