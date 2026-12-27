// The decisions behind the editor's preview (preview.ts): what an address, an attribute and a style
// declaration may be, and that the frame's sandbox is never more than `allow-same-origin`. The walk
// over a whole page needs a DOM, which node hasn't: scripts/preview-dom.test.mjs runs it in a browser.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { SHEETS } from "../../scripts/preview-shapes.mjs";
import { aboutLink, attributeOf, drawNote, BOUNDS, cleanStyle, cssDepth, namesAttachment, PIXELS, pictureFits, pictureSize, shield, dataImage, declarationOk, declarations, hrefOf, isPage, lt, markdownCss, placeOf, POLICY, previewable, SANDBOX, valueOk } from "./preview.ts";

const PIC = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";

test("the sandbox has the one word and never a script", () => {
  assert.equal(SANDBOX, "allow-same-origin");
  // Nothing else in the interface's code (tests aside) says another word, or sets a sandbox of its own.
  const words = new Set<string>();
  const sandboxes: string[] = [];
  for (const dir of ["ui", "ui/lib"]) {
    for (const f of readdirSync(dir)) {
      if (!/\.(?:svelte|ts)$/.test(f) || f.endsWith(".test.ts")) continue;
      const text = readFileSync(`${dir}/${f}`, "utf8");
      for (const m of text.matchAll(/allow-[a-z-]+/g)) words.add(m[0]);
      for (const m of text.matchAll(/sandbox\s*=\s*\{?[^\s>]*/g)) sandboxes.push(`${f}: ${m[0]}`);
      for (const m of text.matchAll(/setAttribute\(\s*["']sandbox["']|\.sandbox\b/g)) sandboxes.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual([...words], ["allow-same-origin"]);
  assert.deepEqual(sandboxes, ["TextFile.svelte: sandbox={SANDBOX}"]);
});

test("the frame's policy loads nothing but pictures in the page", () => {
  assert.match(POLICY, /^default-src 'none';/);
  assert.match(POLICY, /img-src data:;/);
  assert.match(POLICY, /form-action 'none'/);
  assert.doesNotMatch(POLICY, /script-src|connect-src|https?:|\*/);
});

test("only a place in the page, http, https and mailto are links", () => {
  assert.equal(hrefOf("#top"), "#top");
  assert.equal(hrefOf("  #top\n"), "#top");
  assert.equal(hrefOf("https://a.example/x y?q=é#z"), "https://a.example/x%20y?q=%C3%A9#z");
  assert.equal(hrefOf("HTTP://A.example"), "http://a.example/");
  assert.equal(hrefOf("mailto:me@a.example"), "mailto:me@a.example");
  // What a browser reads through, written out.
  assert.equal(hrefOf("ht\ntp://a.example/\u202e"), "http://a.example/%E2%80%AE");
  assert.equal(hrefOf("https://bücher.example/"), "https://xn--bcher-kva.example/");
  for (const bad of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "file:///C:/x.bat", "vbscript:x", "ftp://a.example/", "tel:1", "other.html", "/x", "//a.example/", "\\\\host\\x", "", "#a\u0000b"]) {
    assert.equal(hrefOf(bad), null, JSON.stringify(bad));
  }
  // A mail that names an attachment isn't a link.
  for (const bad of ["mailto:a@b.example?attach=C:/x", "mailto:a@b.example?Attachment=x", "MAILTO:a@b.example?subject=x&attachments=y"]) assert.equal(hrefOf(bad), null, bad);
  assert.equal(placeOf("#a%20b"), "a b");
  assert.equal(placeOf("#%E0%A4%A"), "%E0%A4%A");
});

test("a picture is shown only when it is in the page", () => {
  assert.ok(dataImage(PIC));
  assert.ok(dataImage("data:image/svg+xml,%3Csvg%3E"));
  for (const bad of ["http://a.example/a.png", "//a.example/a.png", "data:text/html;base64,AAAA", "data:application/x-msdownload;base64,AA", "data:image/foo;base64,AA", "blob:x", "file:///a.png", "a.png"]) assert.ok(!dataImage(bad), bad);
});

test("style values keep a picture in the page and nothing else that loads", () => {
  for (const ok of ["red", "1px solid #fff", `url("${PIC}") no-repeat`, "linear-gradient(red, blue)", "rgb(1, 2, 3)", "calc(1px + 2px)", '"\\201C"', "var(--x)", `url('${PIC}'), url("${PIC}")`]) assert.ok(valueOk(ok), ok);
  for (const bad of [
    'url("http://a.example/x")',
    "url(http://a.example/x)",
    'url("//a.example/x")',
    'url("x.png")',
    'url("data:text/html,x")',
    'url("data:image/png,x") , url("http://a.example/x")',
    'image-set("http://a.example/x" 1x)',
    '-webkit-image-set(url("data:image/png,x") 1x)',
    'image-set(url("http://a.example/x") 1x)',
    'src("http://a.example/x")',
    "src(var(--u))",
    'element(#x)',
    'cross-fade(url("http://a.example/x"), red)',
    'paint(x)',
    "attr(data-x type(<url>))",
    "expression(alert(1))",
    "u\\72l(http://a.example/x)",
    "url(http://a.example/x",
    'url("data:image/png,x\\"y")',
    "url( x.png )",
  ]) assert.ok(!valueOk(bad), bad);
});

test("declarations are cut where the style sheet's parser ended them", () => {
  assert.deepEqual(declarations('color: red; background: url("a;b") !important; --x:  1;;font-family: "a;b", serif'), [
    { prop: "color", value: "red", important: false },
    { prop: "background", value: 'url("a;b")', important: true },
    { prop: "--x", value: "1", important: false },
    { prop: "font-family", value: '"a;b", serif', important: false },
  ]);
  assert.deepEqual(declarations("COLOR: red; --Case: A"), [
    { prop: "color", value: "red", important: false },
    { prop: "--Case", value: "A", important: false },
  ]);
});

test("a style block keeps what may stay and counts what would have loaded", () => {
  const left = { n: 0 };
  const css = cleanStyle(`color: red; background: url("http://a.example/x"); background-image: url("${PIC}"); behavior: url(x.htc); -moz-binding: url(x); --u: url(http://a.example/); --ok: 5px; cursor: url("http://a.example/c"), auto; content: "</style><script>"`, left);
  assert.equal(css, `color:red;background-image:url("${PIC}");--ok:5px;content:"\\3c /style>\\3c script>";`);
  assert.equal(left.n, 5);
  assert.ok(!css.includes("<"));
  assert.equal(lt("a<b"), "a\\3c b");
  assert.ok(declarationOk("margin", "0 auto"));
  assert.ok(!declarationOk("--x", "u\\72l(x)"));
  assert.ok(!declarationOk("--x", "image-set(x)"));
});

test("an attribute stays only when the element may have it, and an address only when it is allowed", () => {
  const left = { n: 0 };
  const at = (tag: string, name: string, value: string) => attributeOf(tag, name, value, left);
  // Stays.
  assert.equal(at("a", "href", "https://a.example/"), "https://a.example/");
  assert.equal(at("a", "href", "#x"), "#x");
  assert.equal(at("img", "src", PIC), PIC);
  assert.equal(at("img", "alt", "a logo"), "a logo");
  assert.equal(at("td", "colspan", "2"), "2");
  assert.equal(at("div", "class", "a b"), "a b");
  assert.equal(at("div", "id", "intro"), "intro");
  assert.equal(at("p", "lang", "ar"), "ar");
  assert.equal(at("p", "dir", "RTL"), "rtl");
  assert.equal(at("p", "aria-label", "x"), "x");
  assert.equal(at("details", "open", "open"), "");
  assert.equal(at("map", "name", "m"), "m");
  assert.equal(at("body", "bgcolor", "#fff"), "#fff");
  assert.equal(left.n, 0);
  // Out: handlers, ways to navigate or reach out, ways to take the keyboard or be reached by name.
  for (const [tag, name, value] of [
    ["div", "onclick", "x()"], ["body", "onload", "x()"], ["img", "onerror", "x()"], ["a", "target", "_top"], ["a", "ping", "http://a.example/"], ["a", "download", "x"], ["a", "rel", "opener"],
    ["a", "href", "javascript:x()"], ["a", "href", "other.html"], ["area", "href", "data:text/html,x"], ["button", "formaction", "http://a.example/"], ["form", "action", "http://a.example/"],
    ["div", "accesskey", "x"], ["div", "tabindex", "0"], ["input", "autofocus", ""], ["div", "contenteditable", ""], ["div", "draggable", "true"], ["div", "popover", ""], ["button", "popovertarget", "x"],
    ["div", "slot", "x"], ["div", "is", "x"], ["div", "data-x", "1"], ["a", "name", "body"], ["img", "name", "body"], ["form", "name", "x"], ["div", "name", "x"], ["div", "style", "x"],
    ["img", "usemap", "http://a.example/"], ["img", "ismap", ""], ["img", "loading", "lazy"], ["img", "crossorigin", ""], ["blockquote", "cite", "http://a.example/"], ["video", "poster", "http://a.example/"],
    ["div", "id", "a b"], ["div", "lang", "x y"], ["div", "dir", "sideways"], ["font", "face", "a;b{}"], ["td", "width", "url(x)"],
  ]) assert.equal(at(tag, name, value), null, `${tag} ${name}`);
  // A picture that isn't in the page, however it is named, counts.
  left.n = 0;
  at("img", "src", "http://a.example/x.png");
  at("img", "srcset", "http://a.example/x.png 2x");
  at("table", "background", "http://a.example/x.png");
  at("img", "src", "x.png");
  assert.equal(left.n, 4);
  assert.equal(at("video", "src", "http://a.example/x"), null);
});

test("only a file whose own name ends as a page is one to open in the browser", () => {
  for (const ok of ["a.html", "C:\\x\\A.HTM", "/x/b.xhtml", "a.b.html"]) assert.ok(isPage(ok), ok);
  for (const bad of ["evil.bat", "page.html.exe", "page.html:stream", "x/.html", "a.md", "html", "dir.html/", ""]) assert.ok(!isPage(bad), bad);
  assert.ok(previewable("html") && previewable("markdown"));
  for (const l of ["", "xml", "json", "rust", "shell"]) assert.ok(!previewable(l), l);
});

test("markdown's style takes the app's colours and loads nothing", () => {
  const css = markdownCss({ dark: true, fg: "rgb(1, 1, 1)", weak: "rgb(2, 2, 2)", line: "rgb(3, 3, 3)", raised: "rgb(4, 4, 4)", gold: "rgb(5, 5, 5)", ui: "Segoe UI", mono: "Consolas", syntax: { k: "rgb(9, 9, 9)" } });
  for (const want of ["color:rgb(1, 1, 1)", "color-scheme:dark", "overflow-wrap:anywhere", "overflow-x:auto", ".hl-k{color:rgb(9, 9, 9)}"]) assert.ok(css.includes(want), want);
  assert.doesNotMatch(css, /url\(|@import|<|expression/);
});

test("the question about a link names the site as the browser will read it", () => {
  assert.deepEqual(aboutLink("https://google.com@evil.example/x"), { mail: false, where: "evil.example", user: true });
  assert.deepEqual(aboutLink("https://user:pw@a.example:8443/"), { mail: false, where: "a.example:8443", user: true });
  assert.deepEqual(aboutLink("https://a.example/"), { mail: false, where: "a.example", user: false });
  assert.deepEqual(aboutLink(hrefOf("https://bücher.example/")!), { mail: false, where: "xn--bcher-kva.example", user: false });
  assert.deepEqual(aboutLink("mailto:me%40a.example@b.example?subject=x"), { mail: true, where: "me@a.example@b.example", user: false });
});

test("a style that nests deeper than a real one is found before the browser reads it", () => {
  assert.equal(cssDepth("a{b:c} @media x{p{d:e(f(g))}}"), 4);
  assert.equal(cssDepth("a{b:c}".repeat(100000)), 1);
  for (const deep of ["a{".repeat(20000), "@media all{".repeat(20000), ":is(".repeat(100000), "a{b:" + "[".repeat(500000), "a{b:" + "calc(".repeat(100000)]) assert.ok(cssDepth(deep) > BOUNDS.nest);
  // Nothing in a string, a comment or an address takes the depth down, or hides the brackets that follow.
  assert.ok(cssDepth(("a{" + '"' + "}".repeat(40) + '"').repeat(100)) > BOUNDS.nest);
  assert.ok(cssDepth("/*" + "}".repeat(100) + "*/" + "a{".repeat(100)) > BOUNDS.nest);
  // A closer of another kind is a stray the parser doesn't act on.
  assert.ok(cssDepth("a{".repeat(100) + ")".repeat(100)) > BOUNDS.nest);
    // What could make a closer something else leaves the sheet out: an escape, a cut string, an open comment,
  // an unquoted address with a quote, a comment's start, a space, a bracket or no end.
  for (const odd of ['a{"x\n}', "a{b:'x}", "a{/* }", "p{b:url(x/*);} a{}", 'p{b:url(a"b)}', "p{b:url(a b)}", "p{b:url(a(b))}", "p{b:url(x", "p{b:url(a\\)}"]) assert.equal(cssDepth(odd), Infinity, JSON.stringify(odd));
  // The sheet that crashed a renderer: an open address, then escaped closers.
  assert.equal(cssDepth("p{b:url(x/*);" + "a{\\}".repeat(40000)), Infinity);
  // What an honest sheet has is read as it is.
  assert.equal(cssDepth('a{content:"\\2014 (";background:url(data:image/png;base64,AAAA=) , url("x.png")} /* ) */ @media (min-width:1px){b{c:d}}'), 2);
  assert.equal(cssDepth("p{b:url( x.png )}"), 1);
  assert.equal(cssDepth("a{b:url()}"), 1);
  // ui/app.css is an honest sheet: not left out.
  assert.ok(cssDepth(readFileSync("ui/app.css", "utf8")) <= BOUNDS.nest);
});

test("what costs the renderer more than its size is left out of a style", () => {
  const left = { n: 0 };
  const css = cleanStyle("column-count: 1000; columns: 9; zoom: 5; filter: blur(9px); will-change: transform; position: sticky; box-shadow: 0 0 999px red; text-shadow: 1px 1px red, 2px 2px red, 3px 3px red, 4px 4px red, 5px 5px red, 6px 6px red, 7px 7px red; grid-template-columns: repeat(100000, 1px); grid-template-columns: subgrid; font-size: 9999px; counter-increment: a; color: red; display: grid; grid-template-columns: repeat(3, 1fr); position: relative; box-shadow: 0 1px 3px #000; font-size: 1.2em", left);
  assert.equal(css, "color:red;display:grid;grid-template-columns:repeat(3, 1fr);position:relative;box-shadow:0 1px 3px #000;font-size:1.2em;");
  assert.equal(left.n, 12);
  assert.equal(cleanStyle(`background:url("${PIC}")`.padEnd(6000, " "), { n: 0 }).includes("url"), true);
  assert.equal(cleanStyle("margin:" + "1px ".repeat(2000), { n: 0 }), "");
});

test("spans are clamped to what a page uses, and a mail naming an attachment is no link however it is written", () => {
  const left = { n: 0 };
  assert.equal(attributeOf("td", "colspan", "1000", left), String(BOUNDS.span));
  assert.equal(attributeOf("td", "rowspan", "65534", left), String(BOUNDS.span));
  assert.equal(attributeOf("td", "colspan", "3", left), "3");
  assert.equal(attributeOf("td", "colspan", "0", left), null);
  assert.equal(attributeOf("col", "span", "99", left), String(BOUNDS.span));
  for (const bad of ["mailto:a@b.example?%61ttachment=x", "mailto:a@b.example?%2561ttachment=x", "mailto:a@b.example?%25252561ttachment=x", "mailto:a@b.example?att%61ch=x", "mailto:a@b.example?%ZZattach=x"]) {
    assert.ok(namesAttachment(bad), bad);
    assert.equal(hrefOf(bad), null, bad);
  }
  assert.ok(!namesAttachment("mailto:a@b.example?subject=hello%20there"));
});

test("a style becomes an element that means nothing, with its text as it was and nothing after it taken in", () => {
  const cases: [string, string][] = [
    ["<style>a>b{c:d}</style><p>after</p>", "<x-style>a>b{c:d}</x-style><p>after</p>"],
    ['<style>a::before{content:"<b>&amp;"}</style><p>x</p>', '<x-style>a::before{content:"&lt;b>&amp;amp;"}</x-style><p>x</p>'],
    ["<style><p>a</style><b>vis</b>", "<x-style>&lt;p>a</x-style><b>vis</b>"],
    ['<STYLE media="a>b" >p{}</STYLE foo>tail', '<x-style media="a>b" >p{}</x-style>tail'],
    ["<style/>p{}</style>z", "<x-style/>p{}</x-style>z"],
    ["<style>unclosed", "<x-style>unclosed</x-style>"],
    ["<p>a</p><style>p{}</style><style>q{}</style><i>b</i>", "<p>a</p><x-style>p{}</x-style><x-style>q{}</x-style><i>b</i>"],
  ];
  for (const [from, to] of cases) assert.equal(shield(from), to, from);
  // A comment and the other raw-text elements are passed over, then whatever is left of a `<style` is renamed.
  assert.equal(shield("<!-- <style> --><p>x</p>"), "<!-- <x-style> --><p>x</p>");
  assert.equal(shield("<textarea><style>x</textarea><p>y</p>"), "<textarea><x-style>x</textarea><p>y</p>");
  assert.equal(shield("<script>var a='<style>'</script><style>p{}</style>"), "<script>var a='<x-style>'</script><x-style>p{}</x-style>");
  // However a page is made of them, no `<style` is left for the parser.
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const bits = ["<style>", "</style>", "<STYLE a='>'>", "</style >", "<!--", "-->", "<textarea>", "</textarea>", "<script>", "</script>", "<p>", "a{", "}", '"', "'", "<", ">", "&amp;", " ", "\n", "<style", "</style", "<title>", "</title>", "<xmp>", "<plaintext>", "<style/>"];
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + Math.floor(next() * 14) }, () => bits[Math.floor(next() * bits.length)]).join("");
    assert.doesNotMatch(shield(text), /<\/?style(?=[\s/>])/i, JSON.stringify(text));
  }
});

test("an escape outside a string is read as the parser reads it, and one that could spell a function is not trusted", () => {
  // Real pages: Word's list definitions, Tailwind's class names, Font Awesome's glyphs, Bootstrap's icons.
  for (const [name, css] of Object.entries(SHEETS)) {
    const d = cssDepth(css);
    assert.ok(d >= 1 && d <= BOUNDS.nest, `${name}: ${d}`);
  }
  assert.equal(cssDepth(".sm\\:flex{a:b}"), 1);
  assert.equal(cssDepth("p{mso-level-text:\\F0B7;a:b}"), 1);
  assert.equal(cssDepth(".\\31 0\\:x{a:calc(1px)}"), 2);
  assert.equal(cssDepth(".w-\\[calc\\(1\\)\\]{a:b}"), 1);
  // An escaped bracket is no bracket: it neither opens nor closes.
  assert.equal(cssDepth("a{b:\\}"), 1);
  assert.equal(cssDepth("a{b:\\7d c{}"), 2);
  assert.equal(cssDepth("a{b:\\{c:\\(}"), 1);
  assert.equal(cssDepth("a{b:\\31 ;c:d(e)}"), 2);
  // A hex escape takes six digits at most, and one space (a CR LF is one).
  assert.equal(cssDepth("a{b:\\0000007b c{}}"), 2);
  assert.equal(cssDepth("a{b:\\7b\r\n}"), 1);
  // The way the parser spells `url(`, or any function, with an escape in its name.
  for (const bad of ["a{b:u\\rl(x)}", "a{b:\\75 rl(x)}", "a{b:\\75rl(x)}", "a{b:ur\\6c(x)}", "a{b:\\31 (x)}", "a{b:\\75\\72\\6c(x)}"]) assert.equal(cssDepth(bad), Infinity, bad);
  // An escape that ends before the bracket does not reach it.
  assert.equal(cssDepth("a{b:\\31 , (x)}"), 2);
  assert.equal(cssDepth("a\\:b{c:d} e(f)"), 1);
  // A backslash before a line end or the end of the text starts no escape at all.
  for (const bad of ["a{b:\\\n}", "a{b:\\\r}", "a{b:\\\f}", "a{b:\\\r\n}", "a{b:\\"]) assert.equal(cssDepth(bad), Infinity, JSON.stringify(bad));
  // The nesting that hides behind escapes is still counted.
  assert.ok(cssDepth("a\\:b{".repeat(100)) > BOUNDS.nest);
  assert.ok(cssDepth("a{\\}".repeat(100)) > BOUNDS.nest);
});

const b64 = (bytes: number[]) => Buffer.from(bytes).toString("base64");
const be = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255);
const le = (n: number, size: number) => be(n, size).reverse();
const asData = (kind: string, bytes: number[]) => `data:image/${kind};base64,${b64(bytes)}`;
const png = (w: number, h: number) => asData("png", [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(w, 4), ...be(h, 4), 8, 6, 0, 0, 0]);
/** A GIF of this screen with these frames (left, top, width, height), each with its own extension, as an animation has. */
const gif = (w: number, h: number, frames: [number, number, number, number][]) =>
  asData("gif", [...Buffer.from("GIF89a"), ...le(w, 2), ...le(h, 2), 0, 0, 0, ...frames.flatMap(([l, t, fw, fh]) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, ...le(l, 2), ...le(t, 2), ...le(fw, 2), ...le(fh, 2), 0, 2, 3, 1, 2, 3, 0]), 0x3b]);
const app = (marker: number, size: number) => [0xff, marker, ...be(size + 2, 2), ...new Array(size).fill(7)];
const sof = (w: number, h: number, fill = 0) => [...new Array(fill).fill(0xff), 0xff, 0xc0, 0, 11, 8, ...be(h, 2), ...be(w, 2), 1, 1, 0x11, 0];
const jpeg = (w: number, h: number, before: number[] = []) => asData("jpeg", [0xff, 0xd8, ...before, ...sof(w, h), 0xff, 0xda, 0, 2, 0xff, 0xd9]);

test("the size of a picture is read from its own bytes, wherever they keep it", () => {
  assert.deepEqual(pictureSize(png(20000, 30000)), [20000, 30000]);
  assert.deepEqual(pictureSize("data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA="), [1, 1]);
  assert.deepEqual(pictureSize(jpeg(60000, 60000)), [60000, 60000]);
  const webpL = asData("webp", [...Buffer.from("RIFF\0\0\0\0WEBPVP8L\0\0\0\0"), 0x2f, 0xff, 0xff, 0xff, 0x0f, 0, 0, 0, 0, 0]);
  assert.deepEqual(pictureSize(webpL), [16384, 16384]);
  const webpX = asData("webp", [...Buffer.from("RIFF\0\0\0\0WEBPVP8X\0\0\0\0"), 0, 0, 0, 0, ...le(1999, 3), ...le(2999, 3), 0, 0, 0, 0]);
  assert.deepEqual(pictureSize(webpX), [2000, 3000]);
  const webpC = asData("webp", [...Buffer.from("RIFF\0\0\0\0WEBPVP8 \0\0\0\0"), 0, 0, 0, 0x9d, 0x01, 0x2a, ...le(640, 2), ...le(480, 2), 0, 0]);
  assert.deepEqual(pictureSize(webpC), [640, 480]);
  const bmp = (w: number, h: number) => asData("bmp", [0x42, 0x4d, ...new Array(12).fill(0), ...le(40, 4), ...le(w, 4), ...le(h, 4), 1, 0, 24, 0]);
  assert.deepEqual(pictureSize(bmp(30, 20)), [30, 20]);
  assert.deepEqual(pictureSize(bmp(30, -20)), [30, 20]);
  // A GIF is as large as its screen or any of its frames, whichever is more.
  assert.deepEqual(pictureSize(gif(10, 10, [[0, 0, 10, 10]])), [10, 10]);
  assert.deepEqual(pictureSize(gif(1, 1, [[0, 0, 20000, 30000]])), [20000, 30000]);
  assert.deepEqual(pictureSize(gif(10, 10, [[0, 0, 10, 10], [0, 0, 10, 10], [0, 0, 20000, 20000]])), [20000, 20000]);
  assert.deepEqual(pictureSize(gif(10, 10, [[5, 5, 10, 10]])), [15, 15]);
  // A JPEG: fill bytes before a marker, and a header past 64 KB (a phone's EXIF and its thumbnails).
  assert.deepEqual(pictureSize(jpeg(4000, 3000, [...app(0xe1, 65000), ...app(0xe2, 65000)])), [4000, 3000]);
  assert.deepEqual(pictureSize(asData("jpeg", [0xff, 0xd8, ...sof(60000, 60000, 5), 0xff, 0xd9])), [60000, 60000]);
  // What it can't read, it doesn't say: a size of 0, a header cut short, a kind that isn't read, bytes that aren't a picture.
  assert.equal(pictureSize(png(0, 5)), null);
  assert.equal(pictureSize(asData("png", [0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(pictureSize(asData("jpeg", [0xff, 0xd8, 0xff, 0xda, 0, 2, ...sof(9, 9)])), null);
  assert.equal(pictureSize(asData("jpeg", [0xff, 0xd8, ...app(0xe1, 100)])), null);
  assert.equal(pictureSize(asData("x-icon", [0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 0, 0])), null);
  assert.equal(pictureSize(asData("avif", [0, 0, 0, 0x1c, ...Buffer.from("ftypavif")])), null);
  assert.equal(pictureSize(asData("png", [...Buffer.from("not a picture at all, really")])), null);
});

test("a raster picture is shown only when its size was read and fits, and only strict base64 is read", () => {
  const fits = (url: string, left = { n: 0 }) => pictureFits(url, left);
  // An honest page's pictures show.
  for (const ok of [png(800, 600), "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=", gif(100, 100, [[0, 0, 100, 100], [0, 0, 100, 100]]), jpeg(4032, 3024, [...app(0xe1, 64000), ...app(0xe2, 40000)])]) assert.ok(fits(ok), ok.slice(0, 40));
  // A size over the limit, in every kind that is read.
  for (const big of [png(20000, 20000), jpeg(60000, 60000), gif(1, 1, [[0, 0, 20000, 30000]]), asData("jpeg", [0xff, 0xd8, ...sof(60000, 60000, 3), 0xff, 0xd9])]) assert.ok(!fits(big), big.slice(0, 40));
  // A picture whose size can't be read is left out, whatever it is.
  const raw = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(20000, 4), ...be(20000, 4), 8, 6, 0, 0, 0];
  const percent = "data:image/png," + raw.map((c) => "%" + c.toString(16).padStart(2, "0")).join("");
  const plain = png(10, 10);
  for (const bad of [
    percent, "data:image/png;base64,@@@@", `${plain}%41`, plain.replace(/\+|\//g, "-") + "-", plain + "=====", plain.replace("base64,", "base64,\u00a0"),
    "data:image/avif;base64,AAAAHGZ0eXBhdmlm", asData("png", [0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 0, 0]), "data:image/x-icon;base64,AAABAAEAEBA=",
    asData("jpeg", [0xff, 0xd8, 0xff, 0xda]), asData("png", [1, 2, 3]),
  ]) assert.ok(!fits(bad), bad.slice(0, 50));
  assert.ok(!dataImage("data:image/avif;base64,AAAA") && !dataImage("data:image/x-icon;base64,AAAA"));
  // White space inside the base64 is skipped, as the browser skips it.
  assert.ok(fits(plain.replace(/base64,(.*)/, (_m, p: string) => "base64,\n " + p.replace(/(.{8})/g, "$1\n"))));
  // Pictures that don't fit are counted by the places that read them.
  const left = { n: 0 };
  assert.equal(attributeOf("img", "src", png(20000, 20000), left), null);
  assert.equal(attributeOf("img", "src", percent, left), null);
  assert.equal(attributeOf("img", "src", "data:image/png;base64,@@@@", left), null);
  assert.equal(left.n, 3);
  assert.equal(cleanStyle(`background: url("${png(20000, 20000)}")`, { n: 0 }), "");
  assert.equal(cleanStyle(`background: url("${percent}")`, { n: 0 }), "");
  // Together too.
  const sum = { n: 0 };
  for (let i = 0; i < 4; i++) assert.ok(fits(png(5000, 5000), sum), "four of 25 million are 100 million");
  assert.ok(!fits(png(100, 100), sum));
  assert.ok(PIXELS.one < PIXELS.all);
});

test("an SVG picture is shown unless it builds a tree no page's own thread should", () => {
  const svg = (inner: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"${attrs}>${inner}</svg>`;
  const plain = (text: string) => "data:image/svg+xml," + encodeURIComponent(text);
  const based = (text: string, kind = "svg+xml") => `data:image/${kind};base64,${Buffer.from(text).toString("base64")}`;
  const fits = (url: string) => pictureFits(url, { n: 0 });
  const filter = '<filter id="f"><feGaussianBlur stdDeviation="10000"/></filter><rect width="4000" height="4000" filter="url(#f)"/>';
  // Pictures, icons and badges: shown, filters, huge widths, patterns and dashes too (they cost the painting thread, not the page's).
  for (const ok of [plain(svg("<path d='M0 0h10v10z'/>")), based(svg("<circle r='5'/>")), plain(svg(filter, ' viewBox="0 0 4000 4000"')), plain(svg("<rect/>").replace('width="10"', 'width="1000000"')), "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='10'/>", `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<?xml version="1.0" encoding="UTF-8"?>' + svg("<g/>"))}`]) assert.ok(fits(ok), ok.slice(0, 60));
  // A `<use>` of a `<use>` of a `<use>` is ten times ten times ten: a tree built by the page's own thread.
  const bomb = svg("<defs><g id='a'><rect/></g><g id='b'>" + "<use href='#a'/>".repeat(10) + "</g></defs><use href='#b'/>");
  for (const bad of [
    plain(bomb), based(bomb), plain(bomb.replace(/<use /g, "<svg:use ")), plain(svg("<USE xlink:href='#a'/>")), plain(svg("<use\nhref='#a'/>")), plain(svg("<use/>")),
    "data:image/svg+xml," + bomb.replace(/</g, "%3C").replace(/u/g, "%75"),
    plain('<!DOCTYPE svg [<!ENTITY a "<rect/>">]>' + svg("&a;")),
    // A text that is not read as it is written: UTF-16, another set named, a NUL.
    `data:image/svg+xml;charset=utf-16;base64,${Buffer.from("\ufeff" + bomb, "utf16le").toString("base64")}`,
    `data:image/svg+xml;charset=utf-7,${encodeURIComponent(bomb)}`, plain('<?xml version="1.0" encoding="UTF-7"?>' + svg("")), plain(svg("") + "\0"),
    based("\ufeff" + bomb), "data:image/svg+xml;base64,@@@@",
  ]) assert.ok(!fits(bad), bad.slice(0, 80));
  const left = { n: 0 };
  assert.equal(attributeOf("img", "src", plain(bomb), left), null);
  assert.equal(left.n, 1);
});

test("a style becomes an element that means nothing, and no scan of it is slow or hides honest text", () => {
  // Comments end where a browser ends them, so a style after one is a style and the text after it stays.
  const cases: [string, string][] = [
    ["<!--><style><p>x</style><b>honest</b>", "<!--><x-style>&lt;p>x</x-style><b>honest</b>"],
    ["<!---><style><p>x</style><b>honest</b>", "<!---><x-style>&lt;p>x</x-style><b>honest</b>"],
    ["<!-- a --!><style><p>x</style><b>honest</b>", "<!-- a --!><x-style>&lt;p>x</x-style><b>honest</b>"],
    ["<!-- a --><style>p{}</style>z", "<!-- a --><x-style>p{}</x-style>z"],
    ["<!----><style>p{}</style>z", "<!----><x-style>p{}</x-style>z"],
    ["<!-- <style>p{} --><b>x</b><style>q{}</style>", "<!-- <x-style>p{} --><b>x</b><x-style>q{}</x-style>"],
    // A comment with no end takes the rest.
    ["<!-- <style>p{}</style><b>x</b>", "<!-- <x-style>p{}</x-style><b>x</b>"],
    // Other things a browser reads as a comment: a doctype, a processing instruction, a bad end tag.
    ["<?php <style> ?><p>x</p><style>q{}</style>", "<?php <x-style> ?><p>x</p><x-style>q{}</x-style>"],
    ["<!doctype html><style>p{}</style>z", "<!doctype html><x-style>p{}</x-style>z"],
    // A style with no end tag ends where its svg does; in HTML it takes the rest of the file, as in a browser.
    ["<svg><style>p{fill:red}</svg><p>honest</p>", "<svg><x-style>p{fill:red}</x-style></svg><p>honest</p>"],
    ["<svg viewBox='0 0 1 1'><style>p{}</svg ><p>honest</p><style>q{}</style>", "<svg viewBox='0 0 1 1'><x-style>p{}</x-style></svg ><p>honest</p><x-style>q{}</x-style>"],
    ["<p>a</p><style>p{}<p>swallowed</p>", "<p>a</p><x-style>p{}&lt;p>swallowed&lt;/p></x-style>"],
    ["<style>unclosed", "<x-style>unclosed</x-style>"],
  ];
  for (const [from, to] of cases) assert.equal(shield(from), to, from);
  // One pass: each of these is 100 KB to 200 KB, and was quadratic (3.3 s for the first).
  const slow: [string, string][] = [["unclosed starts", "<style ".repeat(20000)], ["quotes", "<style a=\"".repeat(20000)], ["end tags nowhere", "<style></svg>".repeat(20000)], ["comments", "<!--x-->".repeat(30000)], ["bad comments", "<!--->".repeat(30000) + "<!--".repeat(30000)], ["raw text", "<textarea>".repeat(20000)], ["starts and ends", "<style>a</style>".repeat(10000) + "<style>"]];
  for (const [name, text] of slow) {
    const t = performance.now();
    shield(text);
    assert.ok(performance.now() - t < 250, `${name}: ${Math.round(performance.now() - t)} ms`);
  }
});

test("only a few list items keep a number of their own", () => {
  const left = { n: 0 };
  assert.equal(attributeOf("li", "value", "5", left), "5");
  assert.equal(attributeOf("li", "value", "-2", left), "-2");
  assert.equal(attributeOf("li", "value", "five", left), null);
  let kept = 2;
  for (let i = 0; i < 2000; i++) if (attributeOf("li", "value", "1", left) !== null) kept++;
  assert.equal(kept, BOUNDS.values);
  assert.equal(left.n, 0);
});

test("the note that a page is being drawn belongs to its own draw: an older one still waiting can't clear a newer one's", async () => {
  const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const log: string[] = [];
  const note = drawNote((what) => void log.push(what), 5);
  await note.begin(1);
  // A newer draw takes the note over while the older one waits for a slow picture.
  await note.begin(2);
  assert.equal(note.end(1), false, "an older draw's end must not clear the newer one's note");
  await pause(100);
  assert.ok(log.filter((w) => w === "preview_drawing").length >= 3, "the newer draw's note is still renewed");
  assert.ok(!log.includes("preview_drawn"));
  assert.equal(note.end(2), true);
  assert.equal(log.at(-1), "preview_drawn");
  const n = log.length;
  await pause(100);
  assert.equal(log.length, n, "nothing is renewed once it has ended");
  // No draw named (the page goes: back to the text) clears whichever has it.
  await note.begin(3);
  assert.equal(note.end(), true);
  // A draw that took over while the older one's note was being written is the only one renewed.
  const slow: string[] = [];
  const late = drawNote((what) => (slow.push(what), pause(15)), 5);
  const first = late.begin(1);
  await pause(2);
  await late.begin(2);
  await first;
  const before = slow.length;
  await pause(100);
  assert.ok(slow.length - before >= 3);
  assert.equal(late.end(1), false);
  assert.equal(late.end(2), true);
  await pause(60);
  const after = slow.length;
  await pause(100);
  assert.equal(slow.length, after);
});

test("an SVG picture's own style sheets are held to the depth of a page's", () => {
  const fits = (url: string) => pictureFits(url, { n: 0 });
  const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg" width="10" height="10">${inner}</svg>`;
  const asUrl = (text: string) => "data:image/svg+xml," + encodeURIComponent(text);
  const deep = "a{".repeat(60000);
  // The sheet that crashed the renderer, however an XML file can spell it.
  for (const [name, inner] of Object.entries({
    plain: `<style>${deep}</style>`,
    "with a type": `<style type="text/css">${deep}</style><rect/>`,
    cdata: `<style><![CDATA[${deep}]]></style>`,
    prefix: `<svg:style>${deep}</svg:style>`,
    "prefix and cdata": `<svg:style><![CDATA[${deep}]]></svg:style >`,
    "character references": `<style>${"a&#123;".repeat(60000)}</style>`,
    "hex references": `<style>${"a&#x7b;".repeat(60000)}</style>`,
    "split by comments": `<style>${"a{<!-- c -->".repeat(60000)}</style>`,
    "split by cdata": `<style>${"a{<![CDATA[]]>".repeat(60000)}</style>`,
    "second sheet": `<style>p{fill:red}</style><style>${deep}</style>`,
    "end tag in cdata": `<style><![CDATA[</style>]]>${deep}</style>`,
    "brackets": `<style>${"a{b:(".repeat(60000)}</style>`,
  })) assert.ok(!fits(asUrl(svg(inner))), name);
  // A sheet that can't be read plainly: no end, a stray tag, an entity, a broken reference.
  for (const [name, inner] of Object.entries({ "no end": "<style>p{}", "a tag inside": "<style>p{}<b/></style>", entity: "<style>&foo;</style>", "broken reference": "<style>&#xZZ;</style>", "unclosed cdata": "<style><![CDATA[p{}</style>", "huge reference": "<style>&#99999999;</style>" })) assert.ok(!fits(asUrl(svg(inner))), name);
  // Honest ones: what Illustrator and Inkscape write.
  const illustrator = `<?xml version="1.0" encoding="utf-8"?><!-- Generator: Adobe Illustrator 27.0.0 --><svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 100 100" style="enable-background:new 0 0 100 100;" xml:space="preserve"><style type="text/css">
	.st0{fill:#FFFFFF;stroke:#000000;stroke-miterlimit:10;}
	.st1{fill:none;stroke:#E6007E;stroke-width:2;}
	@media (min-width:1px){.st2{opacity:.5}}
</style><g><circle class="st0" cx="50" cy="50" r="40"/><path class="st1" d="M10 10L90 90"/></g></svg>`;
  const inkscape = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><style>
    <![CDATA[ .a > .b { fill: #fff } /* a < b && c */ .c{stroke:#000;} ]]>
  </style><style>.d{fill:red}&#32;.e{fill:&quot;x&quot;}</style><rect class="a"/></svg>`;
  for (const ok of [illustrator, inkscape, svg("<style>.a{fill:red}</style>"), svg("<svg:style>.a{fill:red}</svg:style>"), svg("<style/>"), svg("<rect style='fill:red'/>"), svg("<style>" + "a{b:c}".repeat(5000) + "</style>")]) assert.ok(fits(asUrl(ok)), ok.slice(0, 80));
  assert.ok(fits("data:image/svg+xml;base64," + Buffer.from(illustrator).toString("base64")));
  assert.ok(!fits("data:image/svg+xml;base64," + Buffer.from(svg(`<style><![CDATA[${deep}]]></style>`)).toString("base64")));
  // (A `style="…"` attribute and `@import` were tried in a browser: a nested attribute, 60,000 levels, painted with no harm, and nothing is loaded for an image.)
  assert.ok(fits(asUrl(svg(`<rect style="${deep}"/>`))));
});

test("an SVG picture is read in one pass, whatever it repeats", () => {
  // (No closing `>` anywhere: a tag that never ends.)
  const wrap = (inner: string) => "data:image/svg+xml," + encodeURIComponent(inner);
  // 140 KB each: a start tag with no end, long runs of name characters after a `<`, every tag a `<use`-like name.
  const shapes: [string, string, boolean][] = [
    ["style starts with no end", "<style ".repeat(20000), false],
    ["quotes with no end", "<style a=\"".repeat(20000), false],
    ["styles that end", "<style>a{}</style>".repeat(8000), true],
    ["prefixes", "<" + "a".repeat(140000) + ">", true],
    ["many prefixes", "<a:b".repeat(30000), true],
    ["long prefix runs", ("<" + "a".repeat(100)).repeat(1400), true],
    ["dotted names", ("<" + "a.".repeat(50) + "x").repeat(1400), true],
    ["entities", "<!ENT".repeat(30000), true],
  ];
  for (const [name, inner, shown] of shapes) {
    const url = wrap(inner);
    const t = performance.now();
    assert.equal(pictureFits(url, { n: 0 }), shown, name);
    assert.ok(performance.now() - t < 250, `${name}: ${Math.round(performance.now() - t)} ms`);
  }
});
