<script lang="ts">
  // The jobs of one or two lists (FileList.svelte) as the panel shows them: what runs, how many
  // wait, then what's done, the last first. A job is stopped in the list it runs for.
  import { _ } from "./i18n.svelte";
  import { invoke } from "@tauri-apps/api/core";
  import { human } from "./api";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import type { Transfer } from "./FileList.svelte";

  /** `of`: the number of the list a job belongs to, which it is stopped and cleared in. */
  let { lists, onerror }: { lists: { of: number; transfers: Transfer[] }[]; /** A command failed: say so on the list it was for. */ onerror: (of: number, e: unknown) => void } = $props();

  type Job = Transfer & { of: number };
  const all = $derived(lists.flatMap((l) => l.transfers.map((t): Job => ({ ...t, of: l.of }))));
  const running = $derived(all.filter((t) => t.ok === null && t.started));
  const waiting = $derived(all.filter((t) => !t.started && t.ok === null));
  // (A list's jobs come last first; the backend gives no time to order two lists' finished jobs by, so the second list's follow the first's.)
  const finished = $derived(lists.flatMap((l) => l.transfers.filter((t) => t.ok !== null).reverse().map((t): Job => ({ ...t, of: l.of }))));
  /** The job a Stop was asked for, while the panel asks first (`Transfer.over`). */
  let stopping = $state<Job | null>(null);
  const ICONS = { download: "download", upload: "upload", copy: "copy", move: "transfer-alt", delete: "trash" };
  const cmd = (id: number, c: object) => void invoke("files", { id, cmd: c }).catch((e) => onerror(id, e));
</script>

<div class="row"><strong class="grow">{_("Transfers")}</strong><button onclick={() => lists.forEach((l) => cmd(l.of, { op: "clear" }))}>{_("Clear finished")}</button></div>
<div class="transfers">
  {#each running as t (`${t.of}-${t.id}`)}
    <div class="row">
      <Icon name="loader-alt" spin />
      <Icon name={ICONS[t.what]} />
      <div class="grow">
        <div>
          {t.label}: {t.what === "delete"
            ? _("{done} of {total}", { done: t.done, total: t.total })
            : _("{done} of {total}", { done: human(t.done), total: human(t.total) })}
        </div>
        <progress max={t.total || 1} value={t.done}></progress>
      </div>
      <button class="flat icon-only" title={_("Stop")} aria-label={_("Stop {name}", { name: t.label })} onclick={() => (t.over ? (stopping = t) : cmd(t.of, { op: "stop", id: t.id }))}><Icon name="stop" /></button>
    </div>
  {/each}
  {#if waiting.length}
    <div class="row">
      <span class="weak grow">{_("{n} more waiting", { n: waiting.length })}</span>
      <button class="flat" onclick={() => waiting.forEach((t) => cmd(t.of, { op: "stop", id: t.id }))}>{_("Stop them")}</button>
    </div>
  {/if}
  {#each finished as t (`${t.of}-${t.id}`)}
    <div class="row">
      {#if t.ok}
        <Icon name="check-circle" color="var(--ok)" /><span class="grow">{t.label} {t.message}</span>
      {:else if t.message === "stopped"}
        <Icon name="stop" /><Icon name={ICONS[t.what]} /><span class="grow weak">{_("{name}: stopped", { name: t.label })}</span>
      {:else}
        <Icon name="x-circle" color="var(--error)" /><Icon name={ICONS[t.what]} /><span class="grow error">{t.label}: {t.message}</span>
      {/if}
    </div>
  {/each}
</div>

{#if stopping}
  {@const t = stopping}
  <Modal title={_("Stop replacing {name}?", { name: t.label })} onclose={() => (stopping = null)}>
    <p>{_("It is being written straight over a file that was already there. If you stop now, that file stays half written and its old contents are gone.")}</p>
    <div class="row">
      <button class="primary danger" onclick={() => (cmd(t.of, { op: "stop", id: t.id }), (stopping = null))}>{_("Stop anyway")}</button>
      <!-- it can't be undone: Enter lets it finish -->
      <button {@attach (el) => el.focus()} onclick={() => (stopping = null)}>{_("Let it finish")}</button>
    </div>
  </Modal>
{/if}

<style>
  .transfers {
    flex: none;
    max-height: calc(var(--row) * 8);
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    overflow-wrap: anywhere;
  }
  .transfers progress {
    width: 100%;
  }
  p {
    margin: 0;
  }
</style>
