# Container sessions: Docker, Podman and Kubernetes

Status: approved by the owner, 2026-12-26.

## Why

After SSH, the next step is very often into a container: `docker exec -it`, `kubectl logs -f`.
Today that is typed by hand in a terminal, with names copied from a list. A session that lists
what runs in a place and opens a shell or the logs in a click keeps that in xtermium, saved and
organised with the servers the containers run on.

## Goals

- A new session type, **Containers**. A session is a **place**: where the engine runs (this
  computer, or a saved SSH session's host) and which engine (Docker, Podman, Kubernetes). Opening
  it lists what runs there (the owner's choice, 2026-12-26).
- From the list: a shell in a container, its logs, start, stop, restart, and its details.
- A container can be **pinned** as a session of its own, which opens its shell or its logs
  directly, from the sidebar or the palette.
- Docker alone and in a Swarm, Podman, and Kubernetes with its contexts and namespaces.
- Assistants and scripts can list a place and open a shell or logs, under the session's rule.

Not in this version: building or pulling images, creating containers, compose files, editing
Kubernetes objects, port forwards (tunnels exist for hosts; `kubectl port-forward` is not wired
in), copying files in and out, metrics, Helm, removing containers or pods.

It has failed if a click acts on another cluster than the one the list shows, if a container on a
production host is stopped without a question, or if opening a place changes the engine's own
configuration (the current context, a login).

## Approaches

| | Trade-off |
|---|---|
| **A. Run the engine's own program: `docker`, `podman`, `kubectl` (chosen)** | Contexts, kubeconfig, credential helpers, Swarm and rootless Podman work exactly as in the person's terminal, on every system, here or on a server. The program has to be installed where it runs, and its output is what we read |
| B. Speak the engines' APIs (the Docker socket, the Kubernetes API) | No program needed; but sockets and named pipes per system, a socket forwarded over SSH, kubeconfig's sign-in plugins and exec streams to write and keep up with, for three engines |
| C. Snippets and a picker only | Smallest; no list that stays current, nothing to pin, and no rule for assistants |

A is chosen because the hard part of these tools is signing in and finding the right place, and
their own programs already do that the way the person set them up.

## Where the program runs

- **This computer:** the program is started as a local shell's is (`term.rs` `run_argv`), with the
  login shell's environment on macOS and Linux, so one that Homebrew or `~/.local/bin` installed
  is found.
- **A server:** the session names a saved SSH session. Lists and actions are commands run on a
  connection of their own to that host (`ssh.rs`, as `sftp_alone` opens one), and a shell or logs
  is a terminal tab on such a connection running `docker exec -it …` in a PTY. The SSH session's
  login, jump host, gateway and host key are used as they are.
- Kubernetes is usually reached from this computer; "on a server" runs `kubectl` there instead,
  for a cluster only that host can reach.
- A missing program says so in the tab, with the command it looked for, and is never installed.

## The session

`Kind::Containers`:

| Field | |
|---|---|
| `engine` | `docker`, `podman` or `kubernetes` |
| `on` | "" for this computer, else a saved SSH session's id, looked up in the workspace in use. A clone or a workspace sync that copies both points the copy at the copied SSH session; one whose SSH session isn't there opens a tab that says so and offers to pick the host again |
| `context` | Docker: a context's name, "" for the current one. Kubernetes: a kubeconfig context, "" for the current one |
| `namespace` | Kubernetes: "" for all namespaces |
| `program` | "" for `docker`, `podman` or `kubectl`; else another name or path (`nerdctl`, `oc`, `sudo docker`), one value or one per system. `sudo` has to work without asking for a password (NOPASSWD): one that asks fails with a message saying so |
| `pin` | none for a place. For a pinned container: its name (Docker and Podman), or `kind/name` and the container in it (Kubernetes), and `open`: `shell` or `logs` |
| `shell` | the shell to try in a container: "" tries `bash`, then `sh` |

- The context is always given on the command line (`--context`); the engine's current context is
  never changed.
- A pinned session is made from the list (right-click › Pin as a session), lands beside the
  place's session, and keeps working when the place's session is renamed or moved.
- A pinned Kubernetes pod is named by what owns it (`deployment/web`), since pod names change; it
  opens the first pod that is ready.

## The tab

```
┌ Docker on web1 ───────────────── context: default ── ⟳ ── Search ──────┐
│ ● nginx          nginx:1.27        Up 3 days       80→8080   ▸ ≡ ⋮     │
│ ● api            registry/api:41   Up 3 days                 ▸ ≡ ⋮     │
│ ○ migrate        registry/api:41   Exited (0) 3 days ago       ≡ ⋮     │
│ Services (Swarm)                                                       │
│ ● web            3 of 3 replicas   nginx:1.27                  ≡ ⋮     │
└────────────────────────────────────────────────────────────────────────┘
  ▸ shell   ≡ logs   ⋮ start, stop, restart, details, pin
```

- **Docker, Podman:** containers, running first; Podman's pods group theirs. In a Swarm, on a
  manager, services and their tasks too. A service's logs come from the manager (`docker service
  logs`); a shell is offered only for a task that runs on the host the place is on, and the others
  say which node they are on.
- **Kubernetes:** a context and namespace picker in the head, then pods grouped by what owns them
  (Deployment, StatefulSet, DaemonSet, Job), with their state and restarts. A pod with several
  containers asks which, once.
- **Shell and logs open as terminal tabs** beside the list, named after the container, with
  everything a terminal tab has: panes, find, logging, broadcast, Co-op. Logs follow, starting from
  the last 500 lines; a tab whose container ends says so and offers Reconnect, as an SSH tab does.
- **The list** is asked for when the tab opens, on ⟳, and every 5 seconds while the tab is on
  screen (never while hidden). Lists are read as JSON (`--format json`, `-o json`).
- **Stop and restart ask first**, naming the container and the place; Enter cancels.
- **Details** shows the engine's own description (`inspect`, `describe`) in a read-only editor tab,
  with secrets' values left out as the logs' are.

## Assistants and scripts

- New tools: `containers` (reading: the list of a place) and `container` (acting: `shell`, `logs`,
  `start`, `stop`, `restart`), with CLI words of the same names. A shell or logs opened by a tool
  is an ordinary terminal tab, which `run`, `read` and `wait_for` then drive.
- A place on a server takes the strictest rule of that host, as a typed address does. A place on
  this computer has its own rule, like a local shell. A Kubernetes place is also the cluster's API
  server (host and port, read with `kubectl config view` for its context): the strictest rule of
  any session that reaches it holds, wherever `kubectl` runs.
- `stop` and `restart` through a tool always ask the person, whatever the rule says, as changing a
  saved snippet does. A script that must restart a container unattended runs the engine's own
  command in a terminal tab.
- The activity log keeps the place, the container and the action, never a command's output.

## Rules that hold

- Names from a list go to the program as separate arguments, never through a shell's command line
  on this computer; on a server they are quoted as `ssh.rs` quotes paths, and a name with
  characters outside what the engines allow is refused.
- Nothing is removed, created or pulled.
- What a place shows is what its program printed: a name is drawn as text, with characters that
  don't show written out.

## Tests

- Parsing each engine's JSON, from saved samples: Docker, Docker in a Swarm, Podman with pods,
  Kubernetes with several owners and a pod of several containers.
- The command line built for every action on every engine, here and on a server, with hostile
  names.
- Live, ignored by default: Docker and Podman in a container over the test SSH server, and `kind`
  for Kubernetes.

## Calls made after the builder's review (2026-12-26)

Mine, for the owner to overrule: tools always ask before stop and restart, a cluster counts as a
place for rules, `sudo` only without a password, and how `on` is looked up and copied. A shell or
logs tab on a server needs a new path in `ssh.rs` (a PTY, then `exec`), beside today's shell.

## Left to the builder

The order to build in (suggested: Docker here and on a server with shell and logs, then pinning
and the tools, then Podman, Swarm, Kubernetes, each a pull request), the list's exact columns per
engine, and the icons.
