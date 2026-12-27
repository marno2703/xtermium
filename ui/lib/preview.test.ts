// The decisions behind the editor's preview (preview.ts): what an address, an attribute and a style
// declaration may be, and that the frame's sandbox is never more than `allow-same-origin`. The walk
// over a whole page needs a DOM, which node hasn't: scripts/preview-dom.test.mjs runs it in a browser.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { aboutLink, attributeOf, BOUNDS, cleanStyle, cssDepth, namesAttachment, dataImage, declarationOk, declarations, hrefOf, isPage, lt, markdownCss, placeOf, POLICY, previewable, SANDBOX, valueOk } from "./preview.ts";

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
  assert.ok(cssDepth("a{b:c} @media x{p{d:e(f(g))}}") <= 5);
  assert.ok(cssDepth("a{".repeat(20000)) > BOUNDS.nest);
  assert.ok(cssDepth("@media all{".repeat(20000)) > BOUNDS.nest);
  assert.ok(cssDepth(":is(".repeat(100000)) > BOUNDS.nest);
  assert.ok(cssDepth("a{b:" + "[".repeat(500000)) > BOUNDS.nest);
  assert.ok(cssDepth("a{b:" + "calc(".repeat(100000)) > BOUNDS.nest);
  // Strings, comments and escapes don't hide it from both countings: closers in a string don't take it down...
  assert.ok(cssDepth(("a{" + '"' + "}".repeat(40) + '"').repeat(100)) > BOUNDS.nest);
  // ...nor does a bad string that the parser ends at the line's end and this does not.
  assert.ok(cssDepth(('a{"x\n' + "{".repeat(20)).repeat(20)) > BOUNDS.nest);
  assert.ok(cssDepth("/*" + "{".repeat(100) + "*/a{}") > BOUNDS.nest);
  assert.ok(cssDepth("a{" + "\\{".repeat(100) + "}") > BOUNDS.nest);
  // A long flat sheet is no deeper than a short one.
  assert.ok(cssDepth("a{b:c}".repeat(100000)) <= 2);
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
