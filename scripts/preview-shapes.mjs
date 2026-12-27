// Pages that cost far more than their size, for the preview's tests (scripts/preview-dom.test.mjs):
// each is at most 2 MB, the most the editor previews. A browser that reads, styles or lays them
// out whole holds the app for seconds or crashes its renderer, and the window with it; the
// preview must leave out or refuse each, quickly. `big` is the size they are made at.
const big = 2 * 1024 * 1024;
const rep = (s, n = big) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const style = (css, body = "<p>x") => `<style>${css}</style>${body}`;

export const SHAPES = {
  // Styles that nest (the style parser crashes the renderer on tens of thousands of levels).
  "rules nested": style(rep("a{", 40000)),
  "media nested": style(rep("@media all{", 200000) + "p{color:red}"),
  "supports nested": style(rep("@supports (color:red){", 90000) + "p{color:red}"),
  ":is() nested": style(rep(":is(", 400000) + "a{}"),
  ":not() nested": style(rep(":not(", 400000) + "a{}"),
  "value parentheses": style("a{b:" + rep("(", 500000) + "}"),
  "value brackets": style("a{b:" + rep("[", 500000) + "}"),
  "value braces": style("a{b:" + rep("{", 500000) + "}"),
  "calc nested": style("a{b:" + rep("calc(", 400000) + "}"),
  "var nested": style("a{b:" + rep("var(--a,", 200000) + "}"),
  "inline style nested": `<p style="b:${rep("(", 500000)}">x`,
  "inline rules": `<p style="${rep("a{", 200000)}">x`,
  "media attribute": `<style media="${rep("(", 200)}">p{color:red}</style><p>x`,
  "nest in strings": style(rep('a{"' + "}".repeat(40) + '"', 40000)),
  "url then escaped closers": style("p{b:url(x/*);" + rep("a{\\}", 400000)),
  "nest after bad strings": style(rep('a{"x\n' + "{".repeat(20), 40000)),
  // Pages that are cheap to read and dear to lay out.
  "table spans": "<table><tr>" + rep("<td rowspan=65534 colspan=1000>x", 60000) + "</tr></table>",
  "table cells in one row": "<table><tr>" + rep("<td>x", 99000) + "</tr></table>",
  "table cells with spans": "<table><tr>" + rep("<td colspan=1000>x", 99000) + "</tr></table>",
  "table rows with rowspans": "<table>" + rep("<tr><td rowspan=65534>x", 30000) + "</table>",
  "tables in tables": rep("<table><tr><td>", 190 * 15) + rep("<p>x", 50000),
  "floats": rep("<p style='float:left;width:50%'>x", 99000),
  "columns": style("div{column-count:1000;column-gap:0;height:99999px}", "<div>" + rep("<p>x ", 90000)),
  "columns width": style("div{columns:1px;height:99999px}", "<div>" + rep("<p>x ", 90000)),
  "flex nested": rep("<div style='display:flex'>", 190) + rep("<p>x", 50000),
  "inline-blocks": rep("<span style='display:inline-block;width:3px'>x", 99000),
  "grid repeat": style("div{display:grid;grid-template-columns:repeat(100000,1px)}", "<div>" + rep("<p>x", 90000)),
  "grid subgrid": style("div{display:grid;grid-template-columns:subgrid}", "<div>" + rep("<p>x", 90000)),
  "grid auto-fill": style("div{display:grid;grid-template-columns:repeat(auto-fill,minmax(1px,1fr))}", "<div>" + rep("<p>x", 15000)),
  "counters": style("p{counter-increment:a 999999999}p:before{content:counter(a)}", rep("<p>x", 90000)),
  "shadows": style("p{box-shadow:" + rep("0 0 99px 99px red,", 5000) + "0 0 1px red;text-shadow:0 0 999px red}", rep("<p>x", 15000)),
  "filters": style("p{filter:blur(999px);backdrop-filter:blur(999px)}", rep("<p>x", 15000)),
  "zoom": style("p{zoom:1000}div{zoom:1000}", rep("<div><p>x", 15000)),
  "huge font": style("p{font-size:99999999px}", rep("<p>x", 15000)),
  "sticky": style("p{position:sticky;top:0}", rep("<p>x", 15000)),
  "layers": style("p{will-change:transform;transform:translateZ(0)}", rep("<p>x", 15000)),
  "nth-child of": style("p:nth-child(2n+1 of .a, .b, p){color:red}", rep("<p class=a>x", 15000)),
  "has": style("div:has(> p){color:red}", rep("<div><p>x</p>", 9000)),
  "unbroken balanced": style("p{text-wrap:balance;width:9px}", "<p>" + rep("x", 900000)),
  "selectors": style(rep("a,", 1000000) + "b{color:red}"),
  "rules": style(rep("a{color:red}", big)),
  "many elements": rep("<p>x</p>", big),
  "unclosed": rep("<div>", big),
  "misnested": rep("<b><i><a href=#>x</b></i></a>", big),
  "attributes": "<div " + Array.from({ length: 60000 }, (_, i) => `a${i}=1`).join(" ") + ">x</div>",
  "comments": rep("<!--x-->", big),
  "fine": "<!doctype html><h1>Fine</h1>" + rep("<p>A paragraph of text. <b>Bold</b> and <a href=#x>a link</a>.</p>", 100000),
};

// Honest files, at sizes people really have: they must be shown whole (`honest: …`). And the worst
// shapes that stay inside the limits (`limit: …`): shown, with what costs too much left out, and fast.
const GITHUB_LIKE = `body{font:16px/1.5 -apple-system,Segoe UI,sans-serif;max-width:980px;margin:0 auto;padding:45px;color:#1f2328}
h1,h2{border-bottom:1px solid #d0d7de;padding-bottom:.3em}code,pre{font-family:ui-monospace,SFMono-Regular,monospace;background:#f6f8fa}
pre{padding:16px;overflow:auto;border-radius:6px}blockquote{border-left:.25em solid #d0d7de;color:#656d76;padding:0 1em}
table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:6px 13px}tr:nth-child(2n){background:#f6f8fa}
a{color:#0969da;text-decoration:none}a:hover{text-decoration:underline}.note::before{content:"\\2014 ";color:#656d76}
@media (max-width:767px){body{padding:15px}}@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}}
img{max-width:100%}li+li{margin-top:.25em}kbd{border:1px solid #d0d7de;border-radius:6px;padding:3px 5px}`;
const page = (css, body) => `<!doctype html><html><head><meta charset=utf-8><title>t</title><style>${css}</style></head><body>${body}</body></html>`;
const rows = (n, cols) => Array.from({ length: n }, (_, i) => "<tr>" + Array.from({ length: cols }, (_, j) => `<td>${i * cols + j}</td>`).join("") + "</tr>").join("");
Object.assign(SHAPES, {
  "honest: long readme": page(GITHUB_LIKE, rep("<h2>Section</h2><p>Some <b>bold</b>, <i>italic</i> and <code>code</code> text with a <a href='https://example.com/x'>link</a>.</p><ul><li>one<li>two<li>three</ul><pre><code>fn main() {}\n</code></pre><blockquote><p>quoted</p></blockquote>", 600000)),
  "honest: man page": page("body{font-family:monospace}b{font-weight:700}", "<pre>" + rep("<b>NAME</b>\n       ls - list <i>directory</i> contents <b>-a</b>, <b>--all</b>\n", 400000) + "</pre>"),
  "honest: table 1000x10": page(GITHUB_LIKE, "<table>" + rows(1000, 10) + "</table>"),
  "honest: spreadsheet 5000x4": page(GITHUB_LIKE, "<table>" + rows(5000, 4) + "</table>"),
  "honest: table of 20000 cells": page(GITHUB_LIKE, "<table>" + rows(1000, 20) + "</table>"),
  "honest: generated api page": page(rep(".m{margin:8px 0;padding:5px}.m h3{font:600 14px monospace}.s{color:#666}", 50000), rep("<div class=m id=x><h3>method(arg)</h3><p class=s>Description <code>x</code>.</p><table><tr><td>arg<td>type</table><a href=#x>top</a></div>", 4500 * 118)),
  "honest: 58000 list items": page("li{margin:1px}", "<ul>" + rep("<li>item</li>", 58000 * 12) + "</ul>"),
  "limit: cells with spans": "<table><tr>" + rep("<td colspan=1000 rowspan=1000>x", 19000 * 32) + "</tr></table>",
  "limit: rows with rowspans": "<table>" + rep("<tr><td rowspan=65534>x<td colspan=65534>y", 9000 * 41) + "</table>",
  "limit: nested tables of cells": rep("<table><tr><td>", 15 * 15) + "<table>" + rows(1000, 19) + "</table>",
  "limit: floats": rep("<p style='float:left;width:50%'>x", 55000 * 34),
  "limit: flex nested": rep("<div style='display:flex;flex-wrap:wrap'>", 190) + rep("<p style='flex:1 1 1px'>x", 55000 * 25),
  "limit: inline-blocks": rep("<span style='display:inline-block;width:3px;height:3px'>x</span>", 30000 * 62),
  "limit: absolute": rep("<p style='position:absolute;left:1px;top:1px;width:99999px;height:99999px'>x", 28000 * 70),
  "limit: grid auto-fill": style("div{display:grid;grid-template-columns:repeat(auto-fill,minmax(1px,1fr));grid-auto-rows:1px}", "<div>" + rep("<p>x", 55000 * 4) + "</div>"),
  "limit: pictures": rep("<img src='data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' width=9999 height=9999>", 20000 * 100),
  "limit: wide pictures": rep("<img src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAATiAAAE4gCAYAAAA=' style='width:1px'>", 20000 * 100),
  "limit: text shadows": style("p{text-shadow:0 0 50px red,0 0 50px red,0 0 50px red,0 0 50px red,0 0 50px red;box-shadow:0 0 90px 90px red}", rep("<p>word ", 55000 * 8)),
  "limit: 1MB of styles": style(rep(".c1 .c2 > .c3:hover{color:red;margin:1px}", 1 << 20), rep("<p class=c1>x", 20000 * 13)),
});
