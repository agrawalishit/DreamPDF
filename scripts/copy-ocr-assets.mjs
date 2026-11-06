// Copies the OCR engine and its English data into the app, so nothing is ever fetched from the
// internet. Runs before `dev` and `build`; the copies are git-ignored.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/desktop/public/ocr');
mkdirSync(out, { recursive: true });

const from = (pkg, file) => join(dirname(require.resolve(`${pkg}/package.json`, { paths: [join(root, 'node_modules/tesseract.js')] })), file);
const files = [
  [join(root, 'node_modules/tesseract.js/dist/worker.min.js'), 'worker.min.js'],
  [from('tesseract.js-core', 'tesseract-core-relaxedsimd-lstm.wasm.js'), 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  [from('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), 'tesseract-core-simd-lstm.wasm.js'],
  [from('tesseract.js-core', 'tesseract-core-lstm.wasm.js'), 'tesseract-core-lstm.wasm.js'],
  [join(root, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), 'eng.traineddata.gz'],
];
for (const [source, name] of files) copyFileSync(source, join(out, name));
