// The preview's cleaning (ui/lib/preview.ts `cleanPage`) run for real: node has no DOMParser, so a
// headless Edge or Chrome loads the module and a hostile page (preview-hostile.mjs) in a frame set
// up as the editor sets it up, under the app's own content policy. A server on this computer
// records every request and every connection:
//   - the cleaned page, in the locked frame, makes none;
//   - the same page uncleaned, in a frame with only the sandbox, makes many, so the recorder
//     would have said so (a deliberately weakened frame is caught).
// Skipped where no Edge or Chrome is installed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import * as nodeModule from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostile } from "./preview-hostile.mjs";
import { FORMATTED } from "./preview-shapes.mjs";

const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const browser = BROWSERS.find((p) => existsSync(p));
// Node 22.13 and newer can take the types off the module; an older one skips this test.
const strip = nodeModule.stripTypeScriptTypes;

/** The app's own policy (tauri.conf.json), which the frame's page is under. */
const APP_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; connect-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'";

const listen = (server) => new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server.address().port)));

const PAGE = `<!doctype html><title>app</title><body><script type="module">
import { cleanPage, cssDepth, SANDBOX, TooBig } from "/preview.js";
import { CSS_BITS, FORMATTED, SHAPES } from "/shapes.js";
await fetch("/start");
const [clean, raw] = await (await fetch("/hostile")).json();
const frame = (html) => new Promise((ok) => {
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", SANDBOX);
  f.onload = () => ok(f);
  f.srcdoc = html;
  document.body.append(f);
});
const out = {};
const clock = performance.now();
out.ms = {};
// Pages that cost far more than their size (preview-shapes.mjs): refused or left out, each fast, and
// laid out in a frame as the editor does it. A crash of the renderer would end this test by itself.
out.shapes = {};
for (const [k, v] of Object.entries(SHAPES)) {
  await fetch("/progress?" + encodeURIComponent(k));
  const t = performance.now();
  let r, c;
  try { c = cleanPage(v); r = "ok:" + c.left; } catch (e) { r = e instanceof TooBig ? e.why : "ERROR " + e; }
  const cleanMs = Math.round(performance.now() - t);
  let layoutMs = 0;
  if (c) {
    const t2 = performance.now();
    const f = await frame(c.html);
    f.contentDocument.documentElement.offsetHeight;
    layoutMs = Math.round(performance.now() - t2);
    f.remove();
  }
  out.shapes[k] = [r, cleanMs, layoutMs];
}
out.ms.shapes = Math.round(performance.now() - clock);
// The depth check against the browser's own reading: for small random sheets over the characters that
// matter (and every shape an escape takes), cssDepth is never less than the nesting of the rules the
// browser makes of them.
{
  let seed = 12345;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * n | 0;
  const real = (rules) => Math.max(0, ...Array.from(rules, (r) => 1 + (r.cssRules ? real(r.cssRules) : 0)));
  const bad = [];
  let tried = 0, finite = 0;
  for (let i = 0; i < 150000 && bad.length < 5; i++) {
    const t = Array.from({ length: 1 + rnd(14) }, () => CSS_BITS[rnd(CSS_BITS.length)]).join("");
    const sheet = new CSSStyleSheet();
    try { sheet.replaceSync(t); } catch { continue; }
    tried++;
    const mine = cssDepth(t);
    if (mine !== Infinity) finite++;
    if (mine < real(sheet.cssRules)) bad.push([t, mine, real(sheet.cssRules)]);
  }
  out.fuzz = { tried, finite, bad };
}
out.ms.fuzz = Math.round(performance.now() - clock);
// Pages whose style has escapes outside strings keep their formatting.
out.formatted = Object.fromEntries(Object.entries(FORMATTED).map(([k, [page]]) => [k, cleanPage(page)]));
// The text a person sees is the browser's own reading of the page, whatever its comments and styles do
// (a style no end tag closes takes the rest of an HTML page, as it does there; svg and stray quotes aside).
{
  let seed = 3;
  const rnd = (n) => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * n | 0; };
  const bits = ["<style>", "</style>", "<style media=a>", "</style >", "<!--", "-->", "<!-->", "<!--->", "--!>", "-", "--", "<p>", "</p>", "<b>", "</b>", "honest", "t", "x{", "}", "<textarea>", "</textarea>", "<title>", "</title>", "<script>", "<" + "/script>", "<noscript>", "</noscript>", "<template>", "</template>", "<div>", "</div>", " ", "<br>", "<select>", "</select>", "<iframe>", "</iframe>", "<noembed>", "&amp;", "<!doctype html>", "<?x>", "<!x>", "<!-- x -->"];
  const GONE = "script noembed noframes template iframe frame frameset object embed applet svg math canvas audio video source track title textarea select option optgroup datalist button input output meter progress dialog slot portal fencedframe param head link meta base style x-style".split(" ");
  const norm = (s) => s.replace(/\\s+/g, " ").trim();
  const text = (html) => { const d = new DOMParser().parseFromString(html, "text/html"); for (const e of Array.from(d.querySelectorAll(GONE.join(",")))) e.remove(); return norm(d.body.textContent); };
  const bad = [];
  let tried = 0;
  for (let i = 0; i < 10000; i++) {
    const html = Array.from({ length: 1 + rnd(12) }, () => bits[rnd(bits.length)]).join("");
    tried++;
    const [mine, theirs] = [text(cleanPage(html).html), text(html)];
    if (mine !== theirs && bad.length < 5) bad.push([html, theirs, mine]);
  }
  out.visible = { tried, bad };
}
out.ms.visible = Math.round(performance.now() - clock);
// Pictures of every kind an honest page has show; those that can't be bounded don't, and are counted.
{
  const cv = document.createElement("canvas");
  cv.width = 40; cv.height = 30;
  const g = cv.getContext("2d");
  g.fillStyle = "#c33"; g.fillRect(0, 0, 40, 30); g.fillStyle = "#39c"; g.fillRect(10, 5, 20, 20);
  const jpg = cv.toDataURL("image/jpeg");
  const bin = atob(jpg.split(",")[1]);
  // A phone's JPEG: its EXIF and thumbnails come before the picture and take over 64 KB.
  const seg = (m) => "\\xff" + String.fromCharCode(m) + "\\xff\\xff" + "x".repeat(65533);
  const svg = (inner) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30">' + inner + "</svg>");
  const honest = {
    png: cv.toDataURL("image/png"), jpeg: jpg, "jpeg with EXIF": "data:image/jpeg;base64," + btoa(bin.slice(0, 2) + seg(0xe1) + seg(0xe2) + bin.slice(2)),
    webp: cv.toDataURL("image/webp"), gif: "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=", svg: svg('<rect width="40" height="30" fill="#c33"/>'),
    "svg with a filter": svg('<filter id="f"><feGaussianBlur stdDeviation="2"/></filter><rect width="30" height="20" filter="url(#f)"/>'),
  };
  const bomb = svg("<defs><g id='a'><rect width='1' height='1'/></g><g id='b'>" + "<use href='#a'/>".repeat(10) + "</g></defs><use href='#b'/>");
  const refused = { "percent-escaped": "data:image/png," + encodeURIComponent(atob(cv.toDataURL("image/png").split(",")[1])), "bad base64": "data:image/png;base64,@@@@", avif: "data:image/avif;base64,AAAAHGZ0eXBhdmlm", "use of use": bomb };
  const page = "<p>" + Object.entries({ ...honest, ...refused }).map(([k, v]) => '<img alt="' + k + '" src="' + v + '">').join("") + "</p>";
  const c = cleanPage(page);
  const f = await frame(c.html);
  await Promise.all([...f.contentDocument.images].map((i) => i.decode().catch(() => {})));
  out.pictures = { left: c.left, shown: [...f.contentDocument.images].filter((i) => i.naturalWidth > 0).map((i) => i.alt), kept: [...f.contentDocument.images].map((i) => i.alt), want: Object.keys(honest) };
  f.remove();
}
out.ms.pictures = Math.round(performance.now() - clock);
// A style's text is read as the text it was, and nothing after a style is taken into it.
out.styles = {
  angle: cleanPage('<style>p::before{content:"<b>&amp;"}</style><p>after</p>').html,
  swallow: cleanPage("<style><p>a</style><b>vis</b>").html,
  child: cleanPage("<style>div>p{color:red}</style><p>tail</p>").html,
  open: cleanPage("<p>x<style>p{color:blue}</style></p><i>after</i>").html,
};
const cleaned = cleanPage(clean);
out.cleaned = cleaned;
out.again = cleanPage(cleaned.html);
out.auto = cleanPage('<p>a</p><ul><li>b</li></ul><pre>c</pre><p dir="ltr">d</p>', { auto: true }).html;
const f = await frame(cleaned.html);
const d = f.contentDocument;
out.frame = {
  colour: getComputedStyle(d.getElementById("p")).color,
  pixel: d.getElementById("ok")?.naturalWidth,
  place: !!d.getElementById("place"),
  title: document.title,
  boxes: d.querySelectorAll("input[type=checkbox][checked][disabled]").length,
  inputs: d.querySelectorAll("input").length,
  metas: d.querySelectorAll("meta").length,
  firstInHead: d.head.firstElementChild?.localName,
  policy: d.querySelector("meta")?.getAttribute("content"),
  styles: [...d.querySelectorAll("style")].map((e) => e.textContent).concat([...d.querySelectorAll("[style]")].map((e) => e.getAttribute("style"))),
  addressed: [...d.querySelectorAll("*")].flatMap((e) => [...e.attributes].filter((a) => /127\\.0\\.0\\.1|^(?:https?|mailto|javascript|data|file):/i.test(a.value) && !/^data:image\\//.test(a.value)).map((a) => [e.localName, a.name, a.value])),
  tags: [...new Set([...d.querySelectorAll("*")].map((e) => e.localName))].sort(),
  attributes: [...new Set([...d.querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.name)))].sort(),
};
// Clicks on what is left: a script would show as a request, a navigation as a changed frame.
for (const e of d.querySelectorAll("a, area")) e.click();
d.getElementById("p").click();
// The weakened frame: the same page, uncleaned, with the sandbox alone.
await frame(raw);
setTimeout(() => fetch("/done", { method: "POST", body: JSON.stringify(out) }), 3500);
</script></body>`;

test("the cleaned page loads and runs nothing, in a frame set up as the editor does", { skip: (!browser && "no Edge or Chrome here") || (!strip && "this Node can't strip types"), timeout: 90000 }, async (t) => {
  // The recorder: one http server for every request, and four more ports for connections.
  const hits = [];
  const recorder = http.createServer((q, r) => (hits.push(q.url), r.end("x")));
  const recorderPort = await listen(recorder);
  const taps = [];
  const tapPorts = [];
  for (let i = 0; i < 4; i++) {
    const tap = net.createServer((s) => (hits.push(`CONNECT ${tapPorts[i]}`), s.on("error", () => {}), s.end()));
    tapPorts.push(await listen(tap));
    taps.push(tap);
  }
  const from = `http://127.0.0.1:${recorderPort}/`;
  const sources = [hostile(`${from}clean/`, tapPorts.slice(0, 2)), hostile(`${from}raw/`, tapPorts.slice(2))];
  const module = strip(readFileSync(new URL("../ui/lib/preview.ts", import.meta.url), "utf8"));

  let [started, progress] = [false, ""];
  let done;
  const finished = new Promise((ok) => (done = ok));
  const app = http.createServer((q, r) => {
    if (q.url === "/done") {
      let s = "";
      q.on("data", (c) => (s += c));
      q.on("end", () => (r.end(), done(JSON.parse(s))));
    } else if (q.url === "/start") (started = true, r.end());
    else if (q.url.startsWith("/progress?")) (progress = decodeURIComponent(q.url.slice(10)), r.end());
    else if (q.url === "/shapes.js") (r.setHeader("content-type", "text/javascript"), r.end(readFileSync(new URL("./preview-shapes.mjs", import.meta.url), "utf8")));
    else if (q.url === "/preview.js") (r.setHeader("content-type", "text/javascript"), r.end(module));
    else if (q.url === "/hostile") (r.setHeader("content-type", "application/json"), r.end(JSON.stringify(sources)));
    else (r.setHeader("content-security-policy", APP_CSP), r.setHeader("content-type", "text/html"), r.end(PAGE));
  });
  const appPort = await listen(app);

  const profile = mkdtempSync(join(tmpdir(), "xt-prev-"));
  const b = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `http://127.0.0.1:${appPort}/`], { stdio: "ignore" });
  const failed = new Promise((ok) => b.on("error", () => ok("the browser didn't start")));
  let out;
  let giveUp;
  try {
    out = await Promise.race([
      finished,
      failed,
      // Not started in 25 s: nothing to test with here. Started and not finished in 2 minutes: gone.
      new Promise((ok) => (giveUp = setTimeout(() => ok(started ? { crashed: progress } : "the browser didn't start in 25 s"), 25000))),
    ]);
    if (typeof out === "string" || out?.crashed === undefined) clearTimeout(giveUp);
    else {
      // It had started: wait on for the rest of the two minutes before calling it lost.
      out = await Promise.race([finished, new Promise((ok) => (giveUp = setTimeout(() => ok({ crashed: progress }), 95000)))]);
    }
  } finally {
    clearTimeout(giveUp);
    // The browser starts processes of its own and may leave them: its tree goes by id, and then
    // whatever was given this run's profile folder (found by the folder, which is in the
    // environment of this command and not in its text, so it can't find itself).
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(b.pid), "/T", "/F"]);
      spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ('*' + $env:XT_PROFILE + '*') -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"], { env: { ...process.env, XT_PROFILE: profile } });
    } else {
      b.kill();
      spawnSync("pkill", ["-f", profile]);
    }
    for (const s of [recorder, app, ...taps]) s.close();
    await new Promise((ok) => setTimeout(ok, 1500));
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }

  // A page that started and never finished took its browser's renderer down, or held it: not a skip.
  if (out?.crashed !== undefined) assert.fail(`the browser stopped answering while it read the shape "${out.crashed}"`);
  if (typeof out === "string") return t.skip(out);
  // 1. Nothing got out of the locked frame; the weakened one was caught.
  const clean = hits.filter((h) => h.startsWith("/clean/") || tapPorts.slice(0, 2).some((p) => h === `CONNECT ${p}`));
  const raw = hits.filter((h) => h.startsWith("/raw/") || tapPorts.slice(2).some((p) => h === `CONNECT ${p}`));
  t.diagnostic(`cleaned page: ${clean.length} requests or connections; the same page uncleaned in a bare sandbox: ${raw.length}`);
  assert.deepEqual(clean, [], "the cleaned page reached out");
  assert.ok(raw.length >= 5, `the uncleaned page in a bare sandbox should be caught reaching out, saw ${JSON.stringify(raw)}`);

  // 2. What the page became, read from the frame's own document (a page's text and attribute
  // values may still name an address: it is data there, as in a page about this very file).
  const html = out.cleaned.html;
  const { frame } = out;
  const tags = "a abbr address area article aside b bdi bdo big blockquote body br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 head header hgroup hr html i img input ins kbd li main map mark meta nav ol p pre q rp rt ruby s samp section small span strike strong style sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr".split(" ");
  assert.deepEqual(frame.tags.filter((t) => !tags.includes(t)), [], "an element that isn't allowed");
  const attributes = "checked disabled type align alt bgcolor class content dir hidden href http-equiv id lang name open src style title usemap coords shape".split(" ");
  assert.deepEqual(frame.attributes.filter((a) => !attributes.includes(a) && !a.startsWith("aria-")), [], "an attribute that isn't allowed");
  // An address is only ever a link's, or a title's text.
  assert.deepEqual(frame.addressed.filter(([tag, name]) => !(name === "href" && ["a", "area"].includes(tag)) && name !== "title"), []);
  assert.deepEqual(frame.addressed.filter(([, name, value]) => name === "href" && !/^(?:https?:|mailto:|#)/.test(value)), []);
  // Styles: only pictures in the page, no way to load anything else.
  for (const css of frame.styles) {
    for (const m of css.matchAll(/url\(([^)]*)\)/gi)) assert.match(m[1].replace(/^["']|["']$/g, ""), /^data:image\//i, `url(${m[1]})`);
    assert.doesNotMatch(css, /@import|@font-face|@keyframes|@namespace|@page|image-set|cross-fade|element\(|src\(|expression|behavior|binding|<|\\/i);
  }
  // Its policy is first in its head, and the only meta.
  assert.equal(frame.metas, 1);
  assert.equal(frame.firstInHead, "meta");
  assert.equal(frame.policy, "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'");
  assert.match(html, /^<!doctype html>/i);
  // What a person should still see.
  assert.equal(frame.colour, "rgb(1, 2, 3)");
  assert.equal(frame.pixel, 1);
  assert.ok(frame.place);
  // A task list's box stays, ticked and unchangeable; no other control does.
  assert.deepEqual([frame.boxes, frame.inputs], [1, 1]);
  assert.match(html, /href="https:\/\/example\.com\/a\?b=1#c"/);
  assert.match(html, /href="#place"/);
  assert.equal(frame.title, "app", "the page didn't reach the app's title");
  // Counted: pictures, styles and scripts it would have loaded or run.
  assert.ok(out.cleaned.left >= 30, `left out: ${out.cleaned.left}`);
  // Markdown's blocks take their direction from their text; a given one stays, code has none.
  assert.match(out.auto, /<p dir="auto">a<\/p><ul dir="auto"><li dir="auto">b<\/li><\/ul><pre>c<\/pre><p dir="ltr">d<\/p>/);
  t.diagnostic(`page time, ms (cumulative): ${JSON.stringify(out.ms)}`);
  // Pages that cost far more than their size are refused or have the costly part left out, each fast.
  // The limits are what a slow computer still passes: the app's own are a tenth of them.
  const slowest = Object.entries(out.shapes).sort((a, b) => b[1][1] + b[1][2] - (a[1][1] + a[1][2]))[0];
  t.diagnostic(`slowest shape: ${slowest[0]}, read ${slowest[1][1]} ms, laid out ${slowest[1][2]} ms`);
  t.diagnostic(Object.entries(out.shapes).sort((a, b) => b[1][1] + b[1][2] - (a[1][1] + a[1][2])).slice(0, 12).map(([k, v]) => `${k} ${v[1] + v[2]}`).join(", "));
  for (const [name, [result, cleanMs, layoutMs]] of Object.entries(out.shapes)) {
    assert.match(result, /^(?:ok:\d+|deep|many|cells|slow|long)$/, `${name}: ${result}`);
    assert.ok(cleanMs < 3000 && layoutMs < 8000, `${name} took ${cleanMs} + ${layoutMs} ms`);
  }
  // Styles that nest are left out, counted, not read; a fine page is shown whole.
  for (const name of Object.keys(out.shapes).filter((n) => n.startsWith("honest: "))) assert.equal(out.shapes[name][0], "ok:0", `${name} is shown whole`);
  assert.equal(out.shapes["url then escaped closers"][0], "ok:1");
  for (const name of ["rules nested", "media nested", "supports nested", ":is() nested", "value parentheses", "inline style nested", "nest in strings", "nest after bad strings", "escaped nest"]) assert.equal(out.shapes[name][0], "ok:1", name);
  assert.equal(out.shapes.fine[0], "ok:0");
  // A table is bound by its elements alone, and by what its spans take besides; deep nesting by depth and by depth times elements.
  assert.equal(out.shapes["table spans"][0], "cells");
  assert.equal(out.shapes["table cells with spans"][0], "ok:0");
  assert.equal(out.shapes["deep sup"][0], "deep");
  // Not deep, so not said to be: 50,000 elements 20 down are too many elements for the depth.
  assert.equal(out.shapes["moderate depth, many elements"][0], "many");
  for (const name of Object.keys(out.shapes).filter((n) => n.startsWith("limit: cells") || n.startsWith("limit: plain") || n.startsWith("limit: deep") || n.startsWith("limit: sup") || n.startsWith("limit: list") || n.startsWith("limit: nested"))) assert.equal(out.shapes[name][0], "ok:0", name);
  // The depth check holds against the browser's own reading of small random sheets, and reads some of them.
  t.diagnostic(`depth check against the browser: ${out.fuzz.tried} small sheets, ${out.fuzz.finite} read (the rest left out), ${out.fuzz.bad.length} read as shallower than the browser did`);
  assert.deepEqual(out.fuzz.bad, [], "cssDepth was less than the nesting the browser made");
  assert.ok(out.fuzz.tried > 20000 && out.fuzz.finite > 5000, JSON.stringify([out.fuzz.tried, out.fuzz.finite]));
  // Pages saved from Word, Tailwind, Font Awesome and Bootstrap keep their formatting: an escape outside a string doesn't cost the sheet.
  for (const [name, [, wants]] of Object.entries(FORMATTED)) {
    const { html: made, left } = out.formatted[name];
    for (const want of wants) assert.match(made, want, `${name}: ${want}`);
    assert.ok(left <= 3, `${name} left out ${left}`);
  }
  assert.equal(out.formatted.tailwind.left, 0);
  assert.equal(out.formatted.bootstrap.left, 0);
  // The text a person sees is the browser's own, wherever comments end and styles begin.
  t.diagnostic(`visible text against the browser's own reading: ${out.visible.tried} small pages, ${out.visible.bad.length} different`);
  assert.deepEqual(out.visible.bad, [], "the page shows other text than the browser's");
  // An honest page's pictures show; the ones that can't be bounded are left out and counted.
  const pic = out.pictures;
  assert.deepEqual(pic.shown, pic.want, JSON.stringify(pic));
  assert.equal(pic.left, 4, JSON.stringify(pic));
  // A style's text is whole, and what follows a style is not lost.
  assert.match(out.styles.angle, /content:"\\3c b>&amp;"/);
  assert.match(out.styles.angle, /<p>after<\/p>/);
  assert.match(out.styles.swallow, /<b>vis<\/b>/);
  assert.match(out.styles.child, /div ?> ?p\{color:red/);
  assert.match(out.styles.child, /<p>tail<\/p>/);
  assert.match(out.styles.open, /<i>after<\/i>/);
  // Parsed twice, it is the same: nothing in it changes into something else.
  assert.equal(out.again.html, html);
  assert.equal(out.again.left, 0);
});
