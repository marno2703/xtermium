// What the file editor (TextFile.svelte) draws around its text field: the tab sizes it offers,
// where indent guides stand, how a line's spaces and tabs are marked, and which line a scroll
// position falls in. Plain functions, so they can be tested without a page.

export type TabSize = 2 | 4 | 8;
export const TAB_SIZES: readonly TabSize[] = [2, 4, 8];

/** A tab size from the settings: 2, 4 or 8; anything else is 4. */
export function tabSize(n: unknown): TabSize {
  return TAB_SIZES.find((t) => t === n) ?? 4;
}

/** The longest text that is wrapped (its length, in characters): a bigger file is laid out by
 *  the browser too slowly to follow typing. */
export const WRAP_LIMIT = 1024 * 1024;
export const canWrap = (length: number) => length <= WRAP_LIMIT;

/** Guides are drawn in the first this many columns of a line only: 512 columns is a screen of 4K
 *  in a small font, so none that could be seen is left out, and a line of a million spaces gets
 *  a few hundred guides rather than a few hundred thousand. */
export const MAX_COLUMNS = 512;

/** How many columns the spaces and tabs at the start of `line` take, counted up to `limit`; a tab
 *  goes on to the next tab stop, as the field draws it. */
export function indentWidth(line: string, tab: number, limit = Infinity): number {
  let col = 0;
  for (let i = 0; i < line.length && col < limit; i++) {
    if (line[i] === " ") col++;
    else if (line[i] === "\t") col += tab - (col % tab);
    else break;
  }
  return Math.min(col, limit);
}

/** The columns where a guide is drawn: each tab stop inside the line's indentation, from 0, up to
 *  `MAX_COLUMNS`. */
export function guideColumns(line: string, tab: number): number[] {
  const width = indentWidth(line, tab, MAX_COLUMNS);
  const out: number[] = [];
  for (let c = 0; c < width; c += tab) out.push(c);
  return out;
}

/** A run of text, a single space (`sp`) or a single tab: those two get a mark drawn over them. */
export type Piece = [kind: "" | "sp" | "tab", text: string];

/** `text` cut so every space and tab stands alone; the rest stays in runs. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== " " && c !== "\t") continue;
    if (i > from) out.push(["", text.slice(from, i)]);
    out.push([c === " " ? "sp" : "tab", c]);
    from = i + 1;
  }
  if (from < text.length) out.push(["", text.slice(from)]);
  return out;
}

/** The last of `count` lines that starts at or above `y`, when line i starts at `start(i)`
 *  (rising): where a scroll position falls. */
export function lineAt(start: (i: number) => number, count: number, y: number): number {
  let [lo, hi] = [0, count - 1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (start(mid) <= y) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** A line's coloured runs with every space and tab of its first `limit` characters cut out as a
 *  piece of its own, tagged `sp` or `tab` (the third item; "" for any other text). */
export function marked(spans: [cls: string, text: string][], limit = 2000): [cls: string, text: string, kind: string][] {
  const out: [string, string, string][] = [];
  let room = limit;
  for (const [cls, run] of spans) {
    const head = run.slice(0, Math.max(0, room));
    room -= head.length;
    for (const [kind, text] of pieces(head)) out.push([cls, text, kind]);
    if (head.length < run.length) out.push([cls, run.slice(head.length), ""]);
  }
  return out;
}
