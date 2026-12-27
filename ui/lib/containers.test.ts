import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "./api.ts";
import { cursorStays, isInit, listTakes, nameOk, offers, phase, pinned, pinSession, placeFor, polls, restartable, rowKey, rows, sameList, settled, spaceEnter, switchEngine, targetOf, tone, type Item, type Listed } from "./containers.ts";

const item = (name: string, more: Partial<Item> = {}): Item => ({
  kind: "container",
  id: "",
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
  ready: "",
  owner: "",
  logged: [],
  init: [],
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

test("a name docker wouldn't take, and anything that isn't a container, a service or a task, offers nothing", () => {
  const none = { shell: false, logs: false, start: false, stop: false, restart: false, details: false, pin: false };
  assert.deepEqual(offers(item("web; rm -rf /"), false), none);
  assert.deepEqual(offers(item("web; rm -rf /", { kind: "service" }), false), none);
  assert.deepEqual(offers(item("web", { kind: "pod" }), false), none);
  assert.deepEqual(offers({ ...item("web"), kind: "nothing" as Item["kind"] }, true), none);
});

const service = (name: string, more: Partial<Item> = {}) => item(name, { kind: "service", id: "gre8zmeb0hse", state: "3 of 3 replicas", ...more });
const task = (name: string, service: string, more: Partial<Item> = {}) =>
  item(name, { kind: "task", id: "d894199aaf8f", group: service, node: "mgr", state: "Running 2 minutes ago", ...more });

test("a service has its logs and details, a task its shell and logs where it runs, and neither is pinned", () => {
  const o = offers(service("web"), true);
  assert.deepEqual([o.shell, o.logs, o.details, o.start, o.stop, o.restart, o.pin], [false, true, true, false, false, false, false]);
  const here = offers(task("web.1.abc", "web"), true);
  assert.deepEqual([here.shell, here.logs, here.details, here.stop, here.restart, here.start, here.pin], [true, true, false, false, false, false, false]);
  // a task that isn't running yet has its container's logs, and no shell
  const starting = offers(task("web.1.abc", "web", { running: false, state: "Starting 1 second ago" }), true);
  assert.deepEqual([starting.shell, starting.logs], [false, true]);
  // one that runs on another node has nothing here; one with no container on this node has nothing either
  const away = task("web.3.abc", "web", { here: false, id: "", node: "worker" });
  assert.deepEqual(Object.values(offers(away, true)), [false, false, false, false, false, false, false]);
  assert.deepEqual(Object.values(offers(task("web.4.abc", "web", { id: "" }), true)), [false, false, false, false, false, false, false]);
});

test("a task elsewhere names its node to the backend, and a service is pinned by a name with a slash", () => {
  assert.equal(targetOf(task("web.3.abc", "web", { here: false, node: "worker" })).elsewhere, "worker");
  assert.equal(targetOf(task("web.1.abc", "web")).elsewhere, "");
  assert.equal(targetOf(item("web", { id: "d89" })).elsewhere, "");
  assert.equal(targetOf(service("web")).id, "gre8zmeb0hse");
  assert.notEqual(rowKey(service("web")), rowKey(item("web")), "a container and a service may share a name");
  const pin = (i: Item) => (pinned(place(), i, "logs", "default").kind as { pin: { name: string } }).pin.name;
  assert.equal(pin(service("web")), "service/web");
  assert.equal(pin(task("web.1.abc", "web")), "web.1.abc");
  assert.equal(pin(item("web")), "web");
});

test("a Swarm's services come after the containers, each with its tasks under it", () => {
  const all = [
    task("web.2.b", "web"),
    service("web"),
    item("solo"),
    task("web.10.c", "web", { running: false, state: "Failed 3 seconds ago" }),
    service("api", { state: "0 of 1 replicas", running: false }),
    task("web.1.a", "web", { here: false, id: "", node: "worker" }),
    item("zed", { running: false, state: "Exited (0) 1 hour ago" }),
    task("api.1.d", "api", { running: false, state: "Pending 1 second ago", node: "" }),
  ];
  const r = rows(all, "");
  assert.deepEqual(names(r), ["solo", "zed", "web", "web.1.a", "web.2.b", "web.10.c", "api", "api.1.d"]);
  assert.deepEqual(r.map((x) => !!x.swarm), [false, false, true, false, false, false, false, false], "the section starts at the first service");
  assert.deepEqual(r.map((x) => !!x.nested), [false, false, false, true, true, true, false, true]);
  assert.deepEqual(rows(all, "").map((x) => x.at), [2, 6, 1, 5, 0, 3, 4, 7], "each knows its place in the list");
  // a search keeps the tasks that match and the service they are under, not the other services
  assert.deepEqual(names(rows(all, "failed")), ["web", "web.10.c"]);
  assert.deepEqual(names(rows(all, "worker")), ["web", "web.1.a"], "by node");
  assert.deepEqual(names(rows(all, "api")), ["api", "api.1.d"], "the service's own name finds its tasks");
  assert.deepEqual(names(rows(all, "solo")), ["solo"]);
  // no Swarm: nothing changes
  assert.deepEqual(rows([item("a")], "").map((x) => [x.swarm, x.nested]), [[undefined, undefined]]);
});

test("a service and a task are told by their replicas and their words", () => {
  assert.equal(tone(service("a")), "ok");
  assert.equal(tone(service("a", { state: "2 of 3 replicas" })), "warn");
  assert.equal(tone(service("a", { state: "0 of 3 replicas" })), "error");
  assert.equal(tone(service("a", { state: "0 of 0 replicas" })), "off", "scaled to none");
  assert.equal(tone(service("a", { state: "something else" })), "off");
  assert.equal(tone(service("a", { state: "global: 3/3" })), "ok", "a global service's own words");
  assert.equal(tone(service("a", { state: "global: 2/3" })), "warn");
  assert.equal(tone(service("a", { state: "replicated-job: 0/1 (0/1 completed)" })), "off", "a job has run or it hasn't");
  assert.equal(tone(service("a", { state: "global-job: 0/3 (0/3 completed)" })), "off", "nor does a global job's count say it is unwell");
  assert.equal(tone(task("a.1.x", "a")), "ok");
  assert.equal(tone(task("a.1.x", "a", { running: false, state: "Failed 3 seconds ago: task: non-zero exit (1)" })), "error");
  assert.equal(tone(task("a.1.x", "a", { running: false, state: "Rejected 1 second ago" })), "error");
  assert.equal(tone(task("a.1.x", "a", { running: false, state: "Starting 1 second ago" })), "warn");
  assert.equal(tone(task("a.1.x", "a", { running: false, state: "Shutdown 2 seconds ago" })), "off");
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

test("only an init container is told as one: a crashing app beside a running side container is not", () => {
  const p = item("p", { kind: "pod", logged: ["wait", "app", "side"], containers: ["side"], init: ["wait"] });
  assert.deepEqual(p.logged.filter((n) => isInit(p, n)), ["wait"]);
  assert.equal(isInit(p, "app"), false);
});

test("a list that is the one before it is not drawn again", () => {
  const l = (names: string[], state = "Up"): Listed => ({ items: names.map((n) => item(n, { state })), actionable: names.map(() => true), context: "c", namespace: "", said: "", server: "" });
  assert.ok(sameList(l(["a", "b"]), l(["a", "b"])));
  assert.ok(!sameList(l(["a", "b"]), l(["a", "b"], "Exited")), "a state changed");
  assert.ok(!sameList(l(["a"]), l(["a", "b"])));
  assert.ok(!sameList(null, l([])), "the first list is always taken");
});

test("the cursor stays on its row, moves to the row that took its place when it is gone, and is none in an empty list", () => {
  assert.equal(cursorStays(["a", "b", "c"], ["a", "b", "c"], "b"), "b");
  assert.equal(cursorStays(["a", "c"], ["a", "b", "c"], "b"), "c", "the row after it took its place");
  assert.equal(cursorStays(["a", "b"], ["a", "b", "c"], "c"), "b", "the last row went: the one before it");
  assert.equal(cursorStays([], ["a"], "a"), null);
  assert.equal(cursorStays(["a"], [], null), null);
});

test("an Enter held down opens one shell, not one for every repeat", () => {
  assert.equal(listTakes("Enter", false, true), false);
  assert.equal(listTakes("Enter", false, false), true);
  assert.equal(listTakes("ArrowDown", false, true), true, "arrows repeat to walk the list");
});

test("a context and a program typed for one engine stay with it: switching clears them, switching back brings them back", () => {
  const kind = (): Extract<import("./api.ts").Kind, { type: "containers" }> => ({ type: "containers", engine: "docker", on: "", context: "desktop-linux", namespace: "", program: "sudo docker", shell: "" });
  const kept = {};
  const k = kind();
  switchEngine(k, "kubernetes", kept);
  assert.deepEqual([k.engine, k.context, k.program], ["kubernetes", "", ""]);
  k.context = "prod";
  k.program = "oc";
  switchEngine(k, "podman", kept);
  assert.deepEqual([k.context, k.program], ["", ""]);
  switchEngine(k, "docker", kept);
  assert.deepEqual([k.context, k.program], ["desktop-linux", "sudo docker"], "back where it was typed");
  switchEngine(k, "kubernetes", kept);
  assert.deepEqual([k.context, k.program], ["prod", "oc"]);
  switchEngine(k, "kubernetes", kept);
  assert.deepEqual([k.context, k.program], ["prod", "oc"], "the same engine again changes nothing");
});

test("only Kubernetes keeps a namespace or a pinned pod's container", () => {
  const k = (engine: "docker" | "kubernetes") => ({ type: "containers" as const, engine, namespace: "shop", pin: { name: "web", container: "app", open: "shell" as const } });
  const docker = settled(k("docker"));
  assert.deepEqual([docker.namespace, docker.pin?.container], ["", undefined]);
  const kube = settled(k("kubernetes"));
  assert.deepEqual([kube.namespace, kube.pin?.container], ["shop", "app"]);
});

test("Enter in the namespace question takes the exact name, then the only match, else what was typed", () => {
  const list = ["default", "kube", "kube-system", "kube-public", "shop"];
  assert.equal(spaceEnter(list, "kube"), "kube", "not kube-system");
  assert.equal(spaceEnter(list, "  shop "), "shop");
  assert.equal(spaceEnter(list, "sho"), "shop", "the only one that holds it");
  assert.equal(spaceEnter(list, "kube-"), "kube-", "two hold it: what was typed, as typed");
  assert.equal(spaceEnter(list, "Brand-New"), "Brand-New", "not in the list: as typed");
  assert.equal(spaceEnter(["kube-system"], "kube"), "kube-system", "one match");
});

test("Enter and Space on a row's button are the button's own, never the list's cursor's", () => {
  assert.equal(listTakes("Enter", true), false);
  assert.equal(listTakes(" ", true), false);
  assert.equal(listTakes("Enter", false), true, "on the list itself, Enter opens the cursor's row");
  assert.equal(listTakes("ArrowDown", true), true, "arrows walk the rows from a button too");
  assert.equal(listTakes("ContextMenu", true), true);
});

const copy = (name: string, n: number) => (n === 1 ? `${name} (copy)` : `${name} (copy ${n})`);
const saved = (name: string, folder: string) => ({ id: name + folder, name, folder, kind: { type: "shell", program: "", dir: "" } }) as unknown as Session;

test("Pin as a session saves what the shell of the list opens, beside the place's own and named after the container", () => {
  const s = pinSession(place(), item("nginx"), "default", [], copy);
  assert.equal(s.name, "nginx");
  assert.equal(s.folder, "prod", "the place's folder");
  assert.equal(s.id, "", "the page gives it its own");
  // the same kind, so the same argv: the pin says what it opens, and the list's shell is what a click on Shell makes
  assert.deepEqual(s.kind, pinned(place(), item("nginx"), "shell", "default").kind);
});

test("a name taken in that folder is followed as Duplicate does, and another folder's doesn't count", () => {
  const taken = [saved("nginx", "prod"), saved("other", "prod"), saved("nginx", "lab")];
  assert.equal(pinSession(place(), item("nginx"), "", taken, copy).name, "nginx (copy)");
  assert.equal(pinSession(place(), item("nginx"), "", [...taken, saved("nginx (copy)", "prod")], copy).name, "nginx (copy 2)");
  assert.equal(pinSession(place(), item("web"), "", taken, copy).name, "web");
  assert.equal(pinSession(place({}), item("nginx"), "", [saved("nginx", "lab")], copy).name, "nginx");
});

test("a place that was opened without being saved has no folder, so the pin goes to the top", () => {
  assert.equal(pinSession(pinned(place(), item("a"), "shell", "d"), item("web"), "d", [], copy).folder, "");
});

test("the place of a pin: the saved one it matches, else one made from the pin's own fields", () => {
  const pin = pinned(place({ context: "ctx", program: "sudo docker" }), item("api"), "shell", "");
  const mine = place({ context: "ctx", program: "sudo docker" });
  const found = placeFor(pin, [saved("x", ""), place({ context: "other", program: "sudo docker" }), mine], "Docker on web1");
  assert.equal(found, mine, "same engine, server, context and program");
  for (const odd of [{ engine: "podman" }, { on: "another" }, { context: "x" }, { program: "docker" }]) {
    const made = placeFor(pin, [place({ context: "ctx", program: "sudo docker", ...odd })], "Docker on web1");
    assert.equal(made.id, "", `${JSON.stringify(odd)} is not the place`);
  }
  // the same context first, else the same fields with no context (places mostly name none), never another context
  const bare = place({ program: "sudo docker", context: "" });
  const exact = place({ program: "sudo docker", context: "ctx" });
  assert.equal(placeFor(pin, [bare, exact], "x"), exact, "the same context first, wherever it is");
  assert.equal(placeFor(pin, [place({ context: "other", program: "sudo docker" }), bare], "x"), bare, "else the place with no context");
  assert.equal(placeFor(pin, [place({ context: "other", program: "sudo docker" })], "x").id, "", "never another context");
  const made = placeFor(pin, [], "Docker on web1");
  assert.equal(made.name, "Docker on web1");
  assert.equal(made.id, "");
  assert.equal(made.folder, "");
  assert.deepEqual(made.kind, { type: "containers", engine: "docker", on: "ssh-id", context: "ctx", namespace: "", program: "sudo docker", shell: "zsh", pin: null });
  // a place saved with a pin of its own is a pin, not the place
  assert.equal(placeFor(pin, [pin], "x").id, "");
});

test("a program for each system is one value, as written", () => {
  const prog = { windows: "docker.exe", macos: "docker", linux: "docker" };
  const pin = pinned(place({ program: prog }), item("api"), "shell", "");
  assert.equal(placeFor(pin, [place({ program: { ...prog } })], "x").id, "place-id");
  assert.equal(placeFor(pin, [place({ program: "" })], "x").id, "");
});

test("a container's name is held to the rule of the backend", () => {
  for (const ok of ["web", "web-1", "a.b_c:d/e@f", "9lives", "x".repeat(253)]) assert.ok(nameOk(ok), ok);
  for (const bad of ["", "-rf", ".hidden", "web; rm -rf /", "$(id)", "a b", "line\nbreak", "x".repeat(254), " web"]) assert.ok(!nameOk(bad), JSON.stringify(bad));
});

test("only a container the program would take can be pinned: not a Swarm service or task, not a name it refuses", () => {
  assert.ok(offers(item("web"), true).pin);
  assert.ok(offers(item("web", { running: false, state: "Exited (0) 1 hour ago" }), true).pin, "a stopped one can be pinned: its shell fails with Docker's words until it is up");
  assert.ok(!offers(item("web"), false).pin);
  for (const kind of ["service", "task"] as const) assert.ok(!offers(item("web", { kind }), true).pin, kind);
});

// ---- Kubernetes (task 8): pods, as the real cluster's list reads them

const pod = (name: string, more: Partial<Item> = {}) =>
  item(name, { kind: "pod", id: `uid-${name}`, namespace: "shop", state: "Running", ready: "1/1", owner: "deployment/web", group: "Deployment web · shop", containers: ["web"], logged: ["web"], image: "busybox:1.36", ...more });

test("a pod offers a shell where a container runs, logs where one ran, details always, and a restart to what rolls", () => {
  const up = offers(pod("web-1"), true);
  assert.deepEqual([up.shell, up.logs, up.details, up.restart, up.pin, up.start, up.stop], [true, true, true, true, true, false, false], "Kubernetes has no start or stop");
  // Completed: its logs, no shell. Pending with no node, or an image that can't be pulled: neither, and its description says why
  const done = offers(pod("migrate", { running: false, state: "Completed", ready: "0/1", owner: "job/migrate", containers: [] }), true);
  assert.deepEqual([done.shell, done.logs, done.details, done.restart], [false, true, true, false], "a Job runs once");
  const stuck = offers(pod("stuck", { running: false, state: "Pending", ready: "0/1", owner: "", containers: [], logged: [] }), true);
  assert.deepEqual([stuck.shell, stuck.logs, stuck.details, stuck.restart, stuck.pin], [false, false, true, false, true]);
  // a crash loop between two runs: the last run's logs, no shell; Terminating: logs, no shell
  assert.deepEqual([offers(pod("c", { running: false, state: "CrashLoopBackOff", containers: [] }), true).shell, offers(pod("c", { running: false, state: "CrashLoopBackOff", containers: [] }), true).logs], [false, true]);
  assert.equal(offers(pod("t", { running: false, state: "Terminating", containers: [] }), true).shell, false);
  // only the three owners kubectl rolls
  for (const [owner, can] of [["deployment/web", true], ["statefulset/db", true], ["daemonset/agent", true], ["job/migrate", false], ["replicaset/web-x", false], ["cronjob/x", false], ["", false]] as const) {
    assert.equal(restartable(owner), can, owner);
    assert.equal(offers(pod("p", { owner }), true).restart, can, owner);
  }
  // a name the program wouldn't take offers nothing
  assert.deepEqual(Object.values(offers(pod("web; rm"), false)), [false, false, false, false, false, false, false]);
});

test("the same pod name in two namespaces is two rows, each with its own namespace to the backend", () => {
  const [a, b] = [pod("solo", { namespace: "shop", id: "u1", owner: "", group: "" }), pod("solo", { namespace: "lab", id: "u2", owner: "", group: "" })];
  assert.notEqual(rowKey(a), rowKey(b));
  assert.deepEqual(names(rows([a, b], "")), ["solo", "solo"]);
  assert.deepEqual(names(rows([a, b], "lab")), ["solo"], "the namespace is in the search");
  assert.equal(targetOf(b).namespace, "lab");
  assert.equal(targetOf(b).id, "u2", "the uid: the row clicked, and no other pod made again under its name");
  assert.equal(targetOf(pod("web-1")).owner, "deployment/web");
  // a container's keys don't change: no namespace in them
  assert.equal(rowKey(item("web")), "container/web");
});

test("pods are grouped by their owner, bare pods first with no heading", () => {
  const all = [pod("web-b"), pod("solo", { owner: "", group: "" }), pod("db-0", { owner: "statefulset/db", group: "StatefulSet db · shop" }), pod("web-a")];
  const r = rows(all, "");
  assert.deepEqual(names(r), ["solo", "web-a", "web-b", "db-0"]);
  assert.deepEqual(r.map((x) => x.head), [null, "Deployment web · shop", null, "StatefulSet db · shop"]);
  assert.deepEqual(names(rows(all, "statefulset")), ["db-0"], "the owner is in the search");
});

test("a pod's state is told by its words and its tone sums them up", () => {
  const tones = (s: string, running = false) => tone(pod("x", { state: s, running }));
  assert.equal(tones("Running", true), "ok");
  assert.equal(tones("Running"), "warn", "running and not ready");
  for (const s of ["Pending", "ContainerCreating", "Init:0/1", "PodInitializing", "Terminating"]) assert.equal(tones(s), "warn", s);
  for (const s of ["CrashLoopBackOff", "ImagePullBackOff", "ErrImagePull", "Error", "OOMKilled", "Evicted", "Init:CrashLoopBackOff", "Init:Error", "CreateContainerConfigError", "Failed"]) assert.equal(tones(s), "error", s);
  for (const s of ["Completed", "Succeeded"]) assert.equal(tones(s), "off", s);
});

test("a pod's tab goes to the cluster of the list it was clicked in, even where the place names another context", () => {
  const ctx = (s: Session) => (s.kind as { context: string }).context;
  const kube = place({ engine: "kubernetes", on: "", context: "saved" });
  assert.equal(ctx(pinned(kube, pod("web-1"), "shell", "picked")), "picked", "this tab's picker chose it");
  assert.equal(ctx(pinned(kube, pod("web-1"), "shell", "saved")), "saved");
  assert.equal(ctx(pinned(place({ context: "saved" }), item("web"), "shell", "other")), "saved", "Docker keeps the place's own");
});

test("a shell or logs tab of a pod is pinned by its uid, in the pod's namespace, with the container asked for", () => {
  const kube = place({ engine: "kubernetes", on: "", context: "", namespace: "" });
  const s = pinned(kube, pod("web-1", { namespace: "lab" }), "shell", "xtm8", "web");
  assert.deepEqual(s.kind, { type: "containers", engine: "kubernetes", on: "", context: "xtm8", namespace: "lab", program: "", shell: "zsh", pin: { name: "pod/web-1@uid-web-1", container: "web", open: "shell" } });
  assert.equal(s.name, "web-1 · Docker on web1");
  // the namespace of the place is the list's when no pod is named: a place of one namespace keeps it
  assert.equal((pinned(place({ engine: "kubernetes", namespace: "shop" }), pod("web-1", { namespace: "shop" }), "logs", "c").kind as { namespace: string }).namespace, "shop");
  // no container key when there is none to name
  assert.ok(!("container" in (pinned(kube, pod("web-1"), "logs", "c").kind as { pin: object }).pin));
});

test("Pin as a session names the owner when it rolls or is a Job, so it opens a pod that is ready then; else the pod", () => {
  const kube = place({ engine: "kubernetes", on: "", context: "" });
  const pin = (i: Item, container = "") => (pinSession(kube, i, "xtm8", [], copy, container).kind as { pin: { name: string; container?: string }; namespace: string }).pin;
  assert.deepEqual(pin(pod("web-1"), "web"), { name: "deployment/web", container: "web", open: "shell" });
  assert.equal(pin(pod("db-0", { owner: "statefulset/db" })).name, "statefulset/db");
  assert.equal(pin(pod("agent-x", { owner: "daemonset/agent" })).name, "daemonset/agent");
  assert.equal(pin(pod("migrate-x", { owner: "job/migrate" })).name, "job/migrate");
  assert.equal(pin(pod("solo", { owner: "" })).name, "pod/solo", "a bare pod by its name: made again, it is the same pin");
  assert.equal(pin(pod("w", { owner: "replicaset/x" })).name, "pod/w");
  const s = pinSession(kube, pod("web-1", { namespace: "lab" }), "xtm8", [], copy);
  assert.equal(s.name, "web", "named after what it opens");
  assert.equal((s.kind as { namespace: string }).namespace, "lab");
  assert.equal(pinSession(kube, pod("solo", { owner: "" }), "xtm8", [], copy).name, "solo");
  assert.equal(pinSession(kube, pod("web-1"), "xtm8", [saved("web", "prod")], copy).name, "web (copy)");
});
