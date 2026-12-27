// A Containers place's list (src/containers.rs): what each row offers, the order and filter of the
// rows, the session a shell or logs tab runs, and when the list is asked for. Pure, so `npm test`
// holds it. Only type imports: the tests run without the app's pages.
import type { Engine, Kind, Portable, Session } from "./api";

/** What the backend lists (src/containers.rs `Item`); every text is what a program printed, with what
 *  doesn't show written out. */
export type Item = {
  kind: "container" | "service" | "task" | "pod";
  /** The engine's own id: an action goes by it, so it can only reach this container. */
  id: string;
  name: string;
  group: string;
  image: string;
  state: string;
  running: boolean;
  ports: string;
  node: string;
  here: boolean;
  containers: string[];
  namespace: string;
  restarts: number;
  /** A pod's ready containers of all of them (`1/2`). */
  ready: string;
  /** A pod's owner as `kind/name` (`deployment/web`), "" for a bare pod. */
  owner: string;
  /** The containers of a pod whose logs can be read; `containers` are those a shell can open. */
  logged: string[];
  /** Which of `logged` are init containers. */
  init: string[];
};
/** `actionable[i]` is whether `items[i]` may be acted on (its name is one the program takes). */
/** `namespace` is the one a Kubernetes list was read in ("" every one). */
/** `server` is where the tab's programs run ("user@host:port"), "" for this computer: as it was when the tab opened. */
export type Listed = { items: Item[]; actionable: boolean[]; context: string; namespace: string; said: string; server: string };
/** What the context picker offers: the kubeconfig's contexts and the one in use. */
export type Choices = { contexts: string[]; current: string; /** Names of contexts that xtermium won't pass to kubectl: not offered. */ skipped: string[] };
/** What an action is done to (src/containers.rs `Target`). */
export type Target = { kind: Item["kind"]; name: string; id?: string; container?: string; namespace?: string; elsewhere?: string; owner?: string };

/** What a row is called among the others: a container and a service may share a name, and a pod's name is its namespace's. */
export const rowKey = (i: Item) => (i.namespace ? `${i.kind}/${i.namespace}/${i.name}` : `${i.kind}/${i.name}`);

/** The target of an action: the row as the list gave it. A Swarm task that runs on another node says which. */
export const targetOf = (i: Item): Target => ({ kind: i.kind, id: i.id, name: i.name, container: "", namespace: i.namespace, elsewhere: i.kind === "task" && !i.here ? i.node : "", owner: i.owner });

export type Phase = "running" | "paused" | "restarting" | "stopped";
/** What a container is doing, from the words its engine gave: a paused one is `running: false` too. */
export function phase(i: Item): Phase {
  if (i.running) return "running";
  if (/\bpaused\b/i.test(i.state)) return "paused";
  if (/^restarting\b/i.test(i.state)) return "restarting";
  return "stopped";
}

/** How a state looks: the dot's colour. Never the only thing that says it: the words are beside it. A service is
 *  well when every replica runs ("3 of 3 replicas"), a task by what Swarm says of it. */
export type Tone = "ok" | "warn" | "error" | "off";
export function tone(i: Item): Tone {
  if (i.kind === "service") {
    const m = /(\d+)(?: of |\/)(\d+)/.exec(i.state);
    // a job runs to its end: no count of it says whether it is well
    if (!m || /^(replicated|global)-job/.test(i.state)) return "off";
    const [up, want] = [Number(m[1]), Number(m[2])];
    return up === want ? (want > 0 ? "ok" : "off") : up > 0 ? "warn" : "error";
  }
  if (i.kind === "task") {
    if (i.running) return "ok";
    if (/^(failed|rejected|orphaned)\b/i.test(i.state)) return "error";
    return /^(shutdown|complete|remove)\b/i.test(i.state) ? "off" : "warn";
  }
  if (i.kind === "pod") {
    if (i.running) return "ok";
    if (/^(Completed|Succeeded)$/.test(i.state)) return "off";
    // what is only on its way (not ready yet, being made or deleted) is not what is wrong
    if (/^(Running|Pending|ContainerCreating|PodInitializing|Terminating|Init:\d+\/\d+)$/.test(i.state)) return "warn";
    return /BackOff|Err|Error|OOMKilled|Evicted|Failed|Unknown|CreateContainer|Init:/i.test(i.state) ? "error" : "warn";
  }
  const p = phase(i);
  if (p === "running") return "ok";
  if (p !== "stopped") return "warn";
  const code = /^exited \((\d+)\)/i.exec(i.state)?.[1];
  return (code !== undefined && code !== "0") || /^dead\b/i.test(i.state) ? "error" : "off";
}

/** Whether `kubectl rollout restart` takes the owner (`kind/name`): a Deployment, a StatefulSet or a DaemonSet. */
export const restartable = (owner: string) => /^(deployment|statefulset|daemonset)\//.test(owner);

export type Offer = { shell: boolean; logs: boolean; start: boolean; stop: boolean; restart: boolean; details: boolean; pin: boolean };

/** What can be done to a row. From what Docker 29 does (tried by hand): a paused container can't
 *  start or take a shell, but logs, stop and restart work; one that is restarting takes no shell
 *  and starts by itself. What can't be known (a container that went away since the list) is left to
 *  the engine's own words. A name the program wouldn't take offers nothing, pinning included. A Swarm
 *  service has its logs and its details (Swarm runs the rest); a task has a shell and logs where it
 *  runs, through its container on this node, and nothing on another node. Neither is pinned (a pin
 *  names a container, or a Kubernetes item). */
export function offers(i: Item, actionable: boolean): Offer {
  const none = { shell: false, logs: false, start: false, stop: false, restart: false, details: false, pin: false };
  if (!actionable) return none;
  if (i.kind === "service") return { ...none, logs: true, details: true };
  if (i.kind === "task") return { ...none, shell: i.here && i.running && !!i.id, logs: i.here && !!i.id };
  // A pod: a shell where a container runs, logs where one ran, and a restart for what its owner can do (there is no start or stop).
  if (i.kind === "pod") return { ...none, shell: i.containers.length > 0, logs: i.logged.length > 0, restart: restartable(i.owner), details: true, pin: true };
  if (i.kind !== "container") return none;
  const p = phase(i);
  return { shell: p === "running", logs: true, start: p === "stopped", stop: p !== "stopped", restart: p !== "stopped", details: true, pin: true };
}

/** A row of the list: the item, its place in the backend's list (`Listed.actionable` goes by it), the group's
 *  name when it is the first row of one, `swarm` when it opens the Swarm's services, and `nested` for a
 *  task, drawn under its service. */
export type Row = { item: Item; at: number; head: string | null; swarm?: boolean; nested?: boolean };

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows to show: those holding every word of `query` (in name, image, state, group, node, namespace or owner, in any
 *  case), the group of no name first and then the others as they came, each with the running first
 *  and then by name, so a poll doesn't shuffle them. A Swarm's services come after the containers, each
 *  with its tasks under it (a task's group is its service): a service stays while one of its tasks matches. */
export function rows(items: Item[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const holds = (i: Item) => {
    const hay = `${i.name} ${i.image} ${i.state} ${i.group} ${i.node} ${i.namespace} ${i.owner}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const all = items.map((item, at) => ({ item, at })).filter(({ item: i }) => i.kind !== "service" && i.kind !== "task" && holds(i));
  const groups = [...new Set(all.map((r) => r.item.group))].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : 0));
  const plain: Row[] = groups.flatMap((g) =>
    all
      .filter((r) => r.item.group === g)
      .sort((a, b) => Number(b.item.running) - Number(a.item.running) || order.compare(a.item.name, b.item.name))
      .map((r, n) => ({ ...r, head: g && n === 0 ? g : null })),
  );
  const tasks = items.map((item, at) => ({ item, at })).filter(({ item: i }) => i.kind === "task" && holds(i));
  const services = items
    .map((item, at) => ({ item, at }))
    .filter(({ item: i }) => i.kind === "service" && (holds(i) || tasks.some((t) => t.item.group === i.name)))
    .sort((a, b) => Number(b.item.running) - Number(a.item.running) || order.compare(a.item.name, b.item.name));
  const swarm: Row[] = services.flatMap((s) => [
    { ...s, head: null },
    ...tasks.filter((t) => t.item.group === s.item.name).sort((a, b) => order.compare(a.item.name, b.item.name)).map((t) => ({ ...t, head: null, nested: true })),
  ]);
  if (swarm.length) swarm[0].swarm = true;
  return [...plain, ...swarm];
}

/** The unsaved session a shell or logs tab runs: the place's own, as a pin of `item`, named
 *  `<item> · <place>` (a Swarm service is pinned as `service/<name>`: no container's name has a slash). It carries `context`, the one the list it was clicked in came with, so it goes where
 *  that list came from, unless the place names a context itself. */
export function pinned(place: Session, item: Item, open: "shell" | "logs", context: string, container = ""): Session {
  const { id: _id, folder: _folder, notes: _notes, modified: _modified, ...rest } = structuredClone(place);
  if (rest.kind.type !== "containers") throw new Error("not a Containers session");
  // A pod is held by its uid, so one made again under the name is another (the tab says so); the pod's own namespace is the
  // tab's, whatever the place lists.
  const kube = item.kind === "pod";
  const name = item.kind === "service" ? `service/${item.name}` : kube ? `pod/${item.name}@${item.id}` : item.name;
  const pin = { name, ...(container ? { container } : {}), open };
  return { ...rest, id: "", folder: "", notes: "", name: `${item.name} · ${place.name}`, // (A pod goes where the list it was clicked in was read, which a picker may have moved off the place's own context.)
    kind: { ...rest.kind, context: kube ? context || rest.kind.context : rest.kind.context || context, ...(kube ? { namespace: item.namespace } : {}), pin } };
}

/** "Pin as a session": the session a click on Shell would open, saved. It lands beside the place's own
 *  (its folder, "" for a place that was opened without being saved), named after the container, or as
 *  Duplicate names a copy when that name is taken there (`copy(name, n)`: n is 1, then 2, 3…). It has no id:
 *  the page gives it one. A pin stands on its own fields, so it opens whatever happens to the place's session. */
export function pinSession(place: Session, item: Item, context: string, taken: Session[], copy: (name: string, n: number) => string, container = ""): Session {
  const s = pinned(place, item, "shell", context, container);
  // A pod that an owner rolls, or a Job, is pinned as that owner (the first pod of it that is ready is opened, now and at every
  // Reconnect); any other pod by its name.
  const owned = item.kind === "pod" && /^(deployment|statefulset|daemonset|job)\//.test(item.owner);
  if (item.kind === "pod" && s.kind.type === "containers" && s.kind.pin) s.kind.pin.name = owned ? item.owner : `pod/${item.name}`;
  const name = owned ? item.owner.split("/").slice(1).join("/") : item.name;
  return { ...s, name: freeName(name, place.folder, taken, copy), folder: place.folder };
}

/** `name` if no session of `folder` has it, else the first copy's name that is free: as Duplicate names them. */
export function freeName(name: string, folder: string, taken: Session[], copy: (name: string, n: number) => string): string {
  const used = new Set(taken.filter((t) => t.folder === folder).map((t) => t.name));
  let free = name;
  for (let n = 1; used.has(free); n++) free = copy(name, n);
  return free;
}

const program = (p: Portable | undefined) => (typeof p === "string" || p === undefined ? `=${p ?? ""}` : `${p.windows}\0${p.macos}\0${p.linux}`);

/** The place a pin belongs to, to open from the end of its tab: the saved place with the pin's engine, server, program
 *  and context (a pin saved beside it isn't one), else the one with those and no context (most places name none, and the
 *  pin carries the context its list was read in), else an unsaved one made from the pin's own fields, called `name`. */
export function placeFor(pin: Session, saved: Session[], name: string): Session {
  const k = pin.kind;
  if (k.type !== "containers") throw new Error("not a Containers session");
  const alike = saved.filter((s) => s.kind.type === "containers" && !s.kind.pin && s.kind.engine === k.engine && (s.kind.on ?? "") === (k.on ?? "") && program(s.kind.program) === program(k.program));
  const context = (s: Session) => (s.kind.type === "containers" ? (s.kind.context ?? "") : "");
  const found = alike.find((s) => context(s) === (k.context ?? "")) ?? alike.find((s) => context(s) === "");
  if (found) return found;
  const { modified: _modified, ...rest } = structuredClone(pin);
  return { ...rest, id: "", folder: "", notes: "", name, kind: { ...k, pin: null } };
}

/** Whether a container's name is one the backend takes (src/containers.rs `named`). */
export const nameOk = (name: string) => name.length <= 253 && /^[A-Za-z0-9][A-Za-z0-9_.:/@-]*$/.test(name);

/** Whether to ask for the list now: the tab is shown, the window is, nothing is locked, the tab is up
 *  and the last ask isn't still running. */
export const polls = (s: { visible: boolean; awake: boolean; locked: boolean; ready: boolean; running: boolean }) => s.visible && s.awake && !s.locked && s.ready && !s.running;

/** Whether the list takes a key for the row the keyboard is on: a button inside a row presses itself on Enter
 *  and Space, and that is that row's own button, not the list's cursor's. */
export const listTakes = (key: string, onButton: boolean, repeat = false) => !((onButton && (key === "Enter" || key === " ")) || (repeat && key === "Enter"));

/** Whether `name` of a pod's containers is an init one. */
export const isInit = (i: Item, name: string) => i.init.includes(name);

/** Whether a list says what the one before it did: then it isn't drawn again. */
export const sameList = (was: Listed | null, now: Listed) => !!was && JSON.stringify(was) === JSON.stringify(now);

/** The row the keyboard stays on when the rows change (a poll, a filter): the same one; when it is gone, the one now at its place
 *  (the last when it was the last); none when there are no rows. */
export function cursorStays(names: string[], was: string[], cursor: string | null): string | null {
  if (cursor === null || !names.length) return null;
  if (names.includes(cursor)) return cursor;
  return names[Math.min(Math.max(was.indexOf(cursor), 0), names.length - 1)];
}

type Place = Extract<Kind, { type: "containers" }>;
/** What was typed for each engine before another was picked: its context and its program. */
export type Typed = Partial<Record<Engine, { context?: string; program?: Portable }>>;

/** Picks `to` as the engine of a place: what was typed for the engine it leaves is kept aside, and what was typed for `to` (nothing, the
 *  first time) comes back, so a context or a program for one engine never goes along to another. */
export function switchEngine(k: Place, to: Engine, kept: Typed) {
  if (k.engine === to) return;
  kept[k.engine] = { context: k.context, program: k.program };
  [k.engine, k.context, k.program] = [to, kept[to]?.context ?? "", kept[to]?.program ?? ""];
}

/** The place as it is saved: only Kubernetes has a namespace and, for a pin, a container in the pod. */
export function settled(k: Place): Place {
  if (k.engine === "kubernetes") return k;
  const pin = k.pin && { ...k.pin };
  if (pin) delete pin.container;
  return { ...k, namespace: "", ...(pin ? { pin } : {}) };
}

/** What Enter picks in the namespace question: the name that is in the list as typed, else the one name that holds what was typed,
 *  else what was typed, as typed (it may be one the list doesn't show). */
export function spaceEnter(list: string[], typed: string): string {
  const t = typed.trim();
  const exact = list.find((n) => n.toLowerCase() === t.toLowerCase());
  if (exact !== undefined) return exact;
  const hits = list.filter((n) => n.includes(t.toLowerCase()));
  return hits.length === 1 ? hits[0] : t;
}
