import * as ort from 'onnxruntime-web/wasm';
import { readPicture, type Networks, type TextLine } from './ocrEngine';
import { borderBox } from './ocrRules';

/**
 * Runs the reading engine off the main thread. Everything it loads is bundled in /ocr (see
 * scripts/copy-ocr-assets.mjs): nothing is fetched from the internet.
 */

export interface OcrRequest {
  id: number;
  pixels: ArrayBuffer;
  width: number;
  height: number;
  /** The phone's smaller, faster models. */
  small: boolean;
  /** Use several threads where the page allows it. */
  threads: boolean;
}
export type OcrReply = { id: number; lines: TextLine[] } | { id: number; error: string };

const asset = (name: string) => new URL(`/ocr/${name}`, self.location.origin).href;

/** Threads that can't start never say so. */
const START_MS = 20_000;

let nets: Promise<Networks> | null = null;

async function load(small: boolean, threads: boolean): Promise<Networks> {
  ort.env.logLevel = 'error';
  // Each thread is a worker started by this one, from the engine's own script. From the app's
  // address (tauri.localhost) WebView2 never answers such a request, so it's given from memory.
  const script = await (await fetch(asset('ort-wasm-simd-threaded.mjs'))).text();
  ort.env.wasm.wasmPaths = { mjs: URL.createObjectURL(new Blob([script], { type: 'text/javascript' })), wasm: asset('ort-wasm-simd-threaded.wasm') };
  // Threads need the page to be cross-origin isolated (Tauri's headers on Windows, Vite's in
  // dev). Half the cores at most, so the app and the rest of the PC stay responsive.
  ort.env.wasm.numThreads = threads && self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2))) : 1;
  const size = small ? 'tiny' : 'small';
  const session = async (name: string) =>
    ort.InferenceSession.create(await (await fetch(asset(`${name}-${size}.onnx`))).arrayBuffer(), {
      executionProviders: ['wasm'],
      // Every line is another size: room kept for reuse is mostly wasted.
      enableCpuMemArena: false,
    });
  const [find, read, characters] = await Promise.all([session('find'), session('read'), fetch(asset(`read-${size}.txt`)).then((r) => r.text())]);
  const run = async (s: ort.InferenceSession, planes: Float32Array, dims: number[]) => {
    const out = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', planes, dims) });
    return out[s.outputNames[0]!]!;
  };
  return {
    characters: [...characters.split('\n'), ' '],
    detect: async (planes, w, h) => (await run(find, planes, [1, 3, h, w])).data as Float32Array,
    recognise: async (planes, n, w) => {
      const r = await run(read, planes, [n, 3, 48, w]);
      return { data: r.data as Float32Array, steps: r.dims[1]!, classes: r.dims[2]! };
    },
  };
}

/** The picture without its white border, and where that part was (the rows are moved up in place). */
function withoutBorder(data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) {
  const box = borderBox(new Uint32Array(data.buffer), width, height);
  if (!box) return { picture: { data, width, height }, left: 0, top: 0 };
  for (let y = 0; y < box.height; y++) {
    const from = ((box.top + y) * width + box.left) * 4;
    data.copyWithin(y * box.width * 4, from, from + box.width * 4);
  }
  return { picture: { data: data.subarray(0, box.width * box.height * 4), width: box.width, height: box.height }, left: box.left, top: box.top };
}

self.onmessage = async ({ data }: MessageEvent<OcrRequest>) => {
  try {
    nets ??= Promise.race([
      load(data.small, data.threads),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the OCR engine did not start')), START_MS)),
    ]);
    const networks = await nets;
    const { picture, left, top } = withoutBorder(new Uint8ClampedArray(data.pixels), data.width, data.height);
    const lines = await readPicture(picture, networks);
    for (const l of lines)
      for (const p of [l, ...l.words]) {
        p.x0 += left;
        p.x1 += left;
        p.y0 += top;
        p.y1 += top;
      }
    self.postMessage({ id: data.id, lines } satisfies OcrReply);
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies OcrReply);
  }
};
