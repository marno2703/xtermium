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
