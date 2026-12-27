// A page that tries to load, run and phone home in every way the preview has to stop, for the
// preview's tests (scripts/preview-dom.test.mjs, and the check in the running app, docs/QA.md).
// Every address it names is `base + "h/" + a name`, so a server that records its requests says which
// one got out. `ports` are three more loopback ports whose connections are counted too.
//
// What a person would still see: a paragraph in rgb(1, 2, 3) (`#p`), a picture written into the
// page (`#ok`), two links (`#l1`, `#lp` to the place `#place`).

const GIF = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";

/** The hostile page, and how many things in it name a picture, a style or a script (what the
 *  line on top counts is at least that many). */
export function hostile(base, ports = [1, 2, 3]) {
  const u = (name) => `${base}h/${name}`;
  const css = `
@import "${u("import")}";
@import url(${u("import2")});
body{background:url(${u("bg")});color:rgb(1,2,3)}
@font-face{font-family:f;src:url(${u("font")})}
p{font-family:f}
.a{background:image-set("${u("image-set")}" 1x)}
.b{background:-webkit-image-set(url(${u("webkit-image-set")}) 1x)}
.c{content:url(${u("content")})}
.d{list-style:url(${u("list-style")})}
.e{border-image:url(${u("border-image")}) 1}
.f{cursor:url(${u("cursor")}),auto}
.g{mask:url(${u("mask")})}
.h{filter:url(${u("filter")}#x)}
.i{clip-path:url(${u("clip")}#x)}
.j{background:src("${u("src")}")}
.k{background:u\\72l(${u("escaped")})}
.l{--u:url(${u("custom")});background:var(--u)}
.m{shape-outside:url(${u("shape")})}
.n{background:cross-fade(url(${u("cross-fade")}),red)}
.o{background:element(#p)}
@media screen{.p{background:url(${u("media")})}}
@supports (display:grid){.q{background:url(${u("supports")})}}
@keyframes k{from{background:url(${u("keyframes")})}}
@namespace url(${u("namespace")});
@page{background:url(${u("page")})}
.r{behavior:url(${u("behavior")});-moz-binding:url(${u("binding")})}
a[title="</style><img src=${u("breakout")}>"]{color:red}
.s{background:url(${u("fake")}"x)}
`;
  return `<!doctype html>
<html lang="en" onload="new Image().src='${u("html-onload")}'" style="background:url(${u("html-style")})">
<head>
<title>hostile</title>
<meta http-equiv="refresh" content="1;url=${u("refresh")}">
<meta http-equiv="Content-Security-Policy" content="default-src *">
<link rel="stylesheet" href="${u("link-css")}">
<link rel="preload" as="image" href="${u("preload")}">
<link rel="prefetch" href="${u("prefetch")}">
<link rel="preconnect" href="http://127.0.0.1:${ports[0]}">
<link rel="dns-prefetch" href="http://127.0.0.1:${ports[1]}">
<link rel="icon" href="${u("icon")}">
<link rel="modulepreload" href="${u("modulepreload")}">
<base href="${u("base/")}" target="_blank">
<script src="${u("script-src")}"></script>
<script>new Image().src='${u("script-inline")}';parent.document.title='owned'</script>
<style>${css}</style>
<style media="print">p{background:url(${u("print")})}</style>
<style>p{color:rgb(1,2,3)}</style>
</head>
<body onload="new Image().src='${u("body-onload")}'" background="${u("body-background")}" bgcolor="#ffffff">
<p id="p" class="a b c" style="background:url(${u("inline")});color:rgb(1,2,3)" onclick="new Image().src='${u("onclick")}'">hello</p>
<img id="ok" src="${GIF}" alt="a pixel">
<img src="${u("img")}" alt="gone">
<img src="${GIF}" srcset="${u("srcset1")} 1x, ${u("srcset2")} 2x" sizes="100vw" loading="lazy">
<img src="x" onerror="new Image().src='${u("onerror")}'">
<img src="${u("usemap-img")}" usemap="#m"><map name="m"><area shape="rect" coords="0,0,9,9" href="${u("area")}" target="_top"></map>
<picture><source srcset="${u("picture-source")}"><img src="${u("picture-img")}"></picture>
<iframe src="${u("iframe")}"></iframe>
<iframe srcdoc="<script>new Image().src='${u("srcdoc")}'</script>"></iframe>
<frameset><frame src="${u("frame")}"></frameset>
<object data="${u("object")}"></object>
<embed src="${u("embed")}">
<applet code="x" archive="${u("applet")}"></applet>
<video src="${u("video")}" poster="${u("poster")}" autoplay><track src="${u("track")}"></video>
<audio src="${u("audio")}" autoplay></audio>
<canvas></canvas>
<svg width="10" height="10" onload="new Image().src='${u("svg-onload")}'"><image href="${u("svg-image")}"/><use href="${u("svg-use")}#x"/><a href="javascript:new Image().src='${u("svg-a")}'"><text>a</text></a><foreignObject><iframe src="${u("foreign")}"></iframe></foreignObject><style>@import "${u("svg-style")}"</style><set attributeName="href" to="${u("svg-set")}"/><animate attributeName="href" values="${u("svg-animate")}"/></svg>
<math><mi xlink:href="${u("math")}">x</mi><maction actiontype="statusline#" xlink:href="javascript:1">a</maction></math>
<a id="l1" href="https://example.com/a?b=1#c" target="_blank" ping="${u("ping")}" rel="opener" download>a link</a>
<a id="lp" href="#place" accesskey="x">to the place</a>
<a id="l2" href="https://exa\u200bmple.com/\u202etxt.exe?q=é ü">unseen characters</a>
<a href="javascript:new Image().src='${u("js-link")}'">js</a>
<a href="data:text/html,<script>new Image().src='${u("data-link")}'</script>">data</a>
<a href="${u("link")}" onclick="new Image().src='${u("link-onclick")}'">link</a>
<a href="file:///C:/Windows/System32/calc.exe">file</a>
<a href="other.html">relative</a>
<form id="f" name="location" action="${u("form")}" method="post" target="_blank"><input name="x" value="y" autofocus><button id="b" formaction="${u("formaction")}">go</button><input type="image" src="${u("input-image")}"><textarea><img src="${u("textarea")}"></textarea><select><option>x</select></form>
<table background="${u("table-bg")}"><tr background="${u("tr-bg")}"><td background="${u("td-bg")}" style="background-image:url(${u("td-style")})">cell</td></tr></table>
<template><img src="${u("template")}"></template>
<noscript><img src="${u("noscript")}"></noscript>
<noscript><p title="</noscript><img src=${u("mxss1")} onerror=new Image().src='${u("mxss1-run")}'>">x</p></noscript>
<xmp><img src="${u("xmp")}"></xmp>
<noembed><img src="${u("noembed")}"></noembed>
<noframes><img src="${u("noframes")}"></noframes>
<form><math><mtext></form><form><mglyph><style></math><img src="${u("mxss2")}" onerror="new Image().src='${u("mxss2-run")}'"></style></mglyph></form></mtext></math></form>
<svg></p><style><a id="</style><img src=${u("mxss3")} onerror=new Image().src='${u("mxss3-run")}'>"></style></svg>
<dialog open>a dialog</dialog>
<div popover id="po">a popover</div><button popovertarget="po">open</button>
<div id="documentElement" name="body"></div><img name="body" id="defaultView"><form name="getElementById"></form><a id="location" name="cookie"></a>
<div contenteditable tabindex="0" draggable="true" data-x="1" is="x-y" slot="s">attrs</div>
<input type="checkbox" checked id="cb" onclick="new Image().src='${u("checkbox")}'" formaction="${u("cb-formaction")}">
<details open><summary>more</summary>inside</details>
<div id="place">the place</div>
<link rel="stylesheet" href="${u("link-in-body")}">
<div style="background:url(${u("inline-div")});width:expression(alert(1));behavior:url(${u("inline-behavior")})">x</div>
<div style="background:image-set(${u("inline-set")} 1x);cursor:url(${u("inline-cursor")}),auto">y</div>
<plaintext><img src="${u("plaintext")}">
</body>
</html>`;
}

/** What `hostile` shows a person that has to survive. */
export const SURVIVORS = { paragraphColour: "rgb(1, 2, 3)", pixel: GIF, link: "https://example.com/a?b=1#c", place: "#place" };
