import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "./api.ts";
import { listTakes, offers, phase, pinned, polls, rows, tone, type Item } from "./containers.ts";

const item = (name: string, more: Partial<Item> = {}): Item => ({
  kind: "container",
  name,
  group: "",
  image: "nginx:alpine",
  state: "Up 3 days",
  running: true,
  ports: "",
  node: "",
  here: true,
  containers: [],
  namespace: "",
  restarts: 0,
  ...more,
});
const names = (r: { item: Item }[]) => r.map((x) => x.item.name);

test("running containers come first, each kind of state in name order", () => {
  const all = [item("zed", { running: false, state: "Exited (0) 1 hour ago" }), item("web-10"), item("api"), item("web-2"), item("migrate", { running: false, state: "Created" })];
  assert.deepEqual(names(rows(all, "")), ["api", "web-2", "web-10", "migrate", "zed"]);
});

test("a row knows where its item is in the list", () => {
  const all = [item("b", { running: false }), item("a")];
  assert.deepEqual(rows(all, "").map((r) => r.at), [1, 0]);
});

test("a group's name heads its first row, and groups keep the order they came in", () => {
  const all = [item("one", { group: "blue" }), item("two"), item("three", { group: "green" }), item("four", { group: "blue" }), item("five", { group: "green", running: false })];
  const r = rows(all, "");
  assert.deepEqual(names(r), ["two", "four", "one", "three", "five"]);
  assert.deepEqual(r.map((x) => x.head), [null, "blue", null, "green", null]);
});

test("a row is kept when every word is in its name, image, state or group", () => {
  const all = [
    item("web", { image: "nginx:1.27" }),
    item("cache", { image: "redis:7.4", state: "Up 2 hours (Paused)", running: false }),
    item("job", { image: "debian:12", state: "Exited (1) 3 minutes ago", running: false, group: "batch" }),
  ];
  assert.deepEqual(names(rows(all, "nginx")), ["web"], "image");
  assert.deepEqual(names(rows(all, "paused")), ["cache"], "state");
  assert.deepEqual(names(rows(all, "BATCH job")), ["job"], "group and name, in any case");
  assert.deepEqual(names(rows(all, "debian exited")), ["job"], "every word");
  assert.deepEqual(names(rows(all, "debian nginx")), [], "all of them, not one of them");
  assert.deepEqual(names(rows(all, "  ")), ["web", "cache", "job"], "blanks filter nothing");
});

test("a paused container is not running: no Start, no shell", () => {
  const paused = item("db", { running: false, state: "Up 2 hours (Paused)" });
  assert.equal(phase(paused), "paused");
  const o = offers(paused, true);
  assert.equal(o.start, false, "Docker refuses to start it");
  assert.equal(o.shell, false);
  assert.equal(o.logs, true);
  assert.equal(o.details, true);
});

test("what a row offers follows from its state", () => {
  const up = offers(item("a"), true);
  assert.deepEqual([up.shell, up.logs, up.stop, up.restart, up.start, up.details], [true, true, true, true, false, true]);
  const exited = item("b", { running: false, state: "Exited (0) 2 days ago" });
  assert.equal(phase(exited), "stopped");
  const o = offers(exited, true);
  assert.deepEqual([o.shell, o.logs, o.stop, o.restart, o.start, o.details], [false, true, false, false, true, true]);
  assert.equal(phase(item("c", { running: false, state: "Restarting (1) 5 seconds ago" })), "restarting");
  const loop = offers(item("c", { running: false, state: "Restarting (1) 5 seconds ago" }), true);
  assert.equal(loop.start, false, "it is starting by itself");
  assert.equal(loop.shell, false);
  assert.equal(loop.stop, true);
});

test("a name docker wouldn't take, and anything that isn't a container, offers nothing", () => {
  const none = { shell: false, logs: false, start: false, stop: false, restart: false, details: false };
  assert.deepEqual(offers(item("web; rm -rf /"), false), none);
  assert.deepEqual(offers(item("web", { kind: "service" }), true), none);
});

test("a state is told by its words, and its tone sums them up", () => {
  assert.equal(tone(item("a")), "ok");
  assert.equal(tone(item("a", { running: false, state: "Up 2 hours (Paused)" })), "warn");
  assert.equal(tone(item("a", { running: false, state: "Restarting (1) 5 seconds ago" })), "warn");
  assert.equal(tone(item("a", { running: false, state: "Exited (0) 2 days ago" })), "off");
  assert.equal(tone(item("a", { running: false, state: "Exited (137) 2 days ago" })), "error");
  assert.equal(tone(item("a", { running: false, state: "Dead" })), "error");
});

const place = (kind: Record<string, unknown> = {}): Session =>
  ({
    id: "place-id",
    name: "Docker on web1",
    folder: "prod",
    kind: { type: "containers", engine: "docker", on: "ssh-id", context: "", namespace: "", program: "", shell: "zsh", ...kind },
    style: {},
    color: "#abc",
    icon: "",
    notes: "keep out",
    modified: 5,
  }) as unknown as Session;

test("a shell or logs tab is an unsaved session named after the container and its place", () => {
  const s = pinned(place(), item("nginx"), "shell", "default");
  assert.equal(s.name, "nginx · Docker on web1");
  assert.equal(s.id, "", "never one of the saved sessions");
  assert.equal(s.folder, "");
  assert.equal(s.notes, "");
  assert.equal(s.modified, undefined);
  assert.deepEqual(s.kind, { type: "containers", engine: "docker", on: "ssh-id", context: "default", namespace: "", program: "", shell: "zsh", pin: { name: "nginx", open: "shell" } });
  assert.equal(pinned(place(), item("nginx"), "logs", "").kind.type === "containers" && (pinned(place(), item("nginx"), "logs", "").kind as { pin: { open: string } }).pin.open, "logs");
});

test("the context is the list's, unless the place names its own", () => {
  const ctx = (s: Session) => (s.kind as { context: string }).context;
  assert.equal(ctx(pinned(place(), item("a"), "shell", "from-list")), "from-list");
  assert.equal(ctx(pinned(place({ context: "mine" }), item("a"), "shell", "from-list")), "mine");
});

test("the place's own session is left as it was", () => {
  const p = place();
  const before = JSON.stringify(p);
  pinned(p, item("a"), "logs", "x");
  assert.equal(JSON.stringify(p), before);
});

test("the list is asked for only while it is seen, and nothing else is running", () => {
  const on = { visible: true, awake: true, locked: false, ready: true, running: false };
  assert.ok(polls(on));
  assert.ok(!polls({ ...on, visible: false }), "another tab in front, or a pane not shown");
  assert.ok(!polls({ ...on, awake: false }), "the window hidden or minimised");
  assert.ok(!polls({ ...on, locked: true }), "the app locked");
  assert.ok(!polls({ ...on, ready: false }), "the tab isn't up");
  assert.ok(!polls({ ...on, running: true }), "the last ask still runs");
});

test("Enter and Space on a row's button are the button's own, never the list's cursor's", () => {
  assert.equal(listTakes("Enter", true), false);
  assert.equal(listTakes(" ", true), false);
  assert.equal(listTakes("Enter", false), true, "on the list itself, Enter opens the cursor's row");
  assert.equal(listTakes("ArrowDown", true), true, "arrows walk the rows from a button too");
  assert.equal(listTakes("ContextMenu", true), true);
});
