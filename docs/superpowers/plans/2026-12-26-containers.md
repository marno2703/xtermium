# Container Sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session type, Containers: a place (this computer or a saved SSH session's host, with Docker, Podman or Kubernetes) whose tab lists what runs there and opens shells and logs as terminal tabs, with single containers pinned as sessions.

**Architecture:** xtermium runs the engine's own program (`docker`, `podman`, `kubectl`) and reads its JSON. `src/containers.rs` holds the pure part (command lines, parsing, name rules) and a runner that starts the program here or on a server. A shell or logs tab is an ordinary `term::Tab` whose session is a `Kind::Containers` with a `pin`, so a tab opened from the list and a pinned session are the same thing. The place's tab is a Svelte list fed by two commands.

**Tech Stack:** Rust on tokio, Tauri 2, Svelte 5. No new dependency (`serde_json` and `russh` are there).

**Spec:** `docs/superpowers/specs/2026-12-26-containers-design.md` (committed on `feat/files-sessions` until that branch merges). Read it and `CLAUDE.md` before any task.

## Global Constraints

- No new dependencies.
- The engine's own configuration is never changed: no `context use`, no `config use-context`, no login. The context is always given on the command line.
- Nothing is removed, created, built or pulled. The actions are exactly: list, shell, logs, start, stop, restart, details.
- A missing program is said in the tab with the command looked for, and never installed.
- A name from a list reaches the program as one argument. On this computer no shell is involved; on a server every word goes through `ssh.rs` `quoted()`. A name outside `[A-Za-z0-9][A-Za-z0-9_.:/@-]*` is refused before anything runs.
- Stop and restart ask first in the tab, naming the container and the place, with Enter on Cancel. Through a tool they always ask the person, whatever the session's rule.
- A program is started with its input closed and given 20 seconds for a list or an action; one that takes longer is ended and the tab says so.
- The list is asked for when the tab opens, on refresh, and every 5 seconds while the tab is on screen; never while hidden.
- Logs follow from the last 500 lines. A shell tries `bash`, then `sh`, unless the session names one.
- Details leave secrets' values out, with the logs' own filter (`term.rs` `secret_line`).
- Not in this version (don't build): images, creating or removing containers or pods, compose, editing Kubernetes objects, port forwards, copying files, metrics, Helm, a `sudo` that asks for a password.
- UI text through `_()`, each string through the humanizer skill; spacing on the Fibonacci scale; controls as wide as their content; menus end with their destructive item.
- One branch for the plan, each task its own commit(s); pull requests opened at the end and **merged only on the owner's word**. No version bump.
- Each task ends with `npm run check`, `npm test`, `cargo clippy --all-targets` and `cargo test` clean (`CARGO_TARGET_DIR=target/work`), and its wiki text drafted in `../xtermium.wiki`, pushed once merged.
- Every tool and CLI word stays classified (`every_tool_is_classified`, `tools_stay_small`, `secrets_are_not_recorded`).
- Samples in `src/containers/samples/` are the programs' real output, captured from Docker 29 on this computer and from Podman and `kind` in containers; a sample that could only be written from the engine's documentation says so in its first line and is listed in `docs/QA.md`.

## Review Focus

1. **A hostile name in a list** (`web; rm -rf /`, `$(id)`, a name with a line break, one starting with `-`): refused with a message, nothing run (task 2, `hostile_names_are_refused`).
2. **Output that isn't JSON** (the daemon is down, permission denied on the socket, an old program printing a table): the tab shows the program's own words, nothing crashes, the list isn't emptied to "no containers" (task 2, `what_isnt_json_is_said`).
3. **The current context changes outside xtermium between a list and a click:** the action goes to the cluster the list came from, because the list resolved the context's name and every action carries it (task 3 for Docker, task 8 for Kubernetes, `a_click_goes_where_the_list_came_from`).
4. **A program that waits** (a `sudo` asking for a password, a credential helper opening a browser): ended after 20 seconds with "it waited for input", and the next poll doesn't stack a second one (task 3, `a_program_that_waits_is_given_up_on`).
5. **A pinned container that is gone or renamed, or a Deployment with no ready pod:** the tab says which name wasn't found there and offers to open the place; it doesn't loop reconnecting (task 5, `a_pin_that_leads_nowhere_says_so`).

---

### Task 1: The session type

**Files:**
- Modify: `src/config.rs` (`Kind::Containers`, `Store::resolve`, workspace clone and sync), `src/clean.rs`, `src/agent_guard.rs` (`address`, `places`), `src/automation.rs` (kind name `containers`), `src/term.rs` and `src/formats/mobaxterm.rs` (matches over every kind), `ui/lib/api.ts`, `ui/lib/SessionEditor.svelte`, `ui/lib/Sidebar.svelte`, `assets/icons/session/` (one duotone icon)
- Test: `src/config.rs`, `src/clean.rs`, `src/agent_guard.rs`

**Interfaces:**
- Produces, in Rust (TS mirrors it, `type: "containers"`):

```rust
Containers {
    engine: Engine,                         // docker | podman | kubernetes, serde lowercase
    #[serde(default)] on: String,           // "" this computer, else a saved SSH session's id
    #[serde(default)] context: String,
    #[serde(default)] namespace: String,
    #[serde(default)] program: Portable,
    #[serde(default)] shell: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pin: Option<Pin>,
    #[serde(skip)] via: Option<Box<Ssh>>,   // `on`, resolved as the tab opens (Store::resolve), never stored
}
pub struct Pin { pub name: String, #[serde(default)] pub container: String, #[serde(default)] pub open: PinOpen } // PinOpen: shell (default) | logs
```

- `Store::resolve` fills `via` from the session with id `on` in the workspace in use; when there is none it leaves `via` empty and the tab says "The server this place is on isn't among your sessions. Pick it again." with a button to the session's settings.
- `WorkspaceOp::Clone` and `Store::sync_sessions`: a Containers session copied together with its SSH session points at the copy; copied without it, `on` is kept as it is.

- [ ] **Step 1: Write the failing tests:** a Containers session round-trips through TOML with defaults and `via` left out; `sanitize` trims fields, empties `namespace` for Docker and Podman and drops a `pin` with an empty name; `resolve` fills `via`, and leaves it empty for an id that isn't there; a clone of a workspace holding both sessions gives a copy whose `on` is the copied SSH session's id (`a_cloned_place_follows_its_server`); `places` gives a place on a server that server's host and port, and a place on this computer none.
- [ ] **Step 2: Run** `cargo test --bin xtermium config:: clean:: agent_guard::` and see them fail.
- [ ] **Step 3: Implement** the kind and every match the compiler names. Session editor: **Engine** (Docker, Podman, Kubernetes), **Where** (This computer, or a saved SSH session), Context, Namespace (Kubernetes only), Program (with the per-system globe), Shell.
- [ ] **Step 4: Run** all checks.
- [ ] **Step 5: Commit** `Container sessions: the session type and its settings`.

### Task 2: Command lines and reading Docker

**Files:**
- Create: `src/containers.rs`, `src/containers/samples/docker-ps.jsonl`, `docker-inspect.json`
- Modify: `src/main.rs` (`mod containers`)
- Test: `src/containers.rs`

**Interfaces:**
- Produces:

```rust
pub struct Place { pub engine: Engine, pub program: Vec<String>, pub context: String, pub namespace: String }
pub enum Action { List, Shell { shell: String }, Logs, Start, Stop, Restart, Details }
pub struct Target { pub kind: ItemKind, pub name: String, pub container: String, pub namespace: String }
pub enum ItemKind { Container, Service, Task, Pod }            // serde lowercase
#[derive(Serialize)] pub struct Item { pub kind: ItemKind, pub name: String, pub group: String, pub image: String, pub state: String, pub running: bool, pub ports: String, pub node: String, pub here: bool, pub containers: Vec<String>, pub namespace: String, pub restarts: u32 }
pub fn argv(place: &Place, action: &Action, target: Option<&Target>) -> Result<Vec<String>, String>;
pub fn read(engine: Engine, out: &[u8], err: &[u8]) -> Result<Vec<Item>, String>;
pub fn named(name: &str) -> Result<&str, String>;              // the name rule of Global Constraints
```

- Docker's lines: list `ps -a --no-trunc --format json` (one object a line); shell `exec -it <name> sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'` (or `exec -it <name> <shell>` when the session names one); logs `logs -f --tail 500 <name>`; `start`, `stop`, `restart`, `inspect <name>`. A non-empty context goes first as `--context <context>`. `program` is the session's program split on spaces (`sudo docker`), else the engine's name.

- [ ] **Step 1: Capture the samples** from this computer's Docker: run three throwaway containers (one running with a published port, one exited, one with a name holding a dot and a dash), save `docker ps -a --no-trunc --format json` and one `docker inspect`, then remove only those three.
- [ ] **Step 2: Write the failing tests:** `docker_lines` (each action's argv, exactly, with and without a context, with `program` `sudo docker`); `docker_list_is_read` (the sample gives three `Item`s, running first, with `ports` as `80→8080`); `hostile_names_are_refused` (`web; rm -rf /`, `$(id)`, `a\nb`, `-rm`, an empty name: `argv` returns `Err` naming the name); `what_isnt_json_is_said` (`read` with out `""` and err `Cannot connect to the Docker daemon…` returns that text as `Err`; out holding a table returns `Err("docker answered with something that isn't a list: …")`).
- [ ] **Step 3: Implement** `argv`, `read` and `named` for Docker; Podman and Kubernetes arms return `Err("not yet")` until tasks 7 and 8.
- [ ] **Step 4: Run** `cargo test --bin xtermium containers::`.
- [ ] **Step 5: Commit** `Container sessions: Docker's command lines and lists`.

### Task 3: Running it here and on a server

**Files:**
- Modify: `src/containers.rs` (the runner), `src/ssh.rs` (`Conn`-level helpers), `src/term.rs` (`start`'s arm for `Kind::Containers` with a pin), `src/main.rs` (`App.places`, commands)
- Test: `src/containers.rs`, `src/ssh.rs`, `src/term.rs`

**Interfaces:**
- Consumes: `argv`, `read`, `Kind::Containers.via`.
- Produces: `ssh::run_on(conn: &Arc<Conn>, words: &[String], limit: Duration) -> Result<(Vec<u8>, Vec<u8>, u32)>` (out, err, exit code; each word through `quoted`); `ssh::exec_pty(target, jump, prompt, words: Vec<String>, term, size, rx, feed) -> Result<()>` (a PTY, then `exec`, ending when the program ends, as `ssh::shell` ends with its shell); `containers::Runner` with `Runner::here()` and `Runner::on(ssh: Ssh, prompt: Prompter)`, `async fn run(&self, words: Vec<String>) -> Result<(Vec<u8>, Vec<u8>), String>`; commands `containers_tab(session: Session) -> Res<u32>`, `containers_tab_close(id: u32)`, `containers_list(id: u32) -> Res<Listed>` with `struct Listed { items: Vec<Item>, context: String, said: String }`, `containers_do(id: u32, target: Target, action: String) -> Res<String>` for `start`, `stop`, `restart`, `details`.
- `Runner::here()` starts the program as `term.rs` `run_argv` finds one: `support::shell_env` on macOS and Linux, `through_cmd` for a Windows `.cmd`. One list runs at a time per place: a second ask while one runs gets the first one's answer.
- A terminal tab whose session is `Kind::Containers` with a `pin` runs `argv(Shell | Logs)`: here through `run_argv`, on a server through `ssh::exec_pty`. Its end is told like an SSH tab's, with Reconnect.
- Docker with an empty context: the list first asks `docker context show`, keeps the name in `Listed.context`, and `containers_do` and tabs opened from that list carry it.

- [ ] **Step 1: Write the failing tests:** against the in-process SSH server of `ssh::tests`, `run_on` returns a command's output, error text and exit code, and quotes a word holding a space and a quote; `exec_pty` feeds a program's output and returns when it exits; `a_program_that_waits_is_given_up_on` (a fake program that reads its input: `run` returns `Err` holding "waited for input" within the limit, here set to 1 second, and a second `containers_list` while the first runs starts no second program); `a_click_goes_where_the_list_came_from` (a fake `docker` script logging its arguments, whose `context show` answers `a` then `b`: the action after the first list carries `--context a`); `a_missing_program_is_named` (`Err` holding `docker` and "isn't installed or isn't on the PATH").
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.** A place on a server keeps one SSH connection of its own for lists and actions (opened as `sftp_alone` opens one, with the session's jump host, gateway and host key rules) and closes it with the tab; a shell or logs tab has its own.
- [ ] **Step 4: Run** all checks.
- [ ] **Step 5: Commit** `Container sessions: running the engine here and over SSH`.

### Task 4: The place's tab

**Files:**
- Create: `ui/lib/Containers.svelte`
- Modify: `ui/App.svelte` (mounts it for `kind.type === "containers"` without a pin; opens shells and logs as tabs beside it), `ui/lib/Detached.svelte`, `ui/lib/api.ts`
- Test: `ui/lib/containers.test.ts` for the pure helpers; visual check

**Interfaces:**
- Consumes: `containers_tab`, `containers_tab_close`, `containers_list`, `containers_do`.
- Produces: `ui/lib/containers.ts` with `rows(items: Item[], query: string): Row[]` (groups, running first, filtered by every word) and `pinned(place: Session, item: Item, open: "shell" | "logs"): Session` (the unsaved session a shell or logs tab runs, named `<item> · <place>`).

- [ ] **Step 1: Write the failing tests** for `rows` (order, groups, filter on name, image and state) and `pinned` (kind, pin, name).
- [ ] **Step 2: Build the tab** as the spec's sketch: head with the place, the context, refresh and search; a row per item with shell, logs and a menu (Start, Stop, Restart, Details, Pin as a session); a row's state as a dot and the engine's own words. Everything a program printed is drawn as text, with characters that don't show written out (the helper the assistants' question uses, `AgentAsk.svelte`). The list keeps its scroll place and selection through a poll, and a failed poll keeps the last list with the error above it. Stop and Restart open a question ("Stop nginx on web1?") whose Cancel has the keyboard. Details opens a read-only editor tab (`TextFile.svelte`, as its strings view is) with `secret_line` applied in the backend.
- [ ] **Step 3: Visual check** in the test build (`.claude/skills/xtermium-testing`): Docker on this computer, and Docker on a server through a container running sshd with the Docker socket mounted; open a shell and logs, stop and start a throwaway container, see the list change within 5 seconds, hide the tab and see no program started meanwhile (the fake `docker` log), at corner radius 0 and 21, in the light theme and in Arabic.
- [ ] **Step 4: Run** all checks; draft the wiki's "Containers" section.
- [ ] **Step 5: Commit** `Container sessions: the list, with shells, logs and actions`.

### Task 5: Pinned containers

**Files:**
- Modify: `ui/lib/Containers.svelte`, `ui/App.svelte`, `ui/lib/Sidebar.svelte` (the hint), `ui/lib/SessionEditor.svelte` (a pinned session shows what it opens, and Shell or Logs), `src/term.rs`
- Test: `src/term.rs`, `ui/lib/containers.test.ts`

**Interfaces:**
- Consumes: `pinned`, `Kind::Containers.pin`.

- [ ] **Step 1: Write the failing tests:** Pin as a session saves a session beside the place's own (same folder), named after the container, whose opening runs the same argv as the list's shell; `a_pin_that_leads_nowhere_says_so` (the program answering `No such container: api` ends the tab with "There is no container named api on web1." and one Reconnect; reconnecting doesn't repeat by itself).
- [ ] **Step 2: Implement.** The tab's end offers **Open the place** when the session came from a pin.
- [ ] **Step 3: Run** all checks; visual check of pin, rename of the place's session, and a pin opened from the palette; wiki.
- [ ] **Step 4: Commit** `Container sessions: a container pinned as a session of its own`.

### Task 6: Assistants and scripts

**Files:**
- Modify: `src/automation.rs` (`tools()`, `call()`), `src/agent_guard.rs` (`ACTING`, the always-ask floor), `src/agent_log.rs` (`summary`), `src/cli.rs` (`USAGE`, `COMMANDS`, `parse`), `ui/lib/api.ts` (`AGENT_DOES`), `ui/lib/Settings.svelte` (the list sentence in Settings › MCP)
- Test: `src/automation.rs`, `src/agent_guard.rs`, `src/cli.rs`

**Interfaces:**
- Produces: tool `containers { session }` (reading) answering `{ place, context, items }` with empty fields left out; tool `container { session, name, action, container?, namespace? }` with `action` one of `shell`, `logs`, `start`, `stop`, `restart`; `shell` and `logs` answer `{ tab }`, a terminal tab the existing tools drive. CLI: `xtermium containers <session>`, `xtermium container <session> <name> <action>`.

- [ ] **Step 1: Write the failing tests:** `containers` is in `READ_ONLY` and `container` in `ACTING`; with the session's rule on Allow, `container … stop` and `restart` still resolve to Ask and `start`, `shell`, `logs` don't (`stop_and_restart_always_ask`); a place on a server takes the strictest rule of any session reaching that host; the activity log keeps the place, the name and the action and nothing of an output; the CLI's `commands` test knows both words.
- [ ] **Step 2: Implement,** with descriptions short enough for `tools_stay_small`.
- [ ] **Step 3: Run** all checks; wiki's AI agents page.
- [ ] **Step 4: Commit** `Container sessions: tools for assistants and the command line`.

### Task 7: Podman and Swarm

**Files:**
- Create: `src/containers/samples/podman-ps.json`, `podman-pods.json`, `docker-info-swarm.json`, `docker-service-ls.jsonl`, `docker-service-ps.jsonl`
- Modify: `src/containers.rs`, `ui/lib/Containers.svelte`
- Test: `src/containers.rs`

**Interfaces:**
- Podman: list `ps -a --format json` (one array) with each container's pod as `group`; the other lines as Docker's.
- Swarm, asked only when `docker info --format json` says this node is a manager: `service ls --format json` as `ItemKind::Service` rows with `state` `3 of 3 replicas`, their tasks from `service ps <service> --no-trunc --format json` as `ItemKind::Task` with `node` and `here` (the task's node is this one); logs of a service `service logs -f --tail 500 <service>`. `argv(Shell)` for a task that isn't `here` returns `Err("It runs on <node>. Open a place on that node for a shell.")`, and for a service always.

- [ ] **Step 1: Capture the samples:** Podman from `quay.io/podman/stable` run for the purpose; Swarm by `docker swarm init` on a throwaway Docker-in-Docker container, never on this computer's own Docker.
- [ ] **Step 2: Write the failing tests:** `podman_list_is_read` (pods as groups); `swarm_services_and_tasks` (a service of three replicas, two here and one on another node, and the refusal's words); `a_worker_shows_no_services` (a non-manager's `info` asks for no service list).
- [ ] **Step 3: Implement;** the tab shows "Services (Swarm)" under the containers.
- [ ] **Step 4: Run** all checks; visual check of both; wiki.
- [ ] **Step 5: Commit** `Container sessions: Podman, and Docker in a Swarm`.

### Task 8: Kubernetes

**Files:**
- Create: `src/containers/samples/kubectl-pods.json`, `kubectl-config-view.json`
- Modify: `src/containers.rs`, `src/agent_guard.rs` (`places`), `ui/lib/Containers.svelte` (the context and namespace pickers), `docs/QA.md`, `README.md` (one line)
- Test: `src/containers.rs`, `src/agent_guard.rs`

**Interfaces:**
- Lines, each starting `--context <name>`: contexts `config get-contexts -o name`, the current one `config current-context`, namespaces `get namespaces -o name`, list `get pods -o json` with `-n <namespace>` or `-A`, shell `exec -it <pod> -c <container> -n <namespace> -- sh -c '…'` (the line of task 2), logs `logs -f --tail=500 <pod> -c <container> -n <namespace>`, restart `rollout restart <kind>/<name> -n <namespace>` for an owner and refused for a bare pod, details `describe pod <pod> -n <namespace>`. Start and Stop are off for Kubernetes (the menu doesn't offer them, the tool answers "Kubernetes has no start or stop; use restart").
- Pods are grouped by owner (`ownerReferences`, a ReplicaSet's own owner one level up read from its name: `web-5d4f8` under Deployment `web`); `restarts` summed over containers; `containers` listed, so a shell or logs on a pod with several asks which once.
- A pin's `name` is `deployment/web` (or `statefulset/…`, `daemonset/…`, `job/…`, `pod/…`): opening it lists that owner's pods and takes the first that is ready.
- `agent_guard::places`: a Kubernetes place is also `(host, port)` of its context's `cluster.server`, read with `config view -o json`, cached for 5 minutes per place.
- No more than 2,000 pods are shown; the head then says how many there are and asks for a namespace.

- [ ] **Step 1: Capture the samples** from a `kind` cluster in Docker with a Deployment of two replicas, a StatefulSet, a Job that ended, and a pod of two containers; delete the cluster afterwards.
- [ ] **Step 2: Write the failing tests:** `kubernetes_lines` (each argv, exactly); `pods_are_grouped_by_owner`; `a_click_goes_where_the_list_came_from` (current context `a` at the list, `b` at the click: the action carries `--context a`); `a_pinned_deployment_takes_a_ready_pod`, and `a_pin_that_leads_nowhere_says_so` for one with none ready; `a_cluster_is_a_place` (a place on this computer whose context's server is `https://10.0.0.5:6443` takes the Read rule of an SSH session to `10.0.0.5` only when their ports match, and of another Kubernetes session to the same server).
- [ ] **Step 3: Implement,** with the pickers in the tab's head; picking a context or namespace there is for that tab alone and doesn't change the saved session.
- [ ] **Step 4: `docs/QA.md`:** list what no one has seen working: a real cluster with sign-in plugins (EKS, GKE, AKS, OIDC), OpenShift's `oc`, `nerdctl`, rootless Podman on a server, a Swarm of several real nodes, macOS and Linux as the computer it runs on.
- [ ] **Step 5: Run** all checks; visual check against `kind`; wiki pushed once merged.
- [ ] **Step 6: Commit** `Container sessions: Kubernetes, with contexts and namespaces`.
