// Copies the OCR engine and its models into the app, so nothing is ever fetched from the
// internet. Runs before `dev` and `build`; the copies are git-ignored.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const models = join(root, 'apps/desktop/ocr-models');
const ort = join(root, 'node_modules/onnxruntime-web/dist');
const out = join(root, 'apps/desktop/public/ocr');
mkdirSync(out, { recursive: true });

// The PC reads with the small models and the phone with the tiny ones. Tauri says which it's
// building for; in the browser either may be wanted.
const platform = process.env.TAURI_ENV_PLATFORM;
const unused = platform === 'windows' ? /-tiny\./ : platform === 'android' ? /-small\./ : /^$/;

const files = [
  ...readdirSync(models).filter((f) => /\.(onnx|txt)$/.test(f) && !unused.test(f)).map((f) => join(models, f)),
  join(ort, 'ort-wasm-simd-threaded.mjs'),
  join(ort, 'ort-wasm-simd-threaded.wasm'),
];
const names = new Set(files.map((f) => f.replace(/^.*[\\/]/, '')));
for (const old of readdirSync(out)) if (!names.has(old)) rmSync(join(out, old));
for (const f of files) copyFileSync(f, join(out, f.replace(/^.*[\\/]/, '')));
