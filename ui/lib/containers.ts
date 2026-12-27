// A Containers place's list (src/containers.rs): what each row offers, the order and filter of the
// rows, the session a shell or logs tab runs, and when the list is asked for. Pure, so `npm test`
// holds it. Only type imports: the tests run without the app's pages.
import type { Portable, Session } from "./api";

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
};
/** `actionable[i]` is whether `items[i]` may be acted on (its name is one the program takes). */
export type Listed = { items: Item[]; actionable: boolean[]; context: string; said: string };
/** What an action is done to (src/containers.rs `Target`). */
export type Target = { kind: Item["kind"]; name: string; container?: string; namespace?: string };

export type Phase = "running" | "paused" | "restarting" | "stopped";
/** What a container is doing, from the words its engine gave: a paused one is `running: false` too. */
export function phase(i: Item): Phase {
  if (i.running) return "running";
  if (/\bpaused\b/i.test(i.state)) return "paused";
  if (/^restarting\b/i.test(i.state)) return "restarting";
  return "stopped";
}

/** How a state looks: the dot's colour. Never the only thing that says it: the words are beside it. */
export type Tone = "ok" | "warn" | "error" | "off";
export function tone(i: Item): Tone {
  const p = phase(i);
  if (p === "running") return "ok";
  if (p !== "stopped") return "warn";
  const code = /^exited \((\d+)\)/i.exec(i.state)?.[1];
  return (code !== undefined && code !== "0") || /^dead\b/i.test(i.state) ? "error" : "off";
}

export type Offer = { shell: boolean; logs: boolean; start: boolean; stop: boolean; restart: boolean; details: boolean; pin: boolean };

/** What can be done to a row. From what Docker 29 does (tried by hand): a paused container can't
 *  start or take a shell, but logs, stop and restart work; one that is restarting takes no shell
 *  and starts by itself. What can't be known (a container that went away since the list) is left to
 *  the engine's own words. A name the program wouldn't take, or an item that isn't a container (a Swarm service or
 *  task: a pin couldn't open it), offers nothing, pinning included. */
export function offers(i: Item, actionable: boolean): Offer {
  const none = { shell: false, logs: false, start: false, stop: false, restart: false, details: false, pin: false };
  if (!actionable || i.kind !== "container") return none;
  const p = phase(i);
  return { shell: p === "running", logs: true, start: p === "stopped", stop: p !== "stopped", restart: p !== "stopped", details: true, pin: true };
}

/** A row of the list: the item, its place in the backend's list (`Listed.actionable` goes by it), and
 *  the group's name when it is the first row of one. */
export type Row = { item: Item; at: number; head: string | null };

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The rows to show: those holding every word of `query` (in name, image, state or group, in any
 *  case), the group of no name first and then the others as they came, each with the running first
 *  and then by name, so a poll doesn't shuffle them. */
export function rows(items: Item[], query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = items.map((item, at) => ({ item, at })).filter(({ item: i }) => {
    const hay = `${i.name} ${i.image} ${i.state} ${i.group}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const groups = [...new Set(all.map((r) => r.item.group))].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : 0));
  return groups.flatMap((g) =>
    all
      .filter((r) => r.item.group === g)
      .sort((a, b) => Number(b.item.running) - Number(a.item.running) || order.compare(a.item.name, b.item.name))
      .map((r, n) => ({ ...r, head: g && n === 0 ? g : null })),
  );
}

/** The unsaved session a shell or logs tab runs: the place's own, as a pin of `item`, named
 *  `<item> · <place>`. It carries `context`, the one the list it was clicked in came with, so it goes where
 *  that list came from, unless the place names a context itself. */
export function pinned(place: Session, item: Item, open: "shell" | "logs", context: string): Session {
  const { id: _id, folder: _folder, notes: _notes, modified: _modified, ...rest } = structuredClone(place);
  if (rest.kind.type !== "containers") throw new Error("not a Containers session");
  return { ...rest, id: "", folder: "", notes: "", name: `${item.name} · ${place.name}`, kind: { ...rest.kind, context: rest.kind.context || context, pin: { name: item.name, open } } };
}

/** "Pin as a session": the session a click on Shell would open, saved. It lands beside the place's own
 *  (its folder, "" for a place that was opened without being saved), named after the container, or as
 *  Duplicate names a copy when that name is taken there (`copy(name, n)`: n is 1, then 2, 3…). It has no id:
 *  the page gives it one. A pin stands on its own fields, so it opens whatever happens to the place's session. */
export function pinSession(place: Session, item: Item, context: string, taken: Session[], copy: (name: string, n: number) => string): Session {
  const s = pinned(place, item, "shell", context);
  return { ...s, name: freeName(item.name, place.folder, taken, copy), folder: place.folder };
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
export const listTakes = (key: string, onButton: boolean) => !(onButton && (key === "Enter" || key === " "));
