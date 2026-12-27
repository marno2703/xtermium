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
  "escaped nest": style(rep("a{\\}", 400000)),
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
  "moderate depth, many elements": "<div>".repeat(19) + rep("<p>x", 50000 * 4),
  "deep sup": "<sup>".repeat(190) + "x" + rep("<br>", 50000 * 4),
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
  "limit: cells with spans": "<table><tr>" + rep("<td colspan=50>x", 19000 * 16) + "</tr></table>",
  "limit: plain cells": "<table><tr>" + rep("<td>x", 58000 * 5) + "</tr></table>",
  "limit: list values": "<ol>" + rep("<li value=5>x", 100 * 13) + rep("<li>x", 55000 * 5) + "</ol>",
  "limit: deep sup": "<sup>".repeat(90) + "x" + rep("<br>", 10500 * 4),
  "limit: deep vertical-align": "<span style='vertical-align:super'>".repeat(90) + "x" + rep("<br>", 10500 * 4),
  "limit: rows with rowspans": "<table>" + rep("<tr><td rowspan=65534>x<td colspan=65534>y", 9000 * 41) + "</table>",
  "limit: nested tables of cells": rep("<table><tr><td>", 8 * 15) + "<table>" + rows(1000, 19) + "</table>",
  "limit: floats": rep("<p style='float:left;width:50%'>x", 55000 * 34),
  "limit: flex nested": "<div style='display:flex;flex-wrap:wrap'>".repeat(15) + rep("<p style='flex:1 1 1px'>x", 55000 * 25),
  "limit: inline-blocks": rep("<span style='display:inline-block;width:3px;height:3px'>x</span>", 30000 * 62),
  "limit: absolute": rep("<p style='position:absolute;left:1px;top:1px;width:99999px;height:99999px'>x", 28000 * 70),
  "limit: grid auto-fill": style("div{display:grid;grid-template-columns:repeat(auto-fill,minmax(1px,1fr));grid-auto-rows:1px}", "<div>" + rep("<p>x", 55000 * 4) + "</div>"),
  "limit: pictures": rep("<img src='data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' width=9999 height=9999>", 20000 * 100),
  "limit: wide pictures": rep("<img src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAATiAAAE4gCAYAAAA=' style='width:1px'>", 20000 * 100),
  "limit: text shadows": style("p{text-shadow:0 0 50px red,0 0 50px red,0 0 50px red,0 0 50px red,0 0 50px red;box-shadow:0 0 90px 90px red}", rep("<p>word ", 55000 * 8)),
  "limit: 1MB of styles": style(rep(".c1 .c2 > .c3:hover{color:red;margin:1px}", 1 << 20), rep("<p class=c1>x", 20000 * 13)),
});

// Style sheets of pages people really have, short and true to life (written out, nothing downloaded).
// Each has escapes outside a string, which `cssDepth` must read and not give up on: a page saved from
// Word (`mso-level-text:\F0B7`) and every Tailwind page (`.sm\:flex`) must keep their formatting.
export const SHEETS = {
  word: `<!--
 /* Font Definitions */
 @font-face
\t{font-family:"Cambria Math";
\tpanose-1:2 4 5 3 5 4 6 3 2 4;}
@font-face
\t{font-family:Calibri;
\tpanose-1:2 15 5 2 2 2 4 3 2 4;}
 /* Style Definitions */
 p.MsoNormal, li.MsoNormal, div.MsoNormal
\t{margin:0in;
\tfont-size:11.0pt;
\tfont-family:"Calibri",sans-serif;}
h1
\t{mso-style-priority:9;
\tmso-style-link:"Heading 1 Char";
\tmargin-top:12.0pt;
\tmso-outline-level:1;
\tfont-size:16.0pt;
\tfont-family:"Calibri Light",sans-serif;
\tcolor:#2F5496;
\tfont-weight:normal;}
a:link, span.MsoHyperlink
\t{mso-style-priority:99;
\tcolor:#0563C1;
\ttext-decoration:underline;}
@page WordSection1
\t{size:8.5in 11.0in;
\tmargin:1.0in 1.0in 1.0in 1.0in;}
div.WordSection1
\t{page:WordSection1;}
 /* List Definitions */
 @list l0
\t{mso-list-id:1234567;
\tmso-list-type:hybrid;
\tmso-list-template-ids:-1;}
@list l0:level1
\t{mso-level-number-format:bullet;
\tmso-level-text:\\F0B7;
\tmso-level-tab-stop:.5in;
\tmso-level-number-position:left;
\ttext-indent:-.25in;
\tfont-family:Symbol;}
ol
\t{margin-bottom:0in;}
ul
\t{margin-bottom:0in;}
-->`,
  tailwind: `*,::before,::after{--tw-border-spacing-x:0;--tw-ring-offset-width:0px;box-sizing:border-box;border-width:0;border-style:solid;border-color:#e5e7eb}
.container{width:100%}
@media (min-width:640px){.container{max-width:640px}.sm\\:flex{display:flex}.sm\\:w-1\\/2{width:50%}}
.hover\\:bg-blue-500:hover{--tw-bg-opacity:1;background-color:rgb(59 130 246/var(--tw-bg-opacity))}
.\\32xl\\:p-4{padding:1rem}
.md\\:w-\\[calc\\(100\\%-2rem\\)\\]{width:calc(100% - 2rem)}
.before\\:content-\\[\\'\\'\\]::before{content:var(--tw-content)}
.group:hover .group-hover\\:block{display:block}
.text-\\[\\#1da1f2\\]{color:#1da1f2}`,
  fontAwesome: `:root,:host{--fa-style-family-classic:'Font Awesome 6 Free';--fa-font-solid:normal 900 1em/1 'Font Awesome 6 Free'}
@font-face{font-family:'Font Awesome 6 Free';font-style:normal;font-weight:900;font-display:block;src:url(../webfonts/fa-solid-900.woff2) format("woff2"),url(../webfonts/fa-solid-900.ttf) format("truetype")}
.fa-solid,.fas{font-family:'Font Awesome 6 Free';font-weight:900}
.fa-glass::before{content:"\\f000"}
.fa-0::before{content:"\\30"}
.fa-2xs{font-size:.625em;line-height:.1em;vertical-align:.225em}
.fa-sr-only{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}`,
  bootstrap: `:root,[data-bs-theme=light]{--bs-blue:#0d6efd;--bs-font-sans-serif:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue","Noto Sans","Liberation Sans",Arial,sans-serif,"Apple Color Emoji";--bs-gradient:linear-gradient(180deg, rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0))}
*,::after,::before{box-sizing:border-box}
@media (prefers-reduced-motion:no-preference){:root{scroll-behavior:smooth}}
.btn{--bs-btn-padding-x:0.75rem;display:inline-block;padding:var(--bs-btn-padding-y) var(--bs-btn-padding-x);cursor:pointer}
.accordion-button:not(.collapsed)::after{background-image:url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='%23052c65'%3e%3cpath fill-rule='evenodd' d='M1.646 4.646a.5.5 0 0 1 .708 0L8 10.293l5.646-5.647a.5.5 0 0 1 .708.708l-6 6a.5.5 0 0 1-.708 0l-6-6a.5.5 0 0 1 0-.708z'/%3e%3c/svg%3e")}
.col-md-6{flex:0 0 auto;width:50%}
.bi-x::before{content:"\\f62a"}
.visually-hidden{clip:rect(0,0,0,0)!important}`,
};

/** The pieces small random style sheets are made of, to set `cssDepth` against the browser's own
 *  reading of them: brackets, strings, comments, `url(`, and every escape's shape. */
export const CSS_BITS = ["{", "}", "(", ")", "[", "]", "\\", "\\7b ", "\\75 ", "\\72", "u\\rl(", "\\75rl(", "ur\\l(", "\"", "'", "/", "*", "url(", "a", ";", "\n", "\f", "@media all", ":", " ", "/*", "*/", "url(x", "b:", "\r", "U+", "?", "@import", "<!--", "-->", "\ufeff", "\0", "url (", "\\\n", "\\}", "\\{", "\\)", "\\/", "\\*", "\\\"", "\\'", "\\7d", "\\7d\r\n", "\\0000007b", "\\\r\n", "é", "-", "_", "1", "\\f", "\\9"];

/** Pages whose style must come out with its formatting: each page, then what its output must hold. */
export const FORMATTED = {
  word: [`<html><head><style>${SHEETS.word}</style></head><body><p class=MsoNormal>Hello</p><h1>Title</h1></body></html>`, [/MsoNormal/, /margin:0in/, /font-family:Calibri/]],
  tailwind: [`<style>${SHEETS.tailwind}</style><div class="sm:flex">x</div>`, [/\.sm\\:flex\{display:flex/, /\.hover\\:bg-blue-500:hover/, /box-sizing:border-box/]],
  "font awesome": [`<style>${SHEETS.fontAwesome}</style><i class="fa-solid fa-glass"></i>`, [/\.fa-glass::before\{content:"\uf000"/, /\.fa-2xs\{font-size:0\.625em/]],
  bootstrap: [`<style>${SHEETS.bootstrap}</style><button class=btn>x</button>`, [/\.btn\{/, /\.col-md-6\{/, /\.bi-x::before\{content:"\uf62a"/, /background-image:url\("data:image\/svg\+xml/]],
};
