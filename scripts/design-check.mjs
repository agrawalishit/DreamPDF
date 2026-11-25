/**
 * Design checks: the parts of "does it look and feel right" that a computer can measure.
 * Runs with `npm test` and from the Stop hook in .claude/settings.json.
 *
 *   node scripts/design-check.mjs            check
 *   node scripts/design-check.mjs --list     show every spot counted, by rule and file
 *   node scripts/design-check.mjs --update   lower the allowed counts after fixing some
 *
 * Contrast and undefined colours must be perfect. The other rules started with old spots to
 * fix: design-check.json holds how many each file may still have. Counts only go down; a new
 * spot fails. The rules and the reasons are in .claude/skills/dreampdf-design.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'apps/desktop/src');
const allowedPath = join(root, 'scripts/design-check.json');
const flag = (f) => process.argv.includes(f);
const errors = [];

// ---- colours ------------------------------------------------------------------

/** '#rrggbb' or 'oklch(L C H)' as linear-light sRGB, clipped to what a screen can show. */
export function linear(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [n >> 16, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  }
  const ok = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(color);
  if (!ok) throw new Error(`Can't read the colour "${color}"`);
  const [L, C, H] = ok.slice(1).map(Number);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.min(1, Math.max(0, v)));
}
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** `over` at `alpha` on `under` (screens mix gamma-encoded values). */
const mix = (over, under, alpha) => over.map((v, i) => toLinear(toGamma(v) * alpha + toGamma(under[i]) * (1 - alpha)));
const light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export function contrast(x, y) {
  const [hi, lo] = [light(x), light(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

const css = readFileSync(join(src, 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const themes = {};
for (const [, selector, body] of css.matchAll(/((?:(?::root|\[data-theme='\w+'\])\s*,?\s*)+)\{([^}]*)\}/g)) {
  for (const [, name] of selector.matchAll(/data-theme='(\w+)'/g)) {
    themes[name] ??= {};
    for (const [, key, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) themes[name][key] = value.trim();
  }
}
// Tool and status colours: one set for the light themes (`:root`), one for the dark ones (`.dark`).
const TOOLS = ['tool-arrange', 'tool-delete', 'tool-look', 'tool-new-file', 'tool-stamp', 'tool-secure', 'status'];
const toolColours = {};
for (const [, selector, body] of css.matchAll(/(?:^|\n)(:root|\.dark) \{([^}]*)\}/g))
  for (const [, key, value] of body.matchAll(/--(tool-[\w-]+|status):\s*([^;]+);/g)) (toolColours[selector] ??= {})[key] = value.trim();
for (const t of TOOLS)
  for (const s of [':root', '.dark']) if (!toolColours[s]?.[t]) errors.push(`--${t} has no value in ${s} (index.css)`);

const themeTs = readFileSync(join(src, 'lib/theme.ts'), 'utf8');
const dark = Object.fromEntries([...themeTs.matchAll(/^\s{2}(\w+): \{ label: '[^']+', dark: (true|false)/gm)].map((m) => [m[1], m[2] === 'true']));
const names = Object.keys(dark);
if (names.length < 15) errors.push(`Expected at least 15 themes in lib/theme.ts, found ${names.length}`);

for (const name of names) {
  const t = themes[name];
  if (!t) {
    errors.push(`Theme "${name}" has no palette in index.css`);
    continue;
  }
  const c = (key) => linear(t[key]);
  const need = (what, fg, bg, min) => {
    const got = contrast(fg, bg);
    if (got < min) errors.push(`Contrast, ${name} theme: ${what} is ${got.toFixed(2)}, needs ${min}`);
  };
  for (const ink of ['ink', 'ink-muted', 'ink-faint'])
    for (const ground of ['canvas', 'panel', 'sunken', 'elevated', 'tile']) need(`${ink} on ${ground}`, c(ink), c(ground), 4.5);
  need('white on the main button', [1, 1, 1], c('accent-600'), 4.5);
  need('white on the main button, hovered', [1, 1, 1], c('accent-700'), 4.5);
  // Accent text: accent-700 in light themes, accent-300 in dark ones, also on selected grounds.
  const text = c(dark[name] ? 'accent-300' : 'accent-700');
  for (const ground of ['panel', 'elevated']) need(`accent text on ${ground}`, text, c(ground), 4.5);
  if (dark[name]) need('selected tab', text, mix(c('accent-400'), c('canvas'), 0.18), 4.5);
  need('accent text on a selected row', text, mix(c(dark[name] ? 'accent-400' : 'accent-500'), c('panel'), 0.14), 4.5);
  need('focus ring on panel', c('accent-500'), c('panel'), 3);
  // Tool colours are used for icons (3:1 is enough) and for words (4.5:1), so they meet the stricter one.
  const set = toolColours[dark[name] ? '.dark' : ':root'] ?? {};
  for (const t of TOOLS)
    if (set[t]) for (const ground of ['canvas', 'panel', 'sunken', 'elevated', 'tile']) need(`${t} on ${ground}`, linear(set[t]), c(ground), 4.5);
}

// ---- source files -------------------------------------------------------------

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx|ts|css)$/.test(e.name)) files.push({ path: relative(root, p).split(sep).join('/'), text: readFileSync(p, 'utf8') });
  }
})(src);
const lineOf = (text, i) => text.slice(0, i).split('\n').length;

// Theme colour shades, speeds and sizes that don't exist are silently ignored by Tailwind.
const named = {
  'tool colour': [/\b(?:text|bg|border|ring|fill|stroke|outline)-(tool-[a-z-]+)/g, /--color-([\w-]+):/g],
  speed: [/\bduration-([a-z]+)\b/g, /--transition-duration-([\w-]+):/g],
  'icon size': [/\bsize-(icon-[a-z]+)/g, /--size-([\w-]+):/g],
};
for (const [what, [use, define]] of Object.entries(named)) {
  const known = new Set([...css.matchAll(define)].map((m) => m[1]));
  for (const { path, text } of files)
    if (path.endsWith('.tsx'))
      for (const m of text.matchAll(use)) if (!known.has(m[1])) errors.push(`${path}:${lineOf(text, m.index)} uses the ${what} "${m[1]}", which isn't defined`);
}
const accents = new Set([...css.matchAll(/--color-accent-(\d+)/g)].map((m) => m[1]));
const vars = new Set([...css.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1]));
for (const { path, text } of files) {
  for (const m of text.matchAll(/-accent-(\d+)\b/g))
    if (!accents.has(m[1])) errors.push(`${path}:${lineOf(text, m.index)} uses accent-${m[1]}, which isn't defined`);
  if (path.endsWith('.tsx'))
    for (const m of text.matchAll(/var\(--([\w-]+)[,)]/g))
      if (!vars.has(m[1]) && !text.includes(`'--${m[1]}'`)) errors.push(`${path}:${lineOf(text, m.index)} uses --${m[1]}, which isn't defined`);
}

// ---- counted rules --------------------------------------------------------------

const PALETTE = 'sky|blue|cyan|teal|emerald|green|lime|yellow|amber|orange|red|rose|pink|fuchsia|purple|violet|indigo|slate|gray|zinc|neutral|stone';
const SPEEDS = new Set([90, 160, 260]);
const ICONS = new Set([14, 16, 20]);
const isPhone = (path) => path.includes('/phone/');

const RULES = {
  'plain hover text (title=): use Tooltip': (f) =>
    f.path.endsWith('.tsx') && !isPhone(f.path) ? [...f.text.matchAll(/<(?:[a-z]\w*|Button|IconButton)(?=\s)(?:[^<>]|=>)*?\stitle=/g)] : [],
  'raw palette colour: use a tool or status colour': (f) =>
    f.path.endsWith('.tsx') && !isPhone(f.path) ? [...f.text.matchAll(new RegExp(`\\b(?:text|bg|border|ring|fill|stroke|from|to|via)-(?:${PALETTE})-\\d{2,3}\\b`, 'g'))] : [],
  'speed off the list (90, 160, 260 ms)': (f) =>
    isPhone(f.path) || f.path.endsWith('.ts') && !/viewTransition/.test(f.path)
      ? []
      : [...(f.path.endsWith('.css') ? f.text.replace(/\.phone[^{}]*\{[^}]*\}/g, (s) => s.replace(/\d/g, '')) : f.text).matchAll(f.path.endsWith('.css') ? /animation(?:-duration)?:[^;]*?\b(\d{2,})ms/g : /\bduration(?:-|: ?)(\d{2,4})\b/g)].filter((m) => !SPEEDS.has(Number(m[1]))),
  'icon size off the list (14, 16, 20)': (f) =>
    f.path.endsWith('.tsx') && !isPhone(f.path) ? [...f.text.matchAll(/<\w+Icon\b[^>]*?\bwidth=\{(\d+)\}/g)].filter((m) => !ICONS.has(Number(m[1]))) : [],
  'accent text with no dark shade (add dark:text-accent-300)': (f) =>
    f.path.endsWith('.tsx') && !isPhone(f.path)
      ? [...f.text.matchAll(/(?<![:\w-])text-accent-(?:600|700)\b([^'"`]*)/g)].filter((m) => !/dark:(?:[\w-]+:)*text-accent/.test(m[1]))
      : [],
  'button with only an icon and no name': (f) =>
    f.path.endsWith('.tsx')
      ? [...f.text.matchAll(/<(button|Button)\b((?:[^>]|=>)*?)>\s*((?:<\w+Icon\b[^>]*\/>\s*)+)<\/\1>/g)].filter((m) => !/aria-label|aria-labelledby/.test(m[2]))
      : [],
  'text smaller than 12 px': (f) => (f.path.endsWith('.tsx') ? [...f.text.matchAll(/\btext-\[(\d+(?:\.\d+)?)px\]/g)].filter((m) => Number(m[1]) < 12) : []),
};

const counts = {};
for (const [rule, find] of Object.entries(RULES)) {
  counts[rule] = {};
  for (const f of files) {
    const hits = find(f);
    if (!hits.length) continue;
    counts[rule][f.path] = hits.length;
    if (flag('--list')) for (const h of hits) console.log(`${f.path}:${lineOf(f.text, h.index + h[0].length)}  ${rule}`);
  }
}

let allowed = {};
try {
  allowed = JSON.parse(readFileSync(allowedPath, 'utf8'));
} catch {
  /* first run */
}
const total = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const first = !Object.keys(allowed).length;
let lowered = 0;
for (const rule of Object.keys(RULES)) {
  for (const [path, n] of Object.entries(counts[rule])) {
    const max = allowed[rule]?.[path] ?? 0;
    if (!first && n > max) errors.push(`${path}: ${n - max} new "${rule}" (${n} now, ${max} allowed). See: node scripts/design-check.mjs --list`);
  }
  lowered += Math.max(0, total(allowed[rule]) - total(counts[rule]));
}

if (flag('--update')) {
  // Only ever lower: a file keeps its old limit if it now has more.
  const next = {};
  for (const rule of Object.keys(RULES)) {
    next[rule] = {};
    for (const [path, n] of Object.entries(counts[rule])) {
      const max = first ? n : Math.min(n, allowed[rule]?.[path] ?? 0);
      if (max > 0) next[rule][path] = max;
    }
  }
  writeFileSync(allowedPath, JSON.stringify(next, null, 2) + '\n');
  console.log('Allowed counts updated.');
}

if (errors.length) {
  console.error(`Design check: ${errors.length} problem${errors.length === 1 ? '' : 's'}\n` + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
const left = Object.keys(RULES).map((r) => `${total(counts[r])} ${r.split(':')[0]}`);
console.log(`Design check passed: ${names.length} themes. Old spots left to fix: ${left.join('; ')}.`);
if (lowered && !flag('--update')) console.log(`${lowered} fewer than allowed: run "node scripts/design-check.mjs --update" to lock that in.`);
