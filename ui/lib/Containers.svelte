<script lang="ts">
  // A Containers place's tab: what runs there, as a list. A row opens a shell or the logs as a
  // terminal tab of its own (`onopen`), starts, stops or restarts the container, or shows its
  // details in a read-only editor tab (`ondetails`). The backend reads the list with the engine's own
  // program (src/containers.rs); this asks for it when the tab opens, on Refresh, and every 5
  // seconds while the tab is on screen. Everything a program printed is drawn as text. A Swarm manager's
  // services come under the containers, each with its tasks.
  import { _ } from "./i18n.svelte";
  import { Channel, invoke } from "@tauri-apps/api/core";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { copyName, ENGINES, sshSessions, type Session } from "./api";
  import { listTakes, offers, pinned, pinSession, polls, rowKey, rows, targetOf, tone, type Item, type Listed } from "./containers";
  import Icon from "./Icon.svelte";
  import { menu as menuAt } from "./menu";
  import Modal from "./Modal.svelte";
  import { step } from "./pick";
  import SessionIcon from "./SessionIcon.svelte";
  import { app, lock, lookOf } from "./state.svelte";

  let {
    session,
    attach = 0,
    active = false,
    visible = true,
    onid,
    onfocus,
    onopen,
    ondetails,
    onpin,
    onsettings,
  }: {
    session: Session;
    /** The backend tab of a place that moves here from another window. */
    attach?: number;
    active?: boolean;
    /** The tab is on screen: in a pane, not behind another tab or closed. The list is asked for only then. */
    visible?: boolean;
    /** The backend tab is up: its number. */
    onid: (id: number) => void;
    onfocus: () => void;
    /** Open this session in a tab of its own (a shell or the logs of a container). */
    onopen: (session: Session) => void;
    /** Show a text in a read-only tab. */
    ondetails: (title: string, text: string) => void;
    /** Save this session beside the place's own (a container pinned as a session). */
    onpin: (session: Session) => void;
    /** Edit this session (to pick its server again). */
    onsettings?: () => void;
  } = $props();

  const kind = $derived(session.kind.type === "containers" ? session.kind : null);
  const engine = $derived(ENGINES.find(([e]) => e === kind?.engine)?.[1] ?? "");
  /** The session names a server that isn't among the sessions any more. */
  const missing = $derived(!!kind?.on && !sshSessions(app.store.session).some((o) => o.id === kind.on));

  let id = $state(0);
  let startError = $state("");
  /** The last list that was read, and when: kept under an error. */
  let listed = $state.raw<Listed | null>(null);
  let since = $state(0);
  let failure = $state("");
  let reading = $state(false);
  let query = $state("");
  /** The row the keyboard is on, by `rowKey`: rows move between lists, the key stays. */
  let cursor = $state<string | null>(null);
  /** What runs now, by row (`rowKey`): "Stopping…". */
  let working = $state<Record<string, string>>({});
  /** What an engine answered to an action that failed, until dismissed. */
  let notes = $state<{ key: string; name: string; text: string }[]>([]);
  /** A menu or a question belongs to the container it was opened for and the list it was opened in. */
  type Of = { item: Item; ok: boolean; context: string };
  let menu = $state<(Of & { x: number; y: number }) | null>(null);
  let asking = $state<(Of & { action: "stop" | "restart" }) | null>(null);
  let list = $state<HTMLElement>();
  let search = $state<HTMLInputElement>();
  let width = $state(0);
  const narrow = $derived(width > 0 && width < 610);

  let gone = false;
  /** The tab moves to another window: leaving this one doesn't end it. */
  let released = false;
  export function release(on = true) {
    released = on;
  }
  async function start() {
    startError = "";
    try {
      // One moving here from another window is attached to, if it still runs.
      let found = attach && (await invoke<boolean>("tab_attach", { id: attach, out: new Channel() })) ? attach : 0;
      found ||= await invoke<number>("containers_tab", { session: $state.snapshot(session) });
      // Closed while starting: end it now (onDestroy found no id yet).
      if (gone) return void (!released && invoke("containers_tab_close", { id: found }));
      id = found;
      onid(found);
    } catch (e) {
      startError = String(e);
    }
  }
  onMount(start);
  /** The interface's direction, followed when the language changes while the tab is open. */
  let rtl = $state(document.documentElement.dir === "rtl");
  onMount(() => {
    const watch = new MutationObserver(() => (rtl = document.documentElement.dir === "rtl"));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    return () => watch.disconnect();
  });
  onDestroy(() => {
    gone = true;
    if (id && !released) invoke("containers_tab_close", { id });
  });

  // ---- reading the list ----
  let seq = 0;
  let inflight = false;
  /** Asks for the list. A poll leaves it be while the last ask runs; any other ask goes on, and only the
   *  newest answer is taken (one that began before an action ended would be out of date). */
  async function refresh(poll = false) {
    if (!id || gone || (poll && inflight)) return;
    const mine = ++seq;
    inflight = true;
    if (!poll) reading = true;
    try {
      // A person's refresh asks the backend to look again whether this node is a Swarm manager; the poll leaves that be.
      const l = await invoke<Listed>("containers_list", { id, fresh: !poll });
      if (mine !== seq || gone) return;
      [listed, since, failure] = [l, Date.now(), ""];
    } catch (e) {
      if (mine !== seq || gone) return;
      failure = String(e);
      // The place was ended elsewhere (its window closed): this opens it anew.
      if (failure === "this tab is closed") [id, failure] = [0, ""], void start();
    } finally {
      if (mine === seq) [inflight, reading] = [false, false];
    }
  }

  const locked = $derived(lock.locked || app.locked !== null);
  /** The window is in front of someone: not minimised or hidden (the page isn't told when it is). */
  async function seen() {
    if (document.hidden) return false;
    try {
      const w = getCurrentWindow();
      return !(await w.isMinimized()) && (await w.isVisible());
    } catch {
      return true;
    }
  }
  // At once when the tab comes on screen, then every 5 seconds while it is.
  $effect(() => {
    if (!id || !visible || locked) return;
    untrack(() => refresh());
    const timer = setInterval(async () => {
      const awake = await seen();
      if (polls({ visible, awake, locked, ready: !!id, running: inflight })) refresh(true);
    }, 5000);
    return () => clearInterval(timer);
  });

  // ---- what is shown ----
  const shown = $derived(rows(listed?.items ?? [], query));
  const names = $derived(shown.map((r) => rowKey(r.item)));
  const at = (key: string) => shown.find((r) => rowKey(r.item) === key);

  // The scroll place outlives the tab being hidden (a hidden tab loses it).
  let scrolled = 0;
  $effect(() => {
    if (visible) tick().then(() => list && (list.scrollTop = scrolled));
  });

  const place = $derived(session.name);
  const ofRow = (r: { item: Item; at: number }): Of => ({ item: r.item, ok: !!listed?.actionable[r.at], context: listed?.context ?? "" });

  function openIn(o: Of, how: "shell" | "logs") {
    onopen(pinned($state.snapshot(session), o.item, how, o.context));
  }
  /** "Pin as a session": what a click on Shell opens, saved beside this place's session under the container's name. */
  function pin(o: Of) {
    onpin(pinSession($state.snapshot(session), o.item, o.context, $state.snapshot(app.store.session), copyName));
  }
  /** Where a menu for a button opens: at the pointer, and for a key press, which has none, at the button. */
  function openMenu(e: MouseEvent, o: Of) {
    e.stopPropagation();
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = e.detail > 0 ? { ...o, x: e.clientX, y: e.clientY } : { ...o, x: Math.round(b.left), y: Math.round(b.bottom) };
  }
  const note = (name: string, key: string, text: string) => (notes = [...notes.filter((n) => n.key !== key), { key, name, text }]);

  async function run(o: Of, action: "start" | "stop" | "restart") {
    const [name, key] = [o.item.name, rowKey(o.item)];
    working[key] = { start: _("Starting…"), stop: _("Stopping…"), restart: _("Restarting…") }[action];
    notes = notes.filter((n) => !n.key.startsWith(`${key}/`));
    try {
      await invoke("containers_do", { id, target: targetOf(o.item), action, context: o.context });
    } catch (e) {
      note(name, `${key}/${action}`, String(e));
    } finally {
      delete working[key];
      // What it did shows at once.
      refresh();
    }
  }
  async function details(o: Of) {
    const [name, key] = [o.item.name, rowKey(o.item)];
    working[key] = _("Reading…");
    try {
      ondetails(_("{name}: details", { name }), await invoke<string>("containers_do", { id, target: targetOf(o.item), action: "details", context: o.context }));
    } catch (e) {
      note(name, `${key}/details`, String(e));
    } finally {
      delete working[key];
    }
  }
  /** Stop and restart ask first, naming the container and the place. */
  const ask = (o: Of, action: "stop" | "restart") => ((menu = null), (asking = { ...o, action }));
  function answered(yes: boolean) {
    const a = asking;
    asking = null;
    if (yes && a) void run(a, a.action);
    tick().then(() => list?.focus());
  }

  // ---- the keyboard ----
  function reveal(key: string) {
    list?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });
  }
  /** A menu for the row the keyboard is on (the menu key, Shift+F10), at its right end. */
  function menuOfCursor() {
    const r = cursor !== null ? at(cursor) : undefined;
    const el = list?.querySelector<HTMLElement>(`[data-key="${CSS.escape(cursor ?? "")}"]`);
    if (!r || !el || !hasMenu(r)) return;
    const b = el.getBoundingClientRect();
    menu = { ...ofRow(r), x: Math.round(rtl ? b.left : b.right - 34), y: Math.round(b.bottom) };
  }
  /** Whether a row has anything to put in a menu (a task on another node has not). */
  const hasMenu = (r: { item: Item; at: number }) => Object.values(offers(r.item, !!listed?.actionable[r.at])).some(Boolean);
  /** The cursor follows the keyboard: the row whose button has the focus is the row keys act on. */
  function focused(e: FocusEvent) {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset.key;
    if (key !== undefined) cursor = key;
  }
  function keydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || !listTakes(e.key, !!(e.target as HTMLElement).closest("button"))) return;
    const to = step(names, cursor, e.key, Math.max(1, Math.floor((list?.clientHeight ?? 0) / 34) - 1));
    if (to !== null) {
      cursor = to;
      reveal(to);
      // The keyboard goes to the list with the cursor, so what is focused and what is picked stay one row.
      if (e.target !== list) list?.focus();
    } else if (e.key === "Enter" && cursor !== null) {
      const r = at(cursor);
      if (r) enter(r);
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) menuOfCursor();
    else return;
    e.preventDefault();
  }
  /** Enter, or a double click: a shell, or the logs of what has none. */
  function enter(r: { item: Item; at: number }) {
    const [o, can] = [ofRow(r), offers(r.item, !!listed?.actionable[r.at])];
    if (can.shell) openIn(o, "shell");
    else if (can.logs) openIn(o, "logs");
  }
  function searchKey(e: KeyboardEvent) {
    if (e.key !== "Enter" && e.key !== "ArrowDown") return;
    e.preventDefault();
    cursor = names[0] ?? null;
    list?.focus();
  }

  const tip = (can: boolean, ok: boolean, yes: string, no: string) => (can ? yes : ok ? no : _("{engine} wouldn't take this name.", { engine }));
  const stopped = (i: Item) => _("{name} isn't running, so it has no shell.", { name: i.name });
  /** Why a row has no shell or no logs, where that isn't plain from its state: a service has no shell, a task
   *  runs on the node it is on (it is told where) and has a container only there. */
  function without(i: Item, what: "shell" | "logs"): string {
    if (i.kind === "service") return what === "shell" ? _("A service has no shell. Open one in one of its tasks.") : "";
    if (i.kind === "task") {
      if (!i.here) {
        if (!i.node) return _("Swarm hasn't put it on a node yet.");
        return what === "shell" ? _("It runs on {node}. Open a place on that node for a shell.", { node: i.node }) : _("It runs on {node}. Open a place on that node for its logs.", { node: i.node });
      }
      if (!i.id) return _("Its container isn't on this node yet.");
    }
    return what === "shell" ? stopped(i) : "";
  }
  /** The sentence for a task that runs on another node, shown under the row the keyboard is on. */
  const elsewhere = (i: Item) => (i.kind === "task" && !i.here && i.node ? without(i, "shell") : "");
  /** What names the place the list was read in: a Docker context, or a Podman connection. */
  const where = $derived(listed?.context ? (kind?.engine === "podman" ? _("connection: {context}", { context: listed.context }) : _("context: {context}", { context: listed.context })) : "");
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- (The pane runs left to right in any language; this list follows the interface's direction.) -->
<div class="tab" class:narrow dir={rtl ? "rtl" : "ltr"} bind:clientWidth={width} onpointerdowncapture={onfocus}>
  {#if startError}
    <div class="error" role="alert">{startError}</div>
    <div class="row">
      {#if missing && onsettings}
        <button onclick={onsettings}><Icon name="cog" />{_("Pick the server again")}</button>
      {:else}
        <button onclick={start}><Icon name="refresh" />{_("Try again")}</button>
      {/if}
    </div>
  {:else if !id}
    <div class="row"><Icon name="loader-alt" spin /> {_("opening…")}</div>
  {:else}
    <div class="row head">
      <SessionIcon icon={lookOf(session).icon} color={lookOf(session).color} size={13} />
      <h3 title={place}>{place}</h3>
      {#if where}<span class="weak ctx" title={kind?.engine === "podman" ? _("The connection this list was read in") : _("The context this list was read in")}>{where}</span>{/if}
      <span class="grow"></span>
      <input bind:this={search} type="search" bind:value={query} class="find" placeholder={_("Search")} aria-label={_("Search the list")} spellcheck="false" onkeydown={searchKey} />
      <button class="icon-only" title={_("Refresh")} aria-label={_("Refresh")} onclick={() => refresh()}><Icon name={reading ? "loader-alt" : "refresh"} spin={reading} /></button>
    </div>

    {#if failure}
      <div class="row error" role="alert">
        <Icon name="x-circle" />
        <span class="grow said">{failure}</span>
        <button onclick={() => refresh()}>{_("Try again")}</button>
      </div>
      {#if listed}<div class="row weak" role="status">{_("Showing the list as it was at {time}.", { time: new Date(since).toLocaleTimeString() })}</div>{/if}
    {/if}
    {#if listed?.said}
      <div class="row note" role="status"><Icon name="info-circle" /><span class="grow said">{listed.said}</span></div>
    {/if}
    {#each notes as n (n.key)}
      <div class="row error" role="alert">
        <Icon name="x-circle" />
        <span class="grow said"><b>{n.name}</b>: {n.text}</span>
        <button class="flat icon-only" title={_("Dismiss")} aria-label={_("Dismiss")} onclick={() => (notes = notes.filter((x) => x !== n))}><Icon name="x" /></button>
      </div>
    {/each}

    {#if !listed}
      {#if !failure}<div class="row"><Icon name="loader-alt" spin /> {_("reading the list…")}</div>{/if}
    {:else}
      <div
        class="list"
        class:stale={!!failure}
        role="listbox"
        tabindex="0"
        aria-label={_("Containers on {place}", { place })}
        aria-activedescendant={cursor !== null ? `ct-${id}-${names.indexOf(cursor)}` : undefined}
        bind:this={list}
        onscroll={(e) => visible && (scrolled = e.currentTarget.scrollTop)}
        onfocus={() => cursor === null && names.length && (cursor = names[0])}
        onkeydown={keydown}
        onfocusin={focused}
      >
        {#each shown as r, i (rowKey(r.item))}
          {@const o = ofRow(r)}
          {@const can = offers(r.item, o.ok)}
          {@const key = rowKey(r.item)}
          {@const busy = working[key]}
          {#if r.head}<div class="group" role="presentation">{r.head}</div>{/if}
          {#if r.swarm}<div class="group" role="presentation">{_("Services (Swarm)")}</div>{/if}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
          <div
            class="entry"
            class:cursor={cursor === key}
            class:nested={r.nested}
            id="ct-{id}-{i}"
            role="option"
            aria-selected={cursor === key}
            data-key={key}
            onclick={() => (cursor = key)}
            ondblclick={(e) => !(e.target as HTMLElement).closest("button") && enter(r)}
            oncontextmenu={(e) => (e.preventDefault(), (cursor = key), hasMenu(r) && (menu = { ...o, x: e.clientX, y: e.clientY }))}
          >
            <span class="dot {tone(r.item)}" aria-hidden="true"></span>
            <span class="name" title={r.item.name}>{r.item.name}</span>
            <span class="meta">
              <span class="image" title={r.item.image}>{r.item.image}</span>
              <span class="state" title={r.item.state}>
                {#if busy}<Icon name="loader-alt" size={13} spin /> {busy}{:else}{r.item.state}{/if}
              </span>
              {#if r.item.kind === "task"}
                <span class="ports weak" title={_("The node it runs on")}>{r.item.node}</span>
              {:else}
                <span class="ports weak" title={r.item.ports}>{r.item.ports}</span>
              {/if}
            </span>
            <span class="acts">
              <button class="flat icon-only" disabled={!can.shell || !!busy} title={tip(can.shell, o.ok, _("Open a shell in {name}", { name: r.item.name }), without(r.item, "shell"))} aria-label={_("Open a shell in {name}", { name: r.item.name })} onclick={() => openIn(o, "shell")}><Icon name="terminal" /></button>
              <button class="flat icon-only" disabled={!can.logs || !!busy} title={tip(can.logs, o.ok, _("Follow the logs of {name}", { name: r.item.name }), without(r.item, "logs"))} aria-label={_("Follow the logs of {name}", { name: r.item.name })} onclick={() => openIn(o, "logs")}><Icon name="menu" /></button>
              <button class="flat icon-only" disabled={!hasMenu(r) || !!busy} aria-haspopup="menu" title={_("More for {name}", { name: r.item.name })} aria-label={_("More for {name}", { name: r.item.name })} onclick={(e) => openMenu(e, o)}><Icon name="dots-vertical-rounded" /></button>
            </span>
            {#if !o.ok}
              <span class="why weak">{_("{engine} wouldn't take this name, so there is nothing to do with it here.", { engine })}</span>
            {:else if cursor === key && elsewhere(r.item)}
              <span class="why weak">{elsewhere(r.item)}</span>
            {/if}
          </div>
        {:else}
          <div class="empty weak">{query.trim() ? _("Nothing matches “{query}”.", { query: query.trim() }) : _("Nothing runs here, and nothing is stopped.")}</div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<svelte:window onclick={() => (menu = null)} />

{#if menu}
  {@const m = menu}
  {@const can = offers(m.item, m.ok)}
  <div class="menu" {@attach menuAt(() => (menu = null), m.x, m.y)}>
    {#if can.shell}<button onclick={() => openIn(m, "shell")}><Icon name="terminal" />{_("Open a shell")}</button>{/if}
    {#if can.logs}<button onclick={() => openIn(m, "logs")}><Icon name="menu" />{_("Follow the logs")}</button>{/if}
    {#if can.start}<button onclick={() => (void run(m, "start"), (menu = null))}><Icon name="play" />{_("Start")}</button>{/if}
    {#if can.details}<button onclick={() => (void details(m), (menu = null))}><Icon name="info-circle" />{_("Details")}</button>{/if}
    {#if can.pin}<button onclick={() => (pin(m), (menu = null))}><Icon name="plus" />{_("Pin as a session")}</button>{/if}
    {#if can.restart}<button class="sep" onclick={() => ask(m, "restart")}><Icon name="refresh" />{_("Restart…")}</button>{/if}
    {#if can.stop}<button class="danger" onclick={() => ask(m, "stop")}><Icon name="stop" />{_("Stop…")}</button>{/if}
  </div>
{/if}

{#if asking}
  {@const a = asking}
  <Modal title={a.action === "stop" ? _("Stop {name}?", { name: a.item.name }) : _("Restart {name}?", { name: a.item.name })} width={377} onclose={() => answered(false)}>
    <p class="said">
      {a.action === "stop" ? _("{name} stops on {place}. Start it again from this list.", { name: a.item.name, place }) : _("{name} restarts on {place}. What is open in it is cut off.", { name: a.item.name, place })}
    </p>
    {#if a.context}<p class="weak said">{kind?.engine === "podman" ? _("connection: {context}", { context: a.context }) : _("context: {context}", { context: a.context })}</p>{/if}
    <div class="row">
      <button class="primary danger" onclick={() => answered(true)}>{a.action === "stop" ? _("Stop") : _("Restart")}</button>
      <button data-enter {@attach (el) => el.focus()} onclick={() => answered(false)}>{_("Cancel")}</button>
    </div>
  </Modal>
{/if}

<style>
  .tab {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    padding: 8px;
    min-height: 0;
    overflow: hidden;
    background: rgba(var(--bg-rgb), var(--chrome-alpha));
  }
  p {
    margin: 0;
  }
  .head {
    flex: none;
    min-width: 0;
  }
  .head h3 {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctx {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* gives way to the name in a narrow pane */
  .find {
    flex: 0 1 233px;
    min-width: 89px;
  }
  .row.note,
  .row.error {
    flex: none;
  }
  .said {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: calc(var(--row) * 5);
    overflow-y: auto;
    user-select: text;
    unicode-bidi: plaintext;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }
  .list:focus {
    outline: none;
  }
  .list.stale {
    opacity: 0.7;
  }
  .group {
    flex: none;
    padding: 8px 8px 3px;
    color: var(--weak);
    font-size: var(--t-s);
    font-weight: 600;
  }
  .entry {
    flex: none;
    display: grid;
    grid-template-columns: 8px minmax(0, 1.3fr) minmax(0, 3fr) auto;
    align-items: center;
    column-gap: 8px;
    min-height: var(--control);
    padding: 3px 8px;
    cursor: default;
    user-select: text;
  }
  .entry:hover {
    background: var(--raised);
  }
  /* a Swarm task, under its service: its name is set in, and the columns stay where the others are */
  .entry.nested .dot {
    position: relative;
    inset-inline-start: 13px;
  }
  /* (a name is drawn left to right in any language, so its side is the physical one) */
  .entry.nested .name {
    padding-left: 13px;
  }
  [dir="rtl"] .entry.nested .name {
    padding-left: 0;
    padding-right: 13px;
  }
  .entry.cursor {
    background: var(--gold-soft);
  }
  .list:focus-visible .entry.cursor {
    outline: 1px solid var(--gold);
    outline-offset: -1px;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--weak);
  }
  .dot.ok {
    background: var(--ok);
  }
  .dot.warn {
    background: var(--warn);
  }
  .dot.error {
    background: var(--error);
  }
  .name,
  .image,
  .state,
  .ports {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* what a program printed reads left to right, and is cut at its end, in any language */
    direction: ltr;
    unicode-bidi: isolate;
    text-align: start;
  }
  [dir="rtl"] :is(.name, .image, .state, .ports) {
    text-align: right;
  }
  .name {
    font-weight: 500;
  }
  /* wide: the three are columns of the row */
  .meta {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 0.7fr);
    column-gap: 8px;
    min-width: 0;
  }
  .acts {
    display: flex;
    gap: 2px;
  }
  .why {
    grid-column: 2 / -1;
    font-size: var(--t-s);
  }
  /* narrow: the name and the buttons on a line, the rest under the name */
  .narrow .entry {
    grid-template-columns: 8px minmax(0, 1fr) auto;
    row-gap: 1px;
  }
  .narrow .meta {
    grid-column: 2 / -1;
    grid-row: 2;
    display: flex;
    flex-wrap: wrap;
    font-size: var(--t-s);
    color: var(--weak);
  }
  .narrow .acts {
    grid-column: 3;
    grid-row: 1;
  }
  .narrow .why {
    grid-row: 3;
  }
  .empty {
    padding: 13px 8px;
  }
  b {
    font-weight: 600;
  }
</style>
