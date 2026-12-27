// The preview of an HTML or Markdown file in the editor tab (TextFile.svelte): a page nobody
// vouched for, shown in a frame that can't run or load anything. Three layers keep it in, each
// enough to stop most of what a hostile page tries:
//   1. Cleaning (`cleanPage`): the text is read by `DOMParser`, which loads nothing, and a new page
//      is built from it out of what is allowed, never by taking things out of what is there.
//   2. The frame's own policy (`POLICY`), first in its head: nothing is fetched but `data:` pictures.
//   3. The sandbox (`SANDBOX`): `allow-same-origin` and no other word, so the app can hear clicks and
//      keep the scroll place. It is safe only while scripts are off, so no word that lets the page
//      run is ever added: preview.test.ts fails on any other word.
// The decisions (what an address, an attribute or a style declaration may be) are plain functions
// tested under node; the walk over the page needs a DOM and is tested in a browser
// (scripts/preview-dom.test.mjs) and in the running app (docs/QA.md).

/** The frame's `sandbox` attribute. Never more than this one word: it is what keeps scripts out. */
export const SANDBOX = "allow-same-origin";

/** The policy the frame's page starts with. Together with the app's own (which a frame made from
 *  text inherits, and which only allows more) it leaves `data:` pictures and the page's own
 *  styles: no fonts, scripts, frames, forms or connections. */
export const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";

/** The longest text that is previewed, in characters: more is laid out too slowly to follow edits. */
export const LIMIT = 2 * 1024 * 1024;

/** This page of the app, as the backend's notes of what is being drawn tell pages apart: a note
 *  from another page of the same window is of one that died (a renderer that crashed). */
export const PAGE = Math.random().toString(36).slice(2) + Date.now().toString(36);

/** The languages (highlight.ts) that have a preview. */
export const previewable = (lang: string) => lang === "html" || lang === "markdown";

/** Whether a file's own name says it is a web page: the only files "Open in browser" hands to the
 *  system (the backend checks the same, preview.rs `page`). Not the editor's language. */
export const isPage = (path: string) => /^.+\.(?:html?|xhtml)$/i.test(path.split(/[\\/]/).pop() ?? "");

// ---- addresses ----

/** What a link may be: a place in the page (`#x`), or `http`, `https` or `mailto` written out by
 *  the URL parser, which leaves nothing in it that doesn't show (spaces, controls and every
 *  character outside ASCII come out as `%xx`, a host in other scripts as `xn--…`). Anything else
 *  (a relative address, `javascript:`, `data:`, `file:`…) is null. */
export function hrefOf(raw: string): string | null {
  // What a browser takes off the ends of an address and out of the middle of it.
  const v = raw.replace(/^[\u0000- ]+|[\u0000- ]+$/g, "").replace(/[\t\n\r]/g, "");
  if (v.startsWith("#")) return /[\u0000-\u001f\u007f]/.test(v) ? null : v;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol === "mailto:") return namesAttachment(u.href) ? null : u.href;
  return ["http:", "https:"].includes(u.protocol) ? u.href : null;
}

/** Whether a `mailto:` address names an attachment, however it is written: percent-escapes are
 *  undone (again, until nothing changes, so `%2561ttachment` is found too) before looking. */
export function namesAttachment(href: string): boolean {
  let text = href;
  for (let i = 0; i < 4; i++) {
    if (/attach/i.test(text)) return true;
    let next: string;
    try {
      next = decodeURIComponent(text);
    } catch {
      // A broken escape: what can be undone is undone one by one.
      next = text.replace(/%([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    }
    if (next === text) break;
    text = next;
  }
  return /attach/i.test(text);
}

/** What a link's question says besides the address: for the web, the site (what comes after any
 *  `name@`, so `https://google.com@evil.com` is read as evil.com), and whether the address starts
 *  with a user name; for mail, who it writes to. */
export function aboutLink(href: string): { mail: boolean; where: string; user: boolean } {
  const u = new URL(href);
  if (u.protocol === "mailto:") {
    let to = u.pathname;
    try {
      to = decodeURIComponent(to);
    } catch {}
    return { mail: true, where: to, user: false };
  }
  return { mail: false, where: u.host, user: !!(u.username || u.password) };
}

/** The id a `#place` link names, as the page's elements spell it. */
export function placeOf(href: string): string {
  const id = href.slice(1);
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

/** Whether `v` is a picture written into the page itself, the only kind that is shown. (SVG is
 *  fine as a picture: one drawn as an image runs nothing and loads nothing.) */
export const dataImage = (v: string) => /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)[;,]/i.test(v.trim());

/** The most pixels one picture in the page may have, and all of them together: a few hundred bytes
 *  of PNG can say 20,000 by 20,000, which the browser then makes room for. */
export const PIXELS = { one: 25_000_000, all: 100_000_000 };

/** The width and height a picture written into the page says it has, read from its first bytes
 *  (PNG, GIF, JPEG, WebP and BMP); null for any other kind, and for one that can't be read. */
export function pictureSize(url: string): [number, number] | null {
  const m = /^data:image\/[\w.+-]+(?:;[\w=.+-]+)*?;base64,/i.exec(url.trim());
  if (!m) return null;
  let b: string;
  try {
    // (64 KB are enough for a JPEG's header, which is where its size is.)
    b = atob(url.trim().slice(m[0].length, m[0].length + 87_384).replace(/\s/g, "").replace(/=+$/, "").slice(0, 87_380));
  } catch {
    return null;
  }
  const u = (at: number) => b.charCodeAt(at);
  const [be16, le16, be32, le32] = [(a: number) => (u(a) << 8) | u(a + 1), (a: number) => u(a) | (u(a + 1) << 8), (a: number) => ((u(a) << 24) | (u(a + 1) << 16) | (u(a + 2) << 8) | u(a + 3)) >>> 0, (a: number) => (u(a) | (u(a + 1) << 8) | (u(a + 2) << 16) | (u(a + 3) << 24)) >>> 0];
  if (b.startsWith("\x89PNG") && b.length >= 24) return [be32(16), be32(20)];
  if (b.startsWith("GIF8") && b.length >= 10) return [le16(6), le16(8)];
  if (b.startsWith("BM") && b.length >= 26) return [le32(18), Math.abs(le32(22) | 0)];
  if (b.startsWith("RIFF") && b.slice(8, 12) === "WEBP" && b.length >= 30) {
    const kind = b.slice(12, 16);
    if (kind === "VP8 ") return [le16(26) & 0x3fff, le16(28) & 0x3fff];
    if (kind === "VP8L") return [1 + ((u(21) | (u(22) << 8)) & 0x3fff), 1 + (((u(22) >> 6) | (u(23) << 2) | (u(24) << 10)) & 0x3fff)];
    if (kind === "VP8X") return [1 + (u(24) | (u(25) << 8) | (u(26) << 16)), 1 + (u(27) | (u(28) << 8) | (u(29) << 16))];
  }
  if (u(0) === 0xff && u(1) === 0xd8) {
    for (let at = 2; at + 9 < b.length && u(at) === 0xff; at += 2 + be16(at + 2)) {
      const marker = u(at + 1);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [be16(at + 7), be16(at + 5)];
      if (marker === 0xd9 || marker === 0xda) break;
    }
  }
  return null;
}

/** Whether a picture written into the page is small enough, adding its pixels to `left.px`. */
export function pictureFits(url: string, left: { n: number; px?: number }): boolean {
  const size = pictureSize(url);
  if (!size) return true;
  const px = size[0] * size[1];
  if (px > PIXELS.one || (left.px ?? 0) + px > PIXELS.all) return false;
  left.px = (left.px ?? 0) + px;
  return true;
}

// ---- styles ----

/** Functions in a value that name something to load, by address or by what the page says. */
const LOADS = /(?:image-set|cross-fade|element|paint|image|src|attr|expression)\s*\(/i;

/** A `url(…)` call, its address in `[1]`. */
const URL_CALL = /url\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)"'\s]*)\s*\)/gi;

/** Whether a style value may stay: every `url()` in it is a picture in the page, and it holds no
 *  other way to name something to load. A value is read as the style sheet's own parser wrote it
 *  (`CSSStyleDeclaration.cssText`), so escapes in a function's name are already resolved; one that
 *  is still there (a backslash with a call) is left out. */
export function valueOk(value: string): boolean {
  if (/\\/.test(value) && /\(/.test(value)) return false;
  if (LOADS.test(value)) return false;
  let read = 0;
  for (const m of value.matchAll(URL_CALL)) {
    const arg = m[1].replace(/^["']|["']$/g, "");
    if (/\\/.test(arg) || !dataImage(arg)) return false;
    read++;
  }
  // A `url(` the pattern didn't read whole (no closing bracket) is no picture either.
  return read === (value.match(/url\(/gi)?.length ?? 0);
}

/** How deep `{`, `(` and `[` nest in `css`, counted so that being wrong can only mean too deep. The
 *  browser's style parser crashes its renderer on `a{` repeated tens of thousands of times, and a
 *  count that a string, a comment, an escape or an unquoted `url(` could mislead would let such a
 *  sheet through. So an opener always counts, and a closer takes one off only where it plainly is
 *  that closer: outside a string and a comment, and only the closer of the bracket opened last (any
 *  other is a stray the parser doesn't act on). What could make a closer something else is not
 *  guessed at: an escape outside a string, a string that a line end or the text's end cuts short, a
 *  comment that isn't closed, an unquoted `url(` with a quote, a bracket, a backslash or a space
 *  inside, or one that isn't closed, make the whole sheet `Infinity` deep, which is left out. Real
 *  sheets hardly ever have those. */
export function cssDepth(css: string): number {
  const open: string[] = [];
  let peak = 0;
  const n = css.length;
  for (let i = 0; i < n; i++) {
    const c = css[i];
    if (c === "\\") return Infinity;
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return Infinity;
      i = end + 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      for (; j < n && css[j] !== c; j++) {
        if (css[j] === "\\") j++;
        else if (css[j] === "\n" || css[j] === "\r" || css[j] === "\f") return Infinity;
      }
      if (j >= n) return Infinity;
      i = j;
    } else if (c === "(" && /url$/i.test(css.slice(Math.max(0, i - 3), i))) {
      let j = i + 1;
      while (j < n && /[ \t\n\r\f]/.test(css[j])) j++;
      if (css[j] === '"' || css[j] === "'") {
        // url("…"): an ordinary bracket round a string.
        open.push(")");
        peak = Math.max(peak, open.length);
      } else {
        // An unquoted address runs to the closing bracket and holds nothing that could be read otherwise.
        const end = css.indexOf(")", j);
        if (end < 0 || /["'(\\\s]|\/\*/.test(css.slice(j, end).trimEnd())) return Infinity;
        i = end;
      }
    } else if (c === "{" || c === "(" || c === "[") {
      open.push(c === "{" ? "}" : c === "(" ? ")" : "]");
      peak = Math.max(peak, open.length);
    } else if ((c === "}" || c === ")" || c === "]") && open[open.length - 1] === c) open.pop();
  }
  return peak;
}

/** What costs the renderer more than the text that asks for it: columns (`column-count: 1000`),
 *  zoom, filters and layers of their own, sticky boxes, long lists of shadows or shapes, and grids
 *  with hundreds of tracks. They are left out of a page, as the pictures are. */
const COSTLY = /^(?:-webkit-)?(?:columns|column-count|column-width|zoom|filter|backdrop-filter|will-change|transform-style|perspective|backface-visibility|counter-(?:reset|increment|set))$/i;
function costly(prop: string, value: string): boolean {
  if (COSTLY.test(prop)) return true;
  if (/^position$/i.test(prop) && /sticky/i.test(value)) return true;
  if (/^(?:box-shadow|text-shadow)$/i.test(prop) && ((value.match(/,/g)?.length ?? 0) > 5 || /\b\d{3,}(?:\.\d+)?(?:px|em|rem)/i.test(value))) return true;
  if (/^(?:clip-path|shape-outside|offset-path)$/i.test(prop) && value.length > 300) return true;
  if (/^(?:grid|grid-template|grid-template-columns|grid-template-rows|grid-template-areas|grid-auto-columns|grid-auto-rows)$/i.test(prop)) {
    if (/subgrid/i.test(value) || value.length > 300) return true;
    for (const m of value.matchAll(/repeat\(\s*(\d+)/gi)) if (+m[1] > 50) return true;
  }
  if (/^font-size$/i.test(prop)) {
    // A size in exponent form is too big for any page; calc() and var() are the page's own risk.
    const m = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(px|pt|em|rem|%)?$/i.exec(value.trim());
    if (m && (/e/i.test(m[1]) || parseFloat(m[1]) > (m[2] === "px" || m[2] === "pt" || !m[2] ? 500 : m[2] === "%" ? 5000 : 50))) return true;
  }
  return false;
}

/** Whether `prop: value` may stay. Custom properties are values nobody has read yet, so they may
 *  hold no address, escape or loading function at all. */
export function declarationOk(prop: string, value: string): boolean {
  if (/^(?:-\w+-)?(?:behavior|binding)$/i.test(prop)) return false;
  if (value.length > BOUNDS.value && !/data:image\//i.test(value)) return false;
  if (costly(prop, value)) return false;
  if (prop.startsWith("--")) return !/\\|url|image|src|element|paint|cross-fade|attr|expression|@import/i.test(value);
  return valueOk(value);
}

/** `<` written so it can't close a `<style>`: inside a string or a name it reads as the same character. */
export const lt = (s: string) => s.replace(/</g, "\\3c ");

/** The declarations of a style block as the style sheet's parser wrote it (`prop: value;`), cut
 *  at the `;` that is outside a string and a bracket. */
export function declarations(css: string): { prop: string; value: string; important: boolean }[] {
  const out: { prop: string; value: string; important: boolean }[] = [];
  let [from, depth, quote] = [0, 0, ""];
  const take = (to: number) => {
    const d = css.slice(from, to);
    const at = d.indexOf(":");
    from = to + 1;
    if (at < 1) return;
    const prop = d.slice(0, at).trim();
    let value = d.slice(at + 1).trim();
    const important = /\s*!\s*important$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important$/i, "");
    if (prop && value) out.push({ prop: prop.startsWith("--") ? prop : prop.toLowerCase(), value, important });
  };
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "\\") i++;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) take(i);
  }
  take(css.length);
  return out;
}

/** What is left of a style block (`cssText`): its declarations that may stay, written as one;
 *  `left` is raised for each that named something to load. */
export function cleanStyle(css: string, left: { n: number; px?: number }): string {
  let out = "";
  for (const d of declarations(css)) {
    if (!/^(?:--[^\s:;{}]+|-?[a-z][a-z0-9-]*)$/i.test(d.prop)) continue;
    if (!declarationOk(d.prop, d.value) || ![...d.value.matchAll(URL_CALL)].every((m) => pictureFits(m[1].replace(/^["']|["']$/g, ""), left))) {
      left.n++;
      continue;
    }
    out += `${d.prop}:${lt(d.value)}${d.important ? "!important" : ""};`;
  }
  return out;
}

// ---- elements and attributes ----

const NS = "http://www.w3.org/1999/xhtml";

/** What stays. A page is built again out of these, with the attributes below; everything else is
 *  taken out (see `GONE`) or, if it only wraps others, replaced by what it holds. */
const KEEP = new Set(
  ("a abbr address area article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer " +
    "h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main map mark nav ol p pre q rp rt ruby s samp section small span strike strong sub summary sup table tbody td tfoot " +
    "th thead time tr tt u ul var wbr").split(" "),
);

/** What goes with everything in it. Counted ones are what a page would have loaded or run. */
const GONE = new Set(
  ("script noembed noframes template iframe frame frameset object embed applet svg math canvas audio video source track title textarea select option optgroup datalist " +
    "button input output meter progress dialog slot portal fencedframe param head link meta base style x-style").split(" "),
);
const COUNTED = new Set("script iframe frame frameset object embed applet svg canvas audio video source portal fencedframe".split(" "));

const ANY = ["id", "class", "lang", "dir", "title", "hidden", "role", "style"];
const CELL = ["align", "valign", "bgcolor", "width", "height", "nowrap"];
/** The attributes each kept element may have, besides `ANY` and `aria-*`. */
const ATTRS: Record<string, string[]> = {
  a: ["href"],
  area: ["href", "alt", "shape", "coords"],
  img: ["src", "alt", "width", "height", "usemap"],
  map: ["name"],
  table: ["border", "cellpadding", "cellspacing", "width", "height", "align", "bgcolor", "summary"],
  td: ["colspan", "rowspan", "headers", "scope", "abbr", ...CELL],
  th: ["colspan", "rowspan", "headers", "scope", "abbr", ...CELL],
  tr: ["align", "valign", "bgcolor"],
  tbody: ["align", "valign"],
  thead: ["align", "valign"],
  tfoot: ["align", "valign"],
  col: ["span", "width", "align", "valign"],
  colgroup: ["span", "width", "align", "valign"],
  ol: ["start", "reversed", "type"],
  ul: ["type"],
  li: ["value", "type"],
  time: ["datetime"],
  del: ["datetime"],
  ins: ["datetime"],
  details: ["open"],
  font: ["color", "face", "size"],
  body: ["bgcolor", "text", "link", "vlink", "alink"],
  hr: ["align", "size", "width", "noshade", "color"],
  br: ["clear"],
  pre: ["width"],
  div: ["align"],
  p: ["align"],
  h1: ["align"],
  h2: ["align"],
  h3: ["align"],
  h4: ["align"],
  h5: ["align"],
  h6: ["align"],
};
/** Words, colours and sizes: nothing an address or a script could be written in. */
const PLAIN = /^(?:[\w#%.\s,+-]|(?:rgba?|hsla?)\([\d\s.,%/-]*\)){0,64}$/;
/** Attributes whose value is free text. */
const TEXT = new Set(["title", "alt", "abbr", "summary", "class"]);

/** What an attribute of a kept element is in the new page, or null when it stays out. `left` is
 *  raised for a picture it names that isn't in the page. (`style` is cleaned by the caller.) */
export function attributeOf(tag: string, name: string, value: string, left: { n: number; px?: number }): string | null {
  const n = name.toLowerCase();
  if (n === "background" || n === "srcset") {
    left.n++;
    return null;
  }
  // (A style is cleaned on its own, from the browser's reading of it: `cleanStyle`.)
  if (n === "style") return null;
  if (n === "src") {
    if (tag !== "img") return null;
    const v = value.replace(/[\t\n\r]/g, "");
    if (dataImage(v) && pictureFits(v, left)) return v;
    left.n++;
    return null;
  }
  if (/^aria-[a-z]{1,30}$/.test(n)) return value.length <= 500 ? value : null;
  if (!ANY.includes(n) && !ATTRS[tag]?.includes(n)) return null;
  switch (n) {
    case "id":
      return /^\S{1,100}$/.test(value) ? value : null;
    case "lang":
      return /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/.test(value) ? value : null;
    case "dir":
      return /^(?:ltr|rtl|auto)$/i.test(value) ? value.toLowerCase() : null;
    case "role":
      return /^[a-z-]{1,30}$/.test(value) ? value : null;
    case "hidden":
    case "open":
    case "reversed":
    case "nowrap":
    case "noshade":
      return "";
    case "href":
      return hrefOf(value);
    case "usemap":
      return /^#[\w.-]{1,60}$/.test(value) ? value : null;
    case "name":
      return /^[\w.-]{1,60}$/.test(value) ? value : null;
    case "colspan":
    case "rowspan":
    case "span": {
      // What a table costs is its cells times their spans, and a page needs a few at most.
      const n = parseInt(value, 10);
      return n >= 1 ? String(Math.min(n, BOUNDS.span)) : null;
    }
    case "headers":
    case "datetime":
      return /^[\w\s:.+-]{1,200}$/.test(value) ? value : null;
    default:
      return TEXT.has(n) ? (value.length <= 1000 ? value : null) : PLAIN.test(value) ? value : null;
  }
}

// ---- the page ----

/** Why a file isn't previewed though it is small enough: what a page may nest, hold and cost. The
 *  browser's own parser is quadratic on some shapes (20 KB of `>` in Markdown, 200 KB of unclosed
 *  `<div>`), and it would hold the whole app while it is at it. */
export type Why = "deep" | "many" | "cells" | "slow" | "long";
export class TooBig extends Error {
  why: Why;
  constructor(why: Why) {
    super(why);
    this.why = why;
  }
}
/** What a page may be: open elements at once, elements, time for reading it, the text of its
 *  styles and rules, and the size of what is made of it. */
export const BOUNDS = {
  depth: 200,
  elements: 60_000,
  ms: 500,
  chunk: 4096,
  css: 1 << 20,
  rules: 10_000,
  selector: 1000,
  attributes: 100,
  out: 8 << 20,
  /** Cells of tables, the span of one, and tables inside tables: what a table costs is its cells times its spans. */
  cells: 20_000,
  span: 50,
  tables: 16,
  /** How deep brackets may nest in a style (a real one nests a handful), and how long one value or an inline style may be. */
  nest: 32,
  value: 5000,
  inline: 65_536,
};

/** The text of a `<style>` as the element's text: `<` and `&` written out, so that it can be read
 *  as the text it was. */
const asText = (css: string) => css.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** `html` with every `<style>` made an `<x-style>` (an element that means nothing), its text
 *  written out as text up to its real end tag (`<style>` holds raw text, so a `<` or a `&amp;` in it
 *  is not markup), so that nothing after it is taken into it and nothing in it is lost. Comments and
 *  the other raw-text elements are passed over as they are. What the scan may have taken for
 *  something else is then caught by a last, plain renaming of every `<style` left (its text is then
 *  read as markup, which costs text and nothing else). `cleanPage` reads the style from the new
 *  element, after `cssDepth` has looked at it. */
export function shield(html: string): string {
  const scan = /<!--|<(script|textarea|title|xmp|noembed|noframes|iframe|plaintext|style)(?=[\s/>])/gi;
  const startTag = /<style(?:[^>"']|"[^"]*"|'[^']*')*>/iy;
  const endTag = /<\/style(?=[\s/>])[^>]*>?/gi;
  let [out, at] = ["", 0];
  for (let m = scan.exec(html); m; m = scan.exec(html)) {
    const name = m[1]?.toLowerCase();
    if (!name) {
      const end = html.indexOf("-->", m.index + 4);
      scan.lastIndex = end < 0 ? html.length : end + 3;
    } else if (name === "plaintext") scan.lastIndex = html.length;
    else if (name !== "style") {
      const end = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      end.lastIndex = m.index;
      scan.lastIndex = end.exec(html)?.index ?? html.length;
    } else {
      startTag.lastIndex = m.index;
      const tag = startTag.exec(html);
      if (!tag) continue;
      const from = m.index + tag[0].length;
      endTag.lastIndex = from;
      const end = endTag.exec(html);
      const [bodyEnd, after] = end ? [end.index, end.index + end[0].length] : [html.length, html.length];
      out += html.slice(at, m.index) + "<x-style" + tag[0].slice(6) + asText(html.slice(from, bodyEnd)) + "</x-style>";
      at = scan.lastIndex = after;
    }
  }
  return (out + html.slice(at)).replace(/<(\/?)style(?=[\s/>])/gi, "<$1x-style");
}

/** `html` read into a document that loads and runs nothing, a piece at a time: after each piece
 *  the open elements, the elements and the time are looked at, and a page that goes past any of
 *  them is given up at once (`TooBig`) instead of being read to its end. (A document made by
 *  `createHTMLDocument` has no window, so nothing is fetched and no script runs, as with
 *  `DOMParser`; scripts/preview-dom.test.mjs proves it with the hostile page.) */
export function parse(html: string): Document {
  if (html.length > BOUNDS.out) throw new TooBig("long");
  // A `<style>` in a document, even one with no window, is read by the style parser at once, and
  // that one crashes the renderer on a sheet that nests deep: so no style element is made (`shield`).
  html = shield(html);
  const doc = document.implementation.createHTMLDocument("");
  const start = performance.now();
  doc.open();
  for (let at = 0; at < html.length; at += BOUNDS.chunk) {
    doc.write(html.slice(at, at + BOUNDS.chunk));
    // The open elements are the last children down from the root.
    let depth = 0;
    for (let e: Element | null = doc.documentElement; e; e = e.lastElementChild) depth++;
    if (depth > BOUNDS.depth) throw new TooBig("deep");
    if (doc.getElementsByTagName("*").length > BOUNDS.elements) throw new TooBig("many");
    if (performance.now() - start > BOUNDS.ms) throw new TooBig("slow");
  }
  doc.close();
  return doc;
}

/** A page as the frame shows it, and how many pictures, styles and scripts were left out of it. */
export type Cleaned = { html: string; left: number };

/** Lines of coloured runs for a code block of the language written after "language-", or null
 *  when the editor doesn't know it. */
export type Colour = (lang: string, code: string) => [cls: string, text: string][][] | null;

/** `html` as a page that loads and runs nothing, ready for a frame's `srcdoc`. `head` is a style
 *  that goes before the page's own (Markdown's colours); `colour` colours its code blocks; `auto` has
 *  each block take its direction from its own text, as a Markdown file in Arabic needs: a table, a
 *  list and a quote then run right to left with it. */
export function cleanPage(html: string, o: { head?: string; colour?: Colour; auto?: boolean } = {}): Cleaned {
  const src = parse(html);
  const out = document.implementation.createHTMLDocument("");
  out.head.replaceChildren();
  const left: { n: number; px?: number } = { n: 0 };
  // An inline style is looked at as written before the browser reads it (it parses it when `.style` is first used).
  const cssOf = (e: Element) => {
    const raw = e.getAttribute("style") ?? "";
    if (raw.length > BOUNDS.inline || cssDepth(raw) > BOUNDS.nest) return (left.n++, "");
    return cleanStyle((e as HTMLElement).style?.cssText ?? "", left);
  };

  // The page's own element and body keep a few attributes; its head is read for its styles only.
  const give = (from: Element, to: Element, tag: string) => {
    // (Reading the attributes of a tag that has tens of thousands is quadratic: seconds. No page needs
    // more than a few dozen, so such a tag has none.)
    if (from.attributes.length > BOUNDS.attributes) return;
    for (const a of Array.from(from.attributes)) {
      const name = a.name.toLowerCase();
      const v = name === "style" ? cssOf(from) || null : attributeOf(tag, name, a.value, left);
      if (v !== null) to.setAttribute(name, v);
    }
  };
  /** An element that is left out, counted when it is a picture, a style or a script. */
  const leave = (e: Element, tag: string) => {
    const rel = (e.getAttribute("rel") ?? "").toLowerCase();
    if (COUNTED.has(tag) || (tag === "link" && /stylesheet/.test(rel)) || (tag === "input" && (e.getAttribute("type") ?? "").toLowerCase() === "image")) left.n++;
  };

  let [nodes, cells, tables] = [0, 0, 0];
  const walk = (from: Node, to: Node, depth: number) => {
    if (depth > BOUNDS.depth) throw new TooBig("deep");
    for (let n = from.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        to.appendChild(out.createTextNode((n as Text).data));
        continue;
      }
      if (n.nodeType !== 1) continue;
      if (++nodes > BOUNDS.elements) throw new TooBig("many");
      const e = n as Element;
      const tag = e.localName;
      if (e.namespaceURI !== NS) {
        if (tag === "svg") left.n++;
        continue;
      }
      if ((tag === "td" || tag === "th") && ++cells > BOUNDS.cells) throw new TooBig("cells");
      if (tag === "table" && tables >= BOUNDS.tables) throw new TooBig("deep");
      if (KEEP.has(tag)) {
        const made = out.createElement(tag);
        give(e, made, tag);
        if (tag === "table") tables++;
        walk(e, made, depth + 1);
        if (tag === "table") tables--;
        to.appendChild(made);
      } else if (tag === "input" && (e.getAttribute("type") ?? "").toLowerCase() === "checkbox") {
        // A task list's boxes: drawn, ticked or not, and never to be changed.
        const box = out.createElement("input");
        box.type = "checkbox";
        box.disabled = true;
        // (The attribute, which the page is written out with; the property isn't.)
        if (e.hasAttribute("checked")) box.setAttribute("checked", "");
        to.appendChild(box);
      } else if (GONE.has(tag)) leave(e, tag);
      else walk(e, to, depth + 1);
    }
  };

  // The page's html and body.
  const root = src.documentElement;
  give(root, out.documentElement, "html");
  if (src.body) give(src.body, out.body, "body");
  walk(src.body ?? root, out.body, 0);
  for (const e of Array.from(src.head?.children ?? [])) if (e.namespaceURI === NS) leave(e, e.localName);

  // Styles: read by the style sheet parser, rule by rule, and written again out of what may stay.
  const meta = out.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", POLICY);
  out.head.append(meta);
  const sheets: string[] = [];
  if (o.head) sheets.push(o.head);
  let cssText = 0;
  for (const e of Array.from(src.querySelectorAll("x-style"))) {
    if (e.namespaceURI !== NS || (e.getAttribute("type") && !/^text\/css$/i.test(e.getAttribute("type")!))) continue;
    const text = e.textContent ?? "";
    // What the styles hold is bounded as the page is: the rest is left out.
    if ((cssText += text.length) > BOUNDS.css) {
      left.n++;
      continue;
    }
    left.n += text.match(/@import\b/gi)?.length ?? 0;
    const css = sheetText(text, left);
    const media = (e.getAttribute("media") ?? "").slice(0, 201);
    if (css) sheets.push(/^[\w\s,():.>=<-]{1,200}$/.test(media) && media.trim() && cssDepth(media) <= 8 ? `@media ${lt(media)}{${css}}` : css);
  }
  for (const css of sheets) {
    const style = out.createElement("style");
    style.textContent = css;
    out.head.append(style);
  }

  if (o.colour) for (const code of Array.from(out.querySelectorAll("pre > code"))) {
    const m = /(?:^|\s)language-([\w+#.-]+)/.exec(code.className);
    const lines = m && o.colour(m[1], code.textContent ?? "");
    if (!lines) continue;
    code.replaceChildren();
    lines.forEach((runs, i) => {
      if (i) code.append("\n");
      for (const [cls, text] of runs) {
        if (!cls) code.append(text);
        else {
          const span = out.createElement("span");
          span.className = `hl-${cls}`;
          span.textContent = text;
          code.append(span);
        }
      }
    });
  }

  if (o.auto) for (const e of Array.from(out.body.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, ul, ol, dl, table, blockquote, details"))) if (!e.hasAttribute("dir")) e.setAttribute("dir", "auto");

  const doctype = src.compatMode === "CSS1Compat" ? "<!doctype html>" : "";
  const made = doctype + out.documentElement.outerHTML;
  if (made.length > BOUNDS.out) throw new TooBig("long");
  return { html: made, left: left.n };
}

/** A style sheet's text, rebuilt rule by rule from what the browser's own parser made of it (a
 *  sheet that isn't applied to anything loads nothing). Style rules and the `@media` and
 *  `@supports` around them stay; the rest (`@import`, `@font-face`, animations…) goes. A browser
 *  without constructable sheets leaves all of it out. */
function sheetText(text: string, left: { n: number }): string {
  // Before the browser's parser sees it: one that nests too deep crashes the renderer, and the window with it.
  if (cssDepth(text) > BOUNDS.nest) return (left.n++, "");
  let sheet: CSSStyleSheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
  } catch {
    left.n++;
    return "";
  }
  let count = 0;
  const rules = (list: CSSRuleList): string => {
    let out = "";
    for (const r of Array.from(list)) {
      // A rule that is dropped counts as left out, whatever it was (`@layer`, animations…), and
      // so does one that is too long or asks the style engine for more than it should (`:has()`
      // looks down the page from every element: quadratic on a deep page).
      if (++count > BOUNDS.rules) {
        left.n++;
        break;
      }
      if (r instanceof CSSStyleRule && (r.selectorText.length > BOUNDS.selector || /:has\(|:nth-(?:last-)?(?:child|of-type)\([^)]*\bof\b/i.test(r.selectorText))) left.n++;
      else if (r instanceof CSSStyleRule) {
        const nested = r.cssRules?.length ? rules(r.cssRules) : "";
        const body = cleanStyle(r.style.cssText, left) + nested;
        if (body && r.selectorText) out += `${lt(r.selectorText)}{${body}}`;
      } else if (r instanceof CSSMediaRule) {
        const inner = rules(r.cssRules);
        if (inner) out += `@media ${lt(r.media.mediaText || "all")}{${inner}}`;
      } else if (r instanceof CSSSupportsRule) {
        const inner = rules(r.cssRules);
        if (inner) out += `@supports ${lt(r.conditionText)}{${inner}}`;
      } else left.n++;
    }
    return out;
  };
  return rules(sheet.cssRules);
}

// ---- Markdown's look ----

/** The app's colours as the frame needs them, read from the page at the moment (`theme`). */
export type Theme = { dark: boolean; fg: string; weak: string; line: string; raised: string; gold: string; ui: string; mono: string; syntax: Record<string, string> };

/** Markdown's style: the app's fonts and colours, the editor's spacing. Long words wrap and wide
 *  tables and code scroll in their own box, so nothing widens the page. Blocks take their
 *  direction from their own text (`cleanPage` `auto`), so Arabic reads right to left under an English app. */
export function markdownCss(t: Theme): string {
  const syn = Object.entries(t.syntax).map(([k, v]) => `.hl-${k}{color:${v}}`).join("");
  return (
    `:root{color-scheme:${t.dark ? "dark" : "light"}}` +
    `html{background:transparent}` +
    `body{margin:0;padding:13px 21px;color:${t.fg};font:13px/1.618 ${t.ui};overflow-wrap:anywhere}` +
    `h1,h2,h3,h4,h5,h6{margin:21px 0 8px;font-weight:600;line-height:1.4;letter-spacing:-0.01em}h1{font-size:18.5px}h2{font-size:16.5px}h3{font-size:14.5px}h4,h5,h6{font-size:13px}` +
    `h1,h2{padding-bottom:3px;border-bottom:1px solid ${t.line}}` +
    `body>:first-child{margin-top:0}` +
    `p,ul,ol,pre,blockquote,table,dl,details{margin:0 0 13px}` +
    `ul,ol{padding-inline-start:21px}li+li{margin-top:3px}li>p{margin-bottom:5px}` +
    `a{color:${t.gold};text-decoration:underline;text-decoration-style:dotted}a:hover{text-decoration-style:solid}` +
    `code,kbd,samp{font-family:${t.mono};font-size:0.92em}` +
    `:not(pre)>code{padding:0 5px;border-radius:3px;background:${t.raised}}` +
    `pre{max-width:100%;overflow:auto;padding:8px 13px;border-radius:5px;background:${t.raised};line-height:1.4;direction:ltr;unicode-bidi:normal;text-align:left;white-space:pre}` +
    `pre code{padding:0;background:none;font-size:13px}` +
    `blockquote{margin-inline:0;padding:0 13px;border-inline-start:3px solid ${t.line};color:${t.weak}}` +
    `table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse}th,td{padding:3px 8px;border:1px solid ${t.line};overflow-wrap:normal}th{background:${t.raised};font-weight:600;text-align:start}` +
    `hr{height:0;margin:21px 0;border:0;border-top:1px solid ${t.line}}` +
    `img{max-width:100%;height:auto}` +
    `del{color:${t.weak}}` +
    `input[type=checkbox]{margin-inline:0 5px}li:has(>input[type=checkbox]){list-style:none;margin-inline-start:-21px}` +
    `.footnote-definition{margin:0 0 5px;color:${t.weak}}.footnote-definition p{display:inline}.footnote-definition-label{margin-inline-end:5px}` +
    `sup.footnote-reference{font-size:11.5px}` +
    syn
  );
}

/** The app's colours now, resolved (a token may be a `color-mix` or a variable): a probe is
 *  coloured by each and read back. The preview is drawn again when this changes. */
export function themeNow(): Theme {
  const root = document.documentElement;
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  document.body.append(probe);
  const colour = (token: string) => {
    probe.style.color = `var(--${token})`;
    return getComputedStyle(probe).color;
  };
  const t: Theme = {
    dark: root.dataset.theme !== "light",
    fg: colour("fg"),
    weak: colour("weak"),
    line: colour("line"),
    raised: colour("raised"),
    gold: colour("gold"),
    ui: getComputedStyle(document.body).fontFamily,
    mono: getComputedStyle(root).getPropertyValue("--mono").trim() || "monospace",
    // The editor's syntax colours (TextFile.svelte `.editor`): the kinds' hues, which read on both themes.
    syntax: { c: colour("weak"), s: colour("ok"), k: colour("k-rdp"), n: colour("k-telnet"), p: colour("k-ssh"), t: colour("k-shell"), f: colour("k-browser"), v1: colour("k-ssh"), v2: colour("ok"), v3: colour("k-telnet"), v4: colour("k-rdp"), v5: colour("k-shell") },
  };
  probe.remove();
  return t;
}
