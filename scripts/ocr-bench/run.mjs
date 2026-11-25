// OCR benchmark: the app's own engine, layout and rules (apps/desktop/src/lib/ocr*.ts) and the
// same models, page size and border cut, in Node. See docs/ocr.md.
//
//   node scripts/ocr-bench/run.mjs                     every made-up page, against the baseline
//   node scripts/ocr-bench/run.mjs --only invoice      pages whose name contains "invoice"
//   node scripts/ocr-bench/run.mjs --show              also print what was read
//   node scripts/ocr-bench/run.mjs --phone             with the phone's smaller models
//   node scripts/ocr-bench/run.mjs --side 1280         long side of the picture for finding lines
//   node scripts/ocr-bench/run.mjs --real "file.pdf" 1-3              a real file (no score)
//   node scripts/ocr-bench/run.mjs --save              make this run the baseline
//
// Node 24 runs the .ts files as they are. Local only: nothing is fetched.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readPicture } from '../../apps/desktop/src/lib/ocrEngine.ts';
import { readingOrder } from '../../apps/desktop/src/lib/ocrLayout.ts';
import { MIN_WORDS, borderBox, isPrint, keepLine, pageConfidence } from '../../apps/desktop/src/lib/ocrRules.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const require = createRequire(join(root, 'apps/desktop/package.json'));
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const ort = await import(pathToFileURL(join(root, 'node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs')).href);

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n) => (flag(n) ? args[args.indexOf(n) + 1] : undefined);

// ---- made-up pages ------------------------------------------------------------

for (const [file, name] of [['times.ttf', 'Serif'], ['arial.ttf', 'Sans'], ['calibri.ttf', 'Calibri'], ['cour.ttf', 'Mono'], ['arialbd.ttf', 'SansBold']])
  if (existsSync(`C:/Windows/Fonts/${file}`)) GlobalFonts.registerFromPath(`C:/Windows/Fonts/${file}`, name);

const TEXT = {
  letter: ['Dear Sir or Madam,', 'I am writing to confirm the meeting on 14 October 2026 at 10:30 am.', 'Please bring the signed copies of both agreements - we need them', 'before the end of the month. Our office is at 221 Baker Street.', 'Phone: +91 98765 43210 & email: office@example.com', 'Yours sincerely,', 'A. K. Sharma'],
  invoice: ['INVOICE No. 2026/1187', 'Date: 04-11-2026', 'Item   Qty   Rate   Amount', 'Resistor 10k   25   2.50   62.50', 'Capacitor 100uF   10   8.00   80.00', 'IC 7400   4   35.00   140.00', '12   450.00   5400.00', 'Subtotal   282.50', 'GST 18%   50.85', 'TOTAL   Rs. 333.35'],
  questions: ["Q1. (a) Define Norton's theorem. [5]", '(b) If R = 10 ohm and V = 20 V, find I.', '2. Solve: x + 5 = 12, so x = 7', 'i) 25%   ii) 50%   iii) 75%   iv) 100%', 'Unit - 3 : AC Circuits (8 marks)'],
  left: ['Semiconductors conduct better', 'when they are heated, because', 'more charge carriers become', 'free to move. Metals behave in', 'the opposite way: resistance', 'rises with temperature.'],
  table: ['Name   Maths   Physics   Total', 'Asha   91   84   175', 'Ravi   78   88   166', 'Meera   95   90   185', 'Kabir   67   72   139', 'Average   82.8   83.5   166.3'],
  dense: Array.from({ length: 26 }, (_, i) => `${i + 1}. The transistor in stage ${i + 3} amplifies the input signal by ${12 + i * 7} times before the filter removes noise above ${40 + i} kHz.`),
  right: ['A diode lets current pass in', 'one direction only. In forward', 'bias the barrier shrinks and', 'current flows easily; in reverse', 'bias almost none flows until', 'the breakdown voltage.'],
};

function rng(seed) {
  let a = seed;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Draw lines of text as a scan or photo. Returns a canvas. */
function drawPage(lines, o = {}) {
  const { font = 'Serif', size = 42, w = 1900, h = 1250, paper = '#ffffff', ink = '#111111', blur = 0, tilt = 0, noise = 0, shadow = 0, turn = 0, columns, title } = o;
  let c = createCanvas(w, h);
  let g = c.getContext('2d');
  g.fillStyle = paper;
  g.fillRect(0, 0, w, h);
  g.save();
  g.translate(w / 2, h / 2);
  g.rotate((tilt * Math.PI) / 180);
  g.translate(-w / 2, -h / 2);
  if (blur) g.filter = `blur(${blur}px)`;
  g.fillStyle = ink;
  g.font = `${size}px ${font}`;
  if (title) g.fillText(title, 140, 150 - size * 1.6);
  const cols = columns ?? [lines];
  cols.forEach((col, n) => col.forEach((l, i) => l.split(/ {3,}/).forEach((cell, k, all) => g.fillText(cell, 140 + n * (w / 2 - 80) + (all.length > 1 ? k * 380 : 0), 150 + i * size * 2.2))));
  g.restore();
  if (shadow) {
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, `rgba(0,0,0,0)`);
    grad.addColorStop(1, `rgba(0,0,0,${shadow})`);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }
  if (noise) {
    const d = g.getImageData(0, 0, w, h);
    const rand = rng(7);
    for (let i = 0; i < d.data.length; i += 4) {
      const n = (rand() - 0.5) * noise;
      for (let k = 0; k < 3; k++) d.data[i + k] = Math.max(0, Math.min(255, d.data[i + k] + n));
    }
    g.putImageData(d, 0, 0);
  }
  if (turn) {
    const t = turn % 180 ? createCanvas(h, w) : createCanvas(w, h);
    const tg = t.getContext('2d');
    tg.translate(t.width / 2, t.height / 2);
    tg.rotate((turn * Math.PI) / 180);
    tg.drawImage(c, -w / 2, -h / 2);
    c = t;
  }
  return c;
}

const photo = { paper: '#d8d2c4', ink: '#3c3c3c', blur: 1.4, tilt: 0.6, noise: 24 };
const flatCols = [...TEXT.left, ...TEXT.right];
/** [name, text it should give, canvas]. */
const cases = [
  ...['letter', 'invoice', 'questions'].flatMap((k) => [
    [`${k} clean`, TEXT[k], () => drawPage(TEXT[k])],
    [`${k} photo`, TEXT[k], () => drawPage(TEXT[k], photo)],
    [`${k} bad photo`, TEXT[k], () => drawPage(TEXT[k], { ...photo, blur: 2.4, tilt: 1, noise: 50 })],
  ]),
  ['letter sans', TEXT.letter, () => drawPage(TEXT.letter, { font: 'Sans' })],
  ['letter mono', TEXT.letter, () => drawPage(TEXT.letter, { font: 'Mono', size: 32 })],
  ['letter small (about 7 pt)', TEXT.letter, () => drawPage(TEXT.letter, { size: 24 })],
  ['letter low resolution', TEXT.letter, () => drawPage(TEXT.letter, { size: 17, w: 760, h: 500 })],
  ['letter shadow', TEXT.letter, () => drawPage(TEXT.letter, { ...photo, shadow: 0.55 })],
  ['letter tilted 3', TEXT.letter, () => drawPage(TEXT.letter, { tilt: 3, h: 1400 })],
  ['letter tilted 8', TEXT.letter, () => drawPage(TEXT.letter, { tilt: 8, h: 1600 })],
  ['letter sideways', TEXT.letter, () => drawPage(TEXT.letter, { turn: 90 })],
  ['letter upside down', TEXT.letter, () => drawPage(TEXT.letter, { turn: 180 })],
  ['letter white on black', TEXT.letter, () => drawPage(TEXT.letter, { paper: '#101010', ink: '#f4f4f4' })],
  ['letter light grey ink', TEXT.letter, () => drawPage(TEXT.letter, { ink: '#a8a8a8' })],
  ['letter coloured paper', TEXT.letter, () => drawPage(TEXT.letter, { paper: '#ffe98a' })],
  ['letter tilted 15', TEXT.letter, () => drawPage(TEXT.letter, { tilt: 15, h: 1900 })],
  ['letter sideways left', TEXT.letter, () => drawPage(TEXT.letter, { turn: 270 })],
  ['letter sideways photo', TEXT.letter, () => drawPage(TEXT.letter, { ...photo, turn: 90 })],
  ['dense page', TEXT.dense, () => drawPage(TEXT.dense, { size: 26, w: 1900, h: 1700 })],
  ['table', TEXT.table, () => drawPage(TEXT.table)],
  ['table photo', TEXT.table, () => drawPage(TEXT.table, photo)],
  ['two columns', flatCols, () => drawPage([], { columns: [TEXT.left, TEXT.right], size: 36 })],
  ['two columns photo', flatCols, () => drawPage([], { ...photo, columns: [TEXT.left, TEXT.right], size: 36 })],
  ['two columns tilted 5', flatCols, () => drawPage([], { tilt: 5, h: 1500, columns: [TEXT.left, TEXT.right], size: 36 })],
  ['columns under a title', ['Semiconductors and the junction diode explained', ...flatCols], () => drawPage([], { title: 'Semiconductors and the junction diode explained', columns: [TEXT.left, TEXT.right], size: 36 })],
];

// ---- as the app does it ---------------------------------------------------------

/** An image opened in DreamPDF: on a white A4 page with its margin, at 300 DPI (9 MP at most). */
function asPage(img) {
  const land = img.width > img.height;
  const [pw, ph] = land ? [842, 595] : [595, 842];
  const s = Math.min(300 / 72, Math.sqrt(9_000_000 / (pw * ph)));
  const c = createCanvas(Math.round(pw * s), Math.round(ph * s));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  const k = Math.min((pw - 48) / img.width, (ph - 48) / img.height) * s;
  g.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
  return c;
}

function cut(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const b = borderBox(new Uint32Array(d.buffer, d.byteOffset, d.byteLength / 4), c.width, c.height);
  if (!b) return c;
  const o = createCanvas(b.width, b.height);
  o.getContext('2d').drawImage(c, b.left, b.top, b.width, b.height, 0, 0, b.width, b.height);
  return o;
}

async function read(page) {
  const c = cut(page);
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const t0 = performance.now();
  const all = await readPicture({ data, width: c.width, height: c.height }, nets, Number(value('--side') ?? 1600));
  const ms = performance.now() - t0;
  const confidence = pageConfidence(all);
  const kept = readingOrder(all.filter((l) => keepLine(l, isPrint(confidence))));
  const words = kept.reduce((n, l) => n + l.words.length, 0);
  const text = (l) => l.words.map((w) => w.text).join(' ');
  return {
    lines: words >= MIN_WORDS ? kept.map(text) : [],
    confidence,
    words: words >= MIN_WORDS ? words : 0,
    ms,
    raw: readingOrder(all).map((l) => `${String(Math.round(l.confidence)).padStart(3)} ${keepLine(l, isPrint(confidence)) ? ' ' : '-'} ${text(l)}`),
  };
}

// ---- scores ---------------------------------------------------------------------

const squash = (t) => t.replace(/\s+/g, '');
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
/** Characters right and in the right order (spaces ignored), and words found anywhere. */
function score(truth, got) {
  const t = squash(truth.join(''));
  const chars = Math.max(0, 1 - distance(t, squash(got.join(''))) / t.length);
  const pool = got.join(' ').split(/\s+/);
  const want = truth.join(' ').split(/\s+/);
  let hit = 0;
  for (const w of want) {
    const i = pool.indexOf(w);
    if (i >= 0) {
      pool.splice(i, 1);
      hit++;
    }
  }
  return { chars: Math.round(chars * 100), words: Math.round((hit / want.length) * 100), extra: pool.filter(Boolean).length };
}

// ---- real files -----------------------------------------------------------------

async function* realPages(file, range) {
  if (extname(file).toLowerCase() !== '.pdf') {
    yield [file, asPage(await loadImage(file))];
    return;
  }
  const pdfjs = await import(pathToFileURL(join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0, wasmUrl: pathToFileURL(join(root, 'node_modules/pdfjs-dist/wasm/')).href }).promise;
  const [a, b = a] = (range ?? '1-3').split('-').map(Number);
  for (let n = a; n <= Math.min(b, doc.numPages); n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(300 / 72, Math.sqrt(9_000_000 / (base.width * base.height))) });
    const c = createCanvas(Math.round(vp.width), Math.round(vp.height));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: null, canvasContext: g, viewport: vp }).promise;
    const text = (await page.getTextContent()).items.reduce((k, i) => k + (i.str?.trim().length ?? 0), 0);
    yield [`page ${n}${text >= 25 ? ` (has ${text} characters of real text: the app would not OCR it)` : ''}`, c];
  }
}

// ---- run ------------------------------------------------------------------------

ort.env.wasm.numThreads = 1; // Node can't start the threads the app uses: the app is about 3x faster
ort.env.logLevel = 'error';
const size = flag('--phone') ? 'tiny' : 'small';
const models = join(root, 'apps/desktop/ocr-models');
const session = (name) => ort.InferenceSession.create(readFileSync(join(models, `${name}-${size}.onnx`)), { executionProviders: ['wasm'] });
const [find, recog] = [await session('find'), await session('read')];
const run = async (s, planes, dims) => (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', planes, dims) }))[s.outputNames[0]];
const nets = {
  characters: [...readFileSync(join(models, `read-${size}.txt`), 'utf8').split('\n'), ' '],
  detect: async (planes, w, h) => (await run(find, planes, [1, 3, h, w])).data,
  recognise: async (planes, n, w) => {
    const r = await run(recog, planes, [n, 3, 48, w]);
    return { data: r.data, steps: r.dims[1], classes: r.dims[2] };
  },
};

if (flag('--real')) {
  const range = args[args.indexOf('--real') + 2];
  for await (const [name, page] of realPages(value('--real'), /^\d/.test(range ?? '') ? range : undefined)) {
    const r = await read(page);
    console.log(`\n== ${name}: confidence ${Math.round(r.confidence)} (${isPrint(r.confidence) ? 'print' : 'not print'}), kept ${r.words} words in ${r.lines.length} of ${r.raw.length} lines, ${(r.ms / 1000).toFixed(1)} s`);
    if (!flag('--show')) console.log(r.lines.map((l) => '   ' + l).join('\n'));
    if (flag('--show')) console.log('   everything read, with confidence (- is left out):\n' + r.raw.map((l) => '   ' + l).join('\n'));
  }
} else {
  const base = join(here, 'baseline.json');
  const before = existsSync(base) ? JSON.parse(readFileSync(base, 'utf8')) : {};
  const now = {};
  console.log('page'.padEnd(28), 'conf', 'chars', 'words', 'extra', ' secs', '  (chars before)');
  for (const [name, truth, make] of cases) {
    if (value('--only') && !name.includes(value('--only'))) continue;
    const r = await read(asPage(make()));
    const s = score(truth, r.lines);
    now[name] = { confidence: Math.round(r.confidence), ...s };
    const old = before[name];
    const change = old && old.chars !== s.chars ? `  ${s.chars > old.chars ? 'better' : 'WORSE'} (${old.chars}%)` : '';
    console.log(name.padEnd(28), String(Math.round(r.confidence)).padStart(4), `${s.chars}%`.padStart(5), `${s.words}%`.padStart(5), String(s.extra).padStart(5), (r.ms / 1000).toFixed(1).padStart(5), change);
    if (flag('--show')) console.log(r.lines.map((l) => '     ' + l).join('\n'));
  }
  const n = Object.values(now);
  console.log('\naverage', `chars ${Math.round(n.reduce((a, x) => a + x.chars, 0) / n.length)}%`, `words ${Math.round(n.reduce((a, x) => a + x.words, 0) / n.length)}%`);
  if (flag('--save')) {
    writeFileSync(base, JSON.stringify({ ...before, ...now }, null, 1) + '\n');
    console.log('saved as the baseline');
  }
}
process.exit(0); // the engine keeps Node alive
