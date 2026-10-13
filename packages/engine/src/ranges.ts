export class RangeParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RangeParseError';
  }
}

/**
 * Parse a range string like "1-3,5,8-" into groups of 0-based page indices.
 * Each comma-separated part is one group (= one output file when splitting).
 * Forms: "5", "2-4", "8-" (to the end), "-3" (from the start).
 */
export function parseRanges(input: string, total: number): number[][] {
  const parts = input
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new RangeParseError('Enter at least one page or range.');

  return parts.map((part) => {
    const m = /^(\d*)\s*(-)?\s*(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new RangeParseError(`Cannot read "${part}".`);
    const hasDash = m[2] !== undefined;
    const start = m[1] ? Number(m[1]) : 1;
    const end = hasDash ? (m[3] ? Number(m[3]) : total) : start;

    if (start < 1 || end < 1) throw new RangeParseError(`Pages start at 1 ("${part}").`);
    if (start > total || end > total) {
      throw new RangeParseError(`"${part}" is outside the document (${total} pages).`);
    }
    if (start > end) throw new RangeParseError(`"${part}" goes backwards.`);

    const out: number[] = [];
    for (let i = start; i <= end; i++) out.push(i - 1);
    return out;
  });
}

/** Flat, de-duplicated, ascending 0-based indices (for "select these pages"). */
export function parsePageSelection(input: string, total: number): number[] {
  return [...new Set(parseRanges(input, total).flat())].sort((a, b) => a - b);
}
