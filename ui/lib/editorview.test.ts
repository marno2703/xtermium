// What the editor draws around its text field: tab sizes, indent guides, whitespace marks and
// which line a scroll position falls in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canWrap, guideColumns, MAX_COLUMNS, indentWidth, lineAt, marked, pieces, tabSize, WRAP_LIMIT } from "./editorview.ts";

test("only 2, 4 and 8 are tab sizes; anything else is 4", () => {
  for (const n of [2, 4, 8]) assert.equal(tabSize(n), n);
  for (const n of [0, 1, 3, 5, 16, -4, 4.5, NaN, "4", null, undefined]) assert.equal(tabSize(n), 4);
});

test("a tab goes to the next tab stop, a space is one column", () => {
  assert.equal(indentWidth("", 4), 0);
  assert.equal(indentWidth("x", 4), 0);
  assert.equal(indentWidth("    x", 4), 4);
  assert.equal(indentWidth("\tx", 4), 4);
  assert.equal(indentWidth("\tx", 8), 8);
  assert.equal(indentWidth("  \tx", 4), 4);
  assert.equal(indentWidth("   \t\tx", 4), 8);
  assert.equal(indentWidth("  \t x", 2), 5);
  assert.equal(indentWidth("   ", 4), 3);
});

test("a guide stands at each tab stop inside the indentation", () => {
  assert.deepEqual(guideColumns("x", 4), []);
  assert.deepEqual(guideColumns("    x", 4), [0]);
  assert.deepEqual(guideColumns("        x", 4), [0, 4]);
  assert.deepEqual(guideColumns("      x", 4), [0, 4]);
  assert.deepEqual(guideColumns("\t\tx", 4), [0, 4]);
  assert.deepEqual(guideColumns("\t\tx", 8), [0, 8]);
  assert.deepEqual(guideColumns("  \t  x", 2), [0, 2, 4]);
  assert.deepEqual(guideColumns("  x", 4), [0]); // a partial indent still has its first stop
  assert.deepEqual(guideColumns("", 4), []);
  assert.deepEqual(guideColumns("\t", 2), [0]);
});

test("a line's pieces come back whole, each space and tab alone", () => {
  assert.deepEqual(pieces(""), []);
  assert.deepEqual(pieces("ab"), [["", "ab"]]);
  assert.deepEqual(pieces(" a\tb  "), [["sp", " "], ["", "a"], ["tab", "\t"], ["", "b"], ["sp", " "], ["sp", " "]]);
  for (const t of ["", "  \t x y\t", "tab\there", "ünï ⌘ 日本 語"]) assert.equal(pieces(t).map((p) => p[1]).join(""), t);
});

test("the line under a scroll position is found by the lines' own offsets", () => {
  // Rows per line: 1, 3, 1, 2, 1: lines start at 0, 18, 72, 90, 126 (18 px a row).
  const start = [0, 18, 72, 90, 126];
  const at = (y: number) => lineAt((i) => start[i], start.length, y);
  assert.equal(at(-5), 0);
  assert.equal(at(0), 0);
  assert.equal(at(17), 0);
  assert.equal(at(18), 1);
  assert.equal(at(71), 1);
  assert.equal(at(72), 2);
  assert.equal(at(125), 3);
  assert.equal(at(9999), 4);
  assert.equal(lineAt(() => 0, 0, 10), 0);
});

test("wrapping is for files up to 1 MB", () => {
  assert.equal(WRAP_LIMIT, 1024 * 1024);
  assert.ok(canWrap(0));
  assert.ok(canWrap(WRAP_LIMIT));
  assert.ok(!canWrap(WRAP_LIMIT + 1));
});

test("marks cut runs at spaces and tabs, and stop after the limit", () => {
  const out = marked([["k", "if x"], ["", "\t y"]], 100);
  assert.deepEqual(out, [["k", "if", ""], ["k", " ", "sp"], ["k", "x", ""], ["", "\t", "tab"], ["", " ", "sp"], ["", "y", ""]]);
  // Past the limit the text stays whole and unmarked: a minified file is one line of megabytes.
  const long = marked([["", "a b c d e f"]], 4);
  assert.equal(long.map((p) => p[1]).join(""), "a b c d e f");
  assert.ok(long.slice(0, -1).every((p) => p[1].length <= 1 || !p[2]));
  assert.equal(long.at(-1)?.[2], "");
});

test("a very long indent gets no more guides than a screen could show, and is not read past them", () => {
  const huge = " ".repeat(1_000_000) + "x";
  for (const tab of [2, 4, 8]) {
    const g = guideColumns(huge, tab);
    assert.equal(g.length, MAX_COLUMNS / tab);
    assert.equal(g.at(-1), MAX_COLUMNS - tab);
  }
  assert.deepEqual(guideColumns("\t".repeat(1_000_000), 8).length, MAX_COLUMNS / 8);
  // the width of a long indent is only read as far as asked
  assert.equal(indentWidth(huge, 4, 20), 20);
  assert.equal(indentWidth("  x", 4, 20), 2);
});
