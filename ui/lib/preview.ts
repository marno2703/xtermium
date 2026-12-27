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

/** The note that a page is being drawn, the net against a file that crashes the window on every
 *  start (src/preview.rs `Drawing`): `begin` writes it and renews it every `every` ms while the page
 *  is drawn, `end` takes it away. Each draw has a number of its own and a newer one takes the note
 *  over, so an older draw that is still waiting (for a slow picture) ends nothing of the newer one's:
 *  `end(id)` does something only for the draw that has the note, `end()` for whichever has it. */
export function drawNote(send: (what: "preview_drawing" | "preview_drawn") => unknown, every = 500) {
  let holder = 0;
  let beat: ReturnType<typeof setInterval> | undefined;
  return {
    async begin(id: number) {
      holder = id;
      clearInterval(beat);
      await send("preview_drawing");
      // (A newer draw may have taken over while the note was being written.)
      if (holder === id) beat = setInterval(() => void send("preview_drawing"), every);
    },
    /** Whether the note went, which is only so for the draw that has it. */
    end(id?: number): boolean {
      if (id !== undefined && id !== holder) return false;
      clearInterval(beat);
      void send("preview_drawn");
      return true;
    },
  };
}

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
 *  fine as a picture: one drawn as an image runs nothing and loads nothing. AVIF and ICO aren't
 *  here: their size can't be read simply, so no page can have one.) */
export const dataImage = (v: string) => /^data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml)[;,]/i.test(v.trim());

/** The most pixels one picture in the page may have, and all of them together: a few hundred bytes
 *  of PNG can say 20,000 by 20,000, which the browser then makes room for. */
export const PIXELS = { one: 25_000_000, all: 100_000_000 };

/** The bytes of strict base64 (the letters, digits, `+` and `/`, at most two `=` at the end, and the
 *  white space a browser skips); null for anything else. A percent-escape, a `-` or `_` or a stray
 *  character is what a browser may read otherwise, so none of it is guessed at. */
function unbase64(text: string): string | null {
  const b64 = text.replace(/[\t\n\f\r ]+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  try {
    return atob(b64);
  } catch {
    return null;
  }
}

/** The bytes of a raster picture written into the page as base64; null for any other writing. */
function bytesOf(url: string): string | null {
  const m = /^data:image\/[\w.+-]+(?:;[\w=.+-]+)*?;base64,/i.exec(url.trim());
  return m ? unbase64(url.trim().slice(m[0].length)) : null;
}

/** The text of an SVG picture written into the page (base64 or percent-escaped), when it is plainly
 *  text a browser reads as it is written: no NUL and no byte order mark of UTF-16, and no other
 *  character set named, by the address or by the file (UTF-7 and its kind spell `<use` in ways
 *  nothing here would find). Null otherwise. */
function svgText(url: string): string | null {
  const v = url.trim();
  const comma = v.indexOf(",");
  if (comma < 0) return null;
  const params = v.slice(0, comma).split(";").slice(1).map((p) => p.trim().toLowerCase());
  if (params.some((p) => /^charset=/.test(p) && !/^charset=["']?(?:utf-8|us-ascii)["']?$/.test(p))) return null;
  const body = v.slice(comma + 1);
  const text = params.at(-1) === "base64" ? unbase64(body) : body.replace(/%([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  if (text === null || /\0|^(?:\xfe\xff|\xff\xfe)/.test(text)) return null;
  const encoding = /^\s*<\?xml[^>]*?\bencoding\s*=\s*["']([^"']+)["']/i.exec(text);
  return encoding && !/^(?:utf-8|us-ascii|iso-8859-1|latin1)$/i.test(encoding[1]) ? null : text;
}

/** The width and height a raster picture written into the page really has, read from its own bytes
 *  whatever its label says (a browser tells the kinds apart by their bytes): PNG, GIF (the screen
 *  and every frame it can read, as a frame may be larger than the screen), JPEG (anywhere in its
 *  header, fill bytes and all), WebP and BMP. Null for any other kind (AVIF, ICO…), for a header
 *  that isn't whole, and for a side of 0. It reads base64 only (`bytesOf`); SVG has no size to read
 *  (see `pictureFits`). */
export function pictureSize(url: string): [number, number] | null {
  const b = bytesOf(url);
  if (b === null) return null;
  const n = b.length;
  const u = (at: number) => b.charCodeAt(at);
  const be16 = (a: number) => (u(a) << 8) | u(a + 1);
  const le16 = (a: number) => u(a) | (u(a + 1) << 8);
  const be32 = (a: number) => ((u(a) << 24) | (u(a + 1) << 16) | (u(a + 2) << 8) | u(a + 3)) >>> 0;
  const le32 = (a: number) => (u(a) | (u(a + 1) << 8) | (u(a + 2) << 16) | (u(a + 3) << 24)) >>> 0;
  const size = (w: number, h: number): [number, number] | null => (w > 0 && h > 0 ? [w, h] : null);
  if (b.startsWith("\x89PNG\r\n\x1a\n") && n >= 24 && b.slice(12, 16) === "IHDR") return size(be32(16), be32(20));
  if (/^GIF8[79]a/.test(b) && n >= 13) {
    let [w, h] = [le16(6), le16(8)];
    let [at, frames] = [13 + (u(10) & 0x80 ? 3 << ((u(10) & 7) + 1) : 0), 0];
    // The blocks: extensions and sub-blocks are walked over, and each picture says where and how large it is.
    const skip = (from: number) => {
      while (from < n && u(from)) from += u(from) + 1;
      return from + 1;
    };
    while (at < n && u(at) !== 0x3b) {
      if (u(at) === 0x21) at = skip(at + 2);
      else if (u(at) === 0x2c && at + 10 <= n) {
        [w, h] = [Math.max(w, le16(at + 1) + le16(at + 5)), Math.max(h, le16(at + 3) + le16(at + 7))];
        frames++;
        at = skip(at + 10 + (u(at + 9) & 0x80 ? 3 << ((u(at + 9) & 7) + 1) : 0) + 1);
      } else break;
    }
    return frames ? size(w, h) : null;
  }
  if (b.startsWith("BM") && n >= 26) return le32(14) === 12 ? size(le16(18), le16(20)) : size(le32(18), Math.abs(le32(22) | 0));
  if (b.startsWith("RIFF") && b.slice(8, 12) === "WEBP" && n >= 30) {
    const kind = b.slice(12, 16);
    if (kind === "VP8 " && b.slice(23, 26) === "\x9d\x01\x2a") return size(le16(26) & 0x3fff, le16(28) & 0x3fff);
    if (kind === "VP8L" && u(20) === 0x2f) return size(1 + ((u(21) | (u(22) << 8)) & 0x3fff), 1 + (((u(22) >> 6) | (u(23) << 2) | (u(24) << 10)) & 0x3fff));
    if (kind === "VP8X") return size(1 + (u(24) | (u(25) << 8) | (u(26) << 16)), 1 + (u(27) | (u(28) << 8) | (u(29) << 16)));
  }
  if (u(0) === 0xff && u(1) === 0xd8) {
    // Segments: `ff`, any number of `ff` fill bytes, the marker, and a length that counts its own two bytes.
    let at = 2;
    while (at + 4 <= n) {
      if (u(at) !== 0xff) return null;
      while (u(at + 1) === 0xff) at++;
      const marker = u(at + 1);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return at + 9 <= n ? size(be16(at + 7), be16(at + 5)) : null;
      // The picture's data begins (or ends) with no size said.
      if (marker === 0xd9 || marker === 0xda) return null;
      // A marker with no length, then one with.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
      else at += 2 + be16(at + 2);
    }
  }
  return null;
}

/** What an XML text says, its character references (`&#123;`, `&#x7b;`, `&lt;`…) written out; null
 *  for anything else after an `&` (an entity of the file's own), or a number that is no character. */
function xmlChars(text: string): string | null {
  let bad = false;
  const out = text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|amp|quot|apos));|&/gi, (m, d?: string, h?: string, n?: string) => {
    if (n) return { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[n.toLowerCase() as "lt"];
    const code = d ? +d : h ? parseInt(h, 16) : -1;
    if (code < 1 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) bad = true;
    return bad ? "" : String.fromCodePoint(code);
  });
  return bad ? null : out;
}

/** The text of every `<style>` an SVG holds (with any prefix), as the browser's style parser gets it:
 *  CDATA as it is, comments gone, character references written out. Null when one can't be read
 *  plainly (no end, a tag inside, an entity of the file's own). */
function svgStyles(svg: string): string[] | null {
  const sheets: string[] = [];
  const start = /<(?:[\w.-]+:)?style(?=[\s/>])/gi;
  const tag = /(?:[^>"']|"[^"]*"|'[^']*')*>/y;
  const end = /<\/(?:[\w.-]+:)?style\s*>/iy;
  for (let m = start.exec(svg); m; m = start.exec(svg)) {
    // A start tag that never ends takes the rest: not tried again at the next `<style`, the picture goes.
    tag.lastIndex = start.lastIndex;
    const closed = tag.exec(svg);
    if (!closed) return null;
    start.lastIndex = tag.lastIndex;
    if (closed[0].endsWith("/>")) continue;
    let [at, sheet] = [tag.lastIndex, ""];
    for (;;) {
      const lt = svg.indexOf("<", at);
      const chars = lt < 0 ? null : xmlChars(svg.slice(at, lt));
      if (chars === null) return null;
      sheet += chars;
      end.lastIndex = lt;
      if (end.test(svg)) {
        start.lastIndex = end.lastIndex;
        break;
      }
      if (svg.startsWith("<![CDATA[", lt)) {
        const close = svg.indexOf("]]>", lt);
        if (close < 0) return null;
        [sheet, at] = [sheet + svg.slice(lt + 9, close), close + 3];
      } else if (svg.startsWith("<!--", lt)) {
        const close = svg.indexOf("-->", lt + 4);
        if (close < 0) return null;
        at = close + 3;
      } else return null;
    }
    sheets.push(sheet);
  }
  return sheets;
}

/** Whether a picture written into the page may be shown, adding its pixels to `left.px`. Any raster
 *  picture only when its size could be read (`pictureSize`) and fits: one that can't be (not strict
 *  base64, a kind that isn't read, a header that isn't whole) is left out, and counted by the caller.
 *
 *  An SVG is drawn as an image, which runs no script and loads nothing, and its cost is mostly
 *  paid by the thread that paints (measured: a blur of 10,000, 8,000 pixels of turbulence, patterns
 *  8 deep, a 100,000-pixel dash line, a width of 1,000,000, and a `style=""` or `fill=""` that
 *  nests 60,000 deep cost the page nothing). What is paid by the page's own thread is a `<use>` of a
 *  `<use>` of a `<use>`: six levels of ten copies held the renderer for over 40 s, five levels took
 *  3.5 s and four 0.27 s. So an SVG that has any `<use>` (with any prefix) or declares an entity
 *  (which can be made to say the same) is left out, as one whose text can't be read as written
 *  (`svgText`). The other is a `<style>` element that nests (`a{a{a{…` 60,000 times crashed the
 *  renderer, as in a page): each one's text is read as XML spells it (`svgStyles`) and held to the
 *  depth of a page's sheets. (`@import` loads nothing for an image.) Honest pictures (logos, icons,
 *  badges, what Illustrator and Inkscape write, CDATA and all) rarely have a `<use>`; sprites that
 *  do lose their picture and are counted. */
export function pictureFits(url: string, left: Left): boolean {
  if (/^data:image\/svg\+xml[;,]/i.test(url.trim())) {
    const text = svgText(url);
    if (text === null || /<(?:[\w.-]+:)?use[\s/>]|<!ENTITY/i.test(text)) return false;
    const sheets = svgStyles(text);
    return !!sheets && sheets.every((sheet) => cssDepth(sheet) <= BOUNDS.nest);
  }
  const size = pictureSize(url);
  if (!size) return false;
  const px = size[0] * size[1];
  if (px > PIXELS.one || (left.px ?? 0) + px > PIXELS.all) return false;
  left.px = (left.px ?? 0) + px;
  return true;
}

/** What is counted while a page is cleaned: what was left out (`n`), the pixels of the pictures kept
 *  (`px`) and the list items that keep a number of their own (`values`). */
export type Left = { n: number; px?: number; values?: number };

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
 *  guessed at: a string that a line end or the text's end cuts short, a comment that isn't closed,
 *  an unquoted `url(` with a quote, a bracket, a backslash or a space inside, or one that isn't
 *  closed, a backslash before a line end or the end, make the whole sheet `Infinity` deep, which is
 *  left out.
 *
 *  An escape outside a string (`.sm\:flex`, `mso-level-text:\F0B7`) is read as the parser reads it:
 *  a backslash and 1 to 6 hex digits and one space after them, or a backslash and any one other
 *  character, is a unit that can't be a bracket, so it hides nothing. What an escape can still do is
 *  spell a name (`u\rl(`, `\75 rl(` are `url(`): so a `(` met while an escape is in the name before it
 *  (`esc`, which ends at the first character a name can't hold, and at a string, a comment and an
 *  opener) is too deep, since the unquoted address after it would be read otherwise. */
export function cssDepth(css: string): number {
  const open: string[] = [];
  let [peak, esc] = [0, false];
  const n = css.length;
  const hex = /[0-9a-fA-F]/;
  for (let i = 0; i < n; i++) {
    const c = css[i];
    if (c === "\\") {
      const d = css[i + 1];
      if (d === undefined || d === "\n" || d === "\r" || d === "\f") return Infinity;
      if (hex.test(d)) {
        let k = i + 1;
        while (k < n && k < i + 7 && hex.test(css[k])) k++;
        // One space after the digits belongs to the escape (and a CR LF is one).
        if (css[k] === "\r" && css[k + 1] === "\n") k++;
        if (k < n && /[ \t\n\r\f]/.test(css[k])) k++;
        i = k - 1;
      } else i++;
      esc = true;
    } else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return Infinity;
      i = end + 1;
      esc = false;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      for (; j < n && css[j] !== c; j++) {
        if (css[j] === "\\") j++;
        else if (css[j] === "\n" || css[j] === "\r" || css[j] === "\f") return Infinity;
      }
      if (j >= n) return Infinity;
      i = j;
      esc = false;
    } else if (c === "(" && esc) return Infinity;
    else if (c === "(" && /url$/i.test(css.slice(Math.max(0, i - 3), i))) {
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
      esc = false;
    } else if (c === "{" || c === "(" || c === "[") {
      open.push(c === "{" ? "}" : c === "(" ? ")" : "]");
      peak = Math.max(peak, open.length);
      esc = false;
    } else {
      if ((c === "}" || c === ")" || c === "]") && open[open.length - 1] === c) open.pop();
      // A name is letters, digits, `_`, `-` and anything outside ASCII; the first other character ends it.
      if (!/[\w-]|[^\x00-\x7f]/.test(c)) esc = false;
    }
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
export function cleanStyle(css: string, left: Left): string {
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
export function attributeOf(tag: string, name: string, value: string, left: Left): string | null {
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
    case "value":
      // Each one has the list work out its numbers again from there: a few are a list, thousands a cost.
      return /^-?\d{1,9}$/.test(value) && (left.values = (left.values ?? 0) + 1) <= BOUNDS.values ? value : null;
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
  depth: 100,
  /** The depth of every element added up. A line of text is laid out against every box round it, so
   *  50,000 line breaks in 100 nested `<sup>` took 6.5 s (21 s at 190), and `<big>` or a
   *  `vertical-align` do the same. Past it the page is refused as having too many elements (for how deep they are). The honest pages of scripts/preview-shapes.mjs are 40,000 to
   *  110,000; this is where such a page still lays out in about half a second. */
  work: 1_000_000,
  elements: 60_000,
  ms: 500,
  chunk: 4096,
  css: 1 << 20,
  rules: 10_000,
  selector: 1000,
  attributes: 100,
  out: 8 << 20,
  /** What the cells of tables take besides their own, added up: a cell costs `colspan × rowspan − 1`,
   *  so a plain table is bound by the elements alone (58,000 cells lay out in 0.1 s) and 20,000
   *  cells of 50 columns, the most this lets through, in 0.25 s. Then the span of one, and the
   *  tables inside tables. */
  cells: 1_000_000,
  span: 50,
  tables: 16,
  /** List items that keep a number of their own (`<li value>`): each has the list number the rest
   *  again, so 20,000 of them took 16 s, and 100 on a list of 55,000 take a second. */
  values: 100,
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
 *  is not markup), so that nothing after it is taken into it and nothing in it is lost. Comments
 *  end where a browser ends them (`<!-->`, `<!--->`, `-->` and `--!>`), and the other raw-text
 *  elements, comment-like `<!…>`, `<?…>` and `</…>` are passed over as they are. What the scan may
 *  have taken for something else is then caught by a last, plain renaming of every `<style` left
 *  (its text is then read as markup, which costs text and nothing else). `cleanPage` reads the
 *  style from the new element, after `cssDepth` has looked at it.
 *
 *  A `<style>` in an `<svg>` is no raw text for a browser: it ends with its end tag or with the
 *  svg's, whichever is first, and the page goes on after it. Whether a style is in an svg isn't
 *  followed, so any style ends at the first `</svg` too (no style sheet has one inside it): a page
 *  after an svg whose style has no end tag, or an end tag far on, stays. In HTML a style with no end
 *  tag holds the rest of the file, as in a browser. A start tag that doesn't end (a quote that is
 *  never closed) is cut off by the file's end for a browser too: the rest is left to the renaming.
 *  The scan is one pass: every search goes forward from where the last one stopped, and one that
 *  found nothing is not made again. */
export function shield(html: string): string {
  const scan = /<!--|<!|<\?|<\/(?![a-z>])|<(script|textarea|title|xmp|noembed|noframes|iframe|plaintext|style)(?=[\s/>])/gi;
  const startTag = /<style(?:[^>"']|"[^"]*"|'[^']*')*>/iy;
  const endComment = /--!?>/g;
  /** The next match of `re` at or after `from`, kept while it is still ahead; `gone` once there is none. */
  const ahead = (re: RegExp, from: number, k: { m: RegExpExecArray | null; gone: boolean }) => {
    if (!k.gone && !(k.m && k.m.index >= from)) {
      re.lastIndex = from;
      k.m = re.exec(html);
      k.gone = !k.m;
    }
    return k.m;
  };
  const [styleEnds, svgEnds] = [{ m: null, gone: false }, { m: null, gone: false }];
  const endTag = /<\/style(?=[\s/>])[^>]*>?/gi;
  const endSvg = /<\/svg(?=[\s/>])/gi;
  let [out, at] = ["", 0];
  for (let m = scan.exec(html); m; m = scan.exec(html)) {
    const name = m[1]?.toLowerCase();
    if (!name) {
      if (m[0] === "<!--") {
        // `<!-->` and `<!--->` are comments of their own, whole.
        const i = m.index + 4;
        if (html[i] === ">") scan.lastIndex = i + 1;
        else if (html[i] === "-" && html[i + 1] === ">") scan.lastIndex = i + 2;
        else {
          endComment.lastIndex = i;
          const end = endComment.exec(html);
          scan.lastIndex = end ? end.index + end[0].length : html.length;
        }
      } else {
        // A bogus comment (`<!doctype …>`, `<?xml …?>`, `</ …>`): up to the first `>`.
        const end = html.indexOf(">", m.index + 2);
        scan.lastIndex = end < 0 ? html.length : end + 1;
      }
    } else if (name === "plaintext") scan.lastIndex = html.length;
    else if (name !== "style") {
      const end = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      end.lastIndex = m.index;
      scan.lastIndex = end.exec(html)?.index ?? html.length;
    } else {
      startTag.lastIndex = m.index;
      const tag = startTag.exec(html);
      if (!tag) break;
      const from = m.index + tag[0].length;
      const [end, svg] = [ahead(endTag, from, styleEnds), ahead(endSvg, from, svgEnds)];
      const [bodyEnd, after] = svg && (!end || svg.index < end.index) ? [svg.index, svg.index] : end ? [end.index, end.index + end[0].length] : [html.length, html.length];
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
  const start = performance.now();
  html = shield(html);
  if (performance.now() - start > BOUNDS.ms) throw new TooBig("slow");
  const doc = document.implementation.createHTMLDocument("");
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
  const left: Left = { n: 0 };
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

  const spanOf = (e: Element, name: string) => {
    const n = parseInt(e.getAttribute(name) ?? "", 10);
    return n >= 1 ? Math.min(n, BOUNDS.span) : 1;
  };
  let [nodes, cells, tables, work] = [0, 0, 0, 0];
  const walk = (from: Node, to: Node, depth: number) => {
    if (depth > BOUNDS.depth) throw new TooBig("deep");
    for (let n = from.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        to.appendChild(out.createTextNode((n as Text).data));
        continue;
      }
      if (n.nodeType !== 1) continue;
      if (++nodes > BOUNDS.elements) throw new TooBig("many");
      if ((work += depth + 1) > BOUNDS.work) throw new TooBig("many");
      const e = n as Element;
      const tag = e.localName;
      if (e.namespaceURI !== NS) {
        if (tag === "svg") left.n++;
        continue;
      }
      // What a cell costs is the room it takes besides its own: a plain table is bound by its elements alone.
      if ((tag === "td" || tag === "th") && (cells += spanOf(e, "colspan") * spanOf(e, "rowspan") - 1) > BOUNDS.cells) throw new TooBig("cells");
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
function sheetText(text: string, left: Left): string {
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
