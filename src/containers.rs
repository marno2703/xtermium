//! Container sessions: the command line of every action, what a program's output says, and the
//! runner that starts the program here or on a server (`docs/superpowers/specs/
//! 2026-12-26-containers-design.md`).
#![allow(dead_code)] // the place's tab (task 4) and the tools use the rest

use crate::config::{Engine, Kind, Ssh};
use crate::prompt::Prompter;
use crate::ssh;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, PartialEq)]
pub struct Place {
    pub engine: Engine,
    pub program: Vec<String>,
    pub context: String,
    pub namespace: String,
}

pub enum Action {
    List,
    /// Which context Docker is using (`docker context show`): never given a context itself.
    Context,
    Shell { shell: String },
    Logs,
    Start,
    Stop,
    Restart,
    Details,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Container,
    Service,
    Task,
    Pod,
}

#[derive(Clone, Deserialize)]
pub struct Target {
    pub kind: ItemKind,
    pub name: String,
    #[serde(default)]
    pub container: String,
    #[serde(default)]
    pub namespace: String,
    /// The container's own id, as the list gave it: acting goes by it when it is here.
    #[serde(default)]
    pub id: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub kind: ItemKind,
    pub id: String,
    pub name: String,
    pub group: String,
    pub image: String,
    pub state: String,
    pub running: bool,
    pub ports: String,
    pub node: String,
    pub here: bool,
    pub containers: Vec<String>,
    pub namespace: String,
    pub restarts: u32,
}

/// The program a session names, as words: "" is the engine's own; spaces split (`sudo docker`);
/// double quotes keep a path with spaces whole (`"C:\Program Files\Docker\docker.exe"`), and so
/// does a path that exists as written. (That check looks at this computer, so on a server a
/// path with spaces needs its quotes.)
pub fn program_words(engine: Engine, program: &str) -> Vec<String> {
    let p = program.trim();
    if p.is_empty() {
        return vec![match engine {
            Engine::Docker => "docker",
            Engine::Podman => "podman",
            Engine::Kubernetes => "kubectl",
        }
        .into()];
    }
    if p.contains(char::is_whitespace) && std::path::Path::new(p).exists() {
        return vec![p.into()];
    }
    let (mut words, mut word, mut quoted) = (vec![], String::new(), false);
    for c in p.chars() {
        match c {
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !word.is_empty() {
                    words.push(std::mem::take(&mut word));
                }
            }
            c => word.push(c),
        }
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// What a name from a list may be: `[A-Za-z0-9][A-Za-z0-9_.:/@-]*`, at most 253 characters
/// (Kubernetes' limit). Anything else is refused before a program is started.
pub fn named(name: &str) -> Result<&str, String> {
    let mut chars = name.chars();
    let ok = name.len() <= 253
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || "_.:/@-".contains(c));
    if ok {
        Ok(name)
    } else {
        // Written out between quotes and cut short: a line break in it can't forge this message.
        Err(format!(
            "the name \"{}\" can't be used here (letters, digits and _ . : / @ -, starting with a letter or digit)",
            shown(&cut(name, 64), false)
        ))
    }
}

/// A container's id as `docker ps --no-trunc` gives it: 12 to 64 lower case hex digits.
fn container_id(id: &str) -> Result<&str, String> {
    if (12..=64).contains(&id.len()) && id.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')) {
        Ok(id)
    } else {
        Err(format!("the container id \"{}\" isn't one a list gives", shown(&cut(id, 64), false)))
    }
}

/// Docker's context names: `[A-Za-z0-9][A-Za-z0-9_.+-]*`, so never an option.
pub fn context(c: &str) -> Result<(), String> {
    let mut chars = c.chars();
    if chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) && chars.all(|c| c.is_ascii_alphanumeric() || "_.+-".contains(c)) {
        Ok(())
    } else {
        Err(format!("the context \"{}\" isn't a Docker context's name", shown(&cut(c, 64), false)))
    }
}

/// The session's shell as words (`/bin/ash -l`). After the container's name `docker exec` takes
/// every word as the command's own, so only the first can't be an option.
fn shell_words(shell: &str) -> Result<Vec<String>, String> {
    if shell.chars().any(char::is_control) {
        return Err(format!("the shell \"{}\" holds a control character", shown(&cut(shell, 64), false)));
    }
    let words: Vec<String> = shell.split_whitespace().map(String::from).collect();
    match words.first() {
        None => Ok(vec!["sh".into(), "-c".into(), "command -v bash >/dev/null 2>&1 && exec bash || exec sh".into()]),
        Some(w) if w.starts_with('-') => Err(format!("the shell \"{}\" starts like an option", shown(&cut(w, 64), false))),
        Some(_) => Ok(words),
    }
}

/// The words of a program and its arguments for `action`. A name goes in only through `named`.
pub fn argv(place: &Place, action: &Action, target: Option<&Target>) -> Result<Vec<String>, String> {
    if place.engine != Engine::Docker {
        return Err("not yet".into());
    }
    let mut out = if place.program.is_empty() { program_words(place.engine, "") } else { place.program.clone() };
    if out[0].is_empty() {
        return Err("the program is empty: name it in the session, or leave it blank for docker".into());
    }
    if out[0].starts_with('-') || out.iter().any(|w| w.chars().any(char::is_control)) {
        return Err(format!("the program \"{}\" can't be used", shown(&cut(&out.join(" "), 64), false)));
    }
    let words = |rest: &[&str]| rest.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    if matches!(action, Action::Context) {
        out.extend(words(&["context", "show"]));
        return Ok(out);
    }
    if !place.context.is_empty() {
        context(&place.context)?;
        out.extend(["--context".into(), place.context.clone()]);
    }
    let t = match action {
        Action::List => {
            out.extend(words(&["ps", "-a", "--no-trunc", "--format", "json"]));
            return Ok(out);
        }
        _ => target.ok_or("no container was chosen")?,
    };
    if t.kind != ItemKind::Container {
        return Err("not yet".into()); // Swarm services and tasks come with Podman and Swarm
    }
    let name = named(&t.name)?;
    // The container's own id when the list gave it: Docker takes a name, or the start of an id, for the
    // same word, so only the id says which container was meant.
    let name = if t.id.is_empty() { name } else { container_id(&t.id)? };
    match action {
        Action::List | Action::Context => {}
        Action::Shell { shell } => {
            out.extend(words(&["exec", "-it", name]));
            out.extend(shell_words(shell)?);
        }
        Action::Logs => out.extend(words(&["logs", "-f", "--tail", "500", name])),
        Action::Start => out.extend(words(&["start", name])),
        Action::Stop => out.extend(words(&["stop", name])),
        Action::Restart => out.extend(words(&["restart", name])),
        Action::Details => out.extend(words(&["inspect", "--type", "container", name])),
    }
    Ok(out)
}

/// The most of a program's answer that is read (a list of thousands of containers is far less).
const MAX_OUT: usize = 4 << 20;
/// The most of a program's own words, and of one field, that is kept.
const MAX_SAID: usize = 2000;
const MAX_FIELD: usize = 512;

fn cut(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.into(),
    }
}

/// `s` with what doesn't show written out (`\n`, `\u{1b}`, a right-to-left override), by the
/// same rule as the question to the person (`agent_guard::hidden`); `lines` keeps line breaks and
/// tabs, for a program's own words.
fn shown(s: &str, lines: bool) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\n' | '\t' if lines => o.push(c),
            '\r' if lines => {}
            c if crate::agent_guard::hidden(c) => o.extend(c.escape_default()),
            c => o.push(c),
        }
    }
    o
}

impl Item {
    /// Whether `argv` would take this item's name. A name it refuses is still listed (it is
    /// drawn as text), so the page keeps that item's actions off by asking this.
    pub fn actionable(&self) -> bool {
        named(&self.name).is_ok()
    }
}

/// `0.0.0.0:8080->80/tcp, [::]:8080->80/tcp, 443/tcp` as `8080→80, 443`: host first, as Docker
/// prints it, the address and the IPv6 twin dropped, `/udp` kept, what isn't understood as
/// written.
fn ports(s: &str) -> String {
    let digits = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit() || c == '-');
    let mut seen: Vec<String> = vec![];
    for e in s.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let (left, proto) = e.rsplit_once('/').unwrap_or((e, "tcp"));
        let suffix = if proto == "tcp" { String::new() } else { format!("/{proto}") };
        let one = match left.split_once("->") {
            Some((host, cont)) => match host.rsplit_once(':') {
                Some((_, hp)) if digits(hp) && digits(cont) => format!("{hp}→{cont}{suffix}"),
                _ => e.to_string(),
            },
            None if digits(left) => format!("{left}{suffix}"),
            None => e.to_string(),
        };
        if !seen.contains(&one) {
            seen.push(one);
        }
    }
    seen.join(", ")
}

fn field(v: &serde_json::Value, key: &str) -> String {
    shown(&cut(v.get(key).and_then(|x| x.as_str()).unwrap_or(""), MAX_FIELD), false)
}

/// One `docker ps --format json` line, if it is a container.
fn container(v: &serde_json::Value) -> Option<Item> {
    let name = v.get("Names")?.as_str()?.split(',').next().unwrap_or("");
    if name.is_empty() {
        return None;
    }
    let state = field(v, "Status");
    Some(Item {
        kind: ItemKind::Container,
        id: field(v, "ID"),
        name: shown(&cut(name, MAX_FIELD), false),
        group: String::new(), // Compose's project label isn't read: compose isn't in this version
        image: field(v, "Image"),
        state: if state.is_empty() { field(v, "State") } else { state },
        running: v.get("State").and_then(|x| x.as_str()) == Some("running"),
        ports: shown(&cut(&ports(v.get("Ports").and_then(|x| x.as_str()).unwrap_or("")), MAX_FIELD), false),
        node: String::new(),
        here: true,
        containers: vec![],
        namespace: String::new(),
        restarts: 0,
    })
}

/// A program's own words: standard error, else standard output, trimmed, bounded, with what
/// doesn't show written out. None when there are none (blanks aren't words).
fn words_of(err: &[u8], out: &[u8]) -> Option<String> {
    [err, out].into_iter().find_map(|b| {
        let text = String::from_utf8_lossy(b);
        let text = text.trim_matches(|c: char| c.is_whitespace() || c.is_control());
        (!text.is_empty()).then(|| cut(&shown(text, true), MAX_SAID))
    })
}

/// What a program that ended with `code` (not 0) says went wrong: its own words, bounded; with
/// none, the code. A `sudo` that wanted a password gets what to do about it.
pub fn failure(program: &str, code: u32, out: &[u8], err: &[u8]) -> String {
    let Some(said) = words_of(err, out) else {
        return format!("{program} ended with exit code {code} and said nothing");
    };
    let lower = said.to_lowercase();
    let hint = if program.rsplit(['/', '\\']).next() == Some("sudo") && (lower.contains("password") || lower.contains("terminal is required")) {
        "\nsudo has to work without asking for a password (NOPASSWD) here: xtermium can't type one."
    } else {
        ""
    };
    format!("{said}{hint}")
}

fn name_of(engine: Engine) -> &'static str {
    match engine {
        Engine::Docker => "docker",
        Engine::Podman => "podman",
        Engine::Kubernetes => "kubectl",
    }
}

/// What a program's list says; `out` is its standard output, `err` its standard error, `code` how
/// it ended (0 is well). Returns the items and what else was said, for the page to show beside them.
/// - A program that ended badly is an error: its own words (`failure`).
/// - Nothing on `out` is an empty list, with `err`'s words (a warning) as the note.
/// - A line that isn't a container is never dropped silently: it is counted in the note ("1 line
///   of docker's list couldn't be read"). When no line is one, that is the error: `err`'s words,
///   else that the program answered with something that isn't a list.
/// - More than 4 MiB of output isn't read.
pub fn read(engine: Engine, out: &[u8], err: &[u8], code: u32) -> Result<(Vec<Item>, String), String> {
    if engine != Engine::Docker {
        return Err("not yet".into());
    }
    let name = name_of(engine);
    if code != 0 {
        return Err(failure(name, code, out, err));
    }
    if out.len() > MAX_OUT {
        return Err(format!("{name} answered with a list too long to read (over 4 MiB)"));
    }
    let text = String::from_utf8_lossy(out);
    let mut items = vec![];
    let (mut unread, mut first): (usize, Option<&str>) = (0, None);
    for l in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        match serde_json::from_str::<serde_json::Value>(l).ok().as_ref().and_then(container) {
            Some(i) => items.push(i),
            None => {
                unread += 1;
                first = first.or(Some(l));
            }
        }
    }
    let warning = words_of(err, b"");
    if items.is_empty()
        && let Some(l) = first
    {
        return Err(warning.unwrap_or_else(|| format!("{name} answered with something that isn't a list: {}", shown(&cut(l, 200), false))));
    }
    items.sort_by_key(|i| !i.running); // stable: running first, Docker's order within
    let mut said = vec![];
    said.extend(warning);
    if unread > 0 {
        said.push(format!("{unread} line{} of {name}'s list couldn't be read", if unread == 1 { "" } else { "s" }));
    }
    Ok((items, said.join("\n")))
}

/// What the program printed so far, when it stopped at a question: its last line has no line
/// break and ends like one (`Password: `, `Continue? [y/N] `). That is all that is known of a
/// program that waits for input, since its own input is closed and a question can be asked
/// through the terminal or a browser instead; anything else is "took too long".
fn question(out: &[u8], err: &[u8]) -> Option<String> {
    [err, out].into_iter().find_map(|b| {
        let text = String::from_utf8_lossy(b);
        let last = text.rsplit('\n').next().unwrap_or("");
        let end = last.trim_end();
        let asks = !last.is_empty() && !text.ends_with('\n') && end.ends_with([':', '?', ']', '>']) && last.chars().count() <= 200;
        asks.then(|| shown(end.trim_start(), false))
    })
}

/// The tab says a program couldn't be found: the command looked for, and on a server why a
/// shell there might not find what a login would.
fn missing(program: &str, host: Option<&str>) -> String {
    match host {
        None => format!("{program} isn't installed or isn't on the PATH"),
        Some(h) => format!(
            "{program} isn't installed or isn't on the PATH of {h}. A command run over SSH doesn't read the login files that may add /usr/local/bin: give its full path as the session's program"
        ),
    }
}

/// Whether the words of a program that ended with `code` on a server say that the shell there
/// couldn't find (127) or couldn't run (126) `program`, rather than the program itself failing:
/// they have to name it, and the engine's own errors (`OCI runtime`, `Error response`) aren't that.
pub fn lacks(program: &str, host: &str, code: u32, said: &str) -> Option<String> {
    let name = program.rsplit(['/', '\\']).next().unwrap_or(program);
    let l = said.to_lowercase();
    if !matches!(code, 126 | 127) || !l.contains(&name.to_lowercase()) || l.contains("oci runtime") || l.contains("error response") {
        return None;
    }
    // A Windows server's cmd.exe or PowerShell, and a shell that isn't POSIX, answer in their own words.
    let not_posix = l.contains("is not recognized") || l.contains("the term '");
    let note = " This server's shell doesn't look like a POSIX one (sh, bash, zsh): the words are sent quoted for those.";
    if code == 127 || not_posix {
        return Some(format!("{}{}", missing(program, Some(host)), if not_posix { note } else { "" }));
    }
    if l.contains("permission denied") || l.contains("cannot execute") {
        return Some(format!("{program} can't be run on {host}: it may not be run by this user"));
    }
    None
}

/// A pinned container's tab, here: a program that wasn't found is told as the runner tells it.
pub fn here_ended(e: anyhow::Error, program: &str) -> anyhow::Error {
    if e.to_string().contains("wasn't found") { anyhow::anyhow!(missing(program, None)) } else { e }
}

/// A pinned container's tab, on `host`: what the program ended with, told as the runner tells it.
pub fn there_ended(e: anyhow::Error, program: &str, host: &str) -> anyhow::Error {
    match e.downcast_ref::<ssh::Ended>().and_then(|n| lacks(program, host, n.code, &n.tail)) {
        Some(m) => anyhow::anyhow!(m),
        None => e,
    }
}

/// A pinned container's tab, for what is said when it ends.
pub struct Pinned {
    pub name: String,
    /// Where it runs: the server's host, or "this computer".
    pub place: String,
    pub logs: bool,
}

pub fn pin_of(kind: &Kind) -> Option<Pinned> {
    let Kind::Containers { pin: Some(pin), via, .. } = kind else { return None };
    let place = via.as_ref().map_or_else(|| "this computer".to_string(), |v| v.target.host.clone());
    Some(Pinned { name: pin.name.clone(), place, logs: pin.open == crate::config::PinOpen::Logs })
}

/// How a pinned container's tab ends: `said` is what to add in the tab's own words ("" leaves it to
/// the program's), `ended` whether the tab closes by itself (only a shell that was left), and `refused`
/// whether trying again on its own is no use. `printed` is the last of what the program printed.
pub struct Ending {
    pub said: String,
    pub ended: bool,
    pub refused: bool,
}

/// Whether `printed` (what this run printed, nothing before it) is the engine saying, and nothing else, that
/// `name` isn't there: one line, in Docker's shape (`Error response from daemon: No such container: NAME`)
/// or Podman's, naming the pinned container. A shell or logs that got going print more than that (a prompt,
/// output), and so does anything that merely holds these words.
fn says_gone(printed: &str, name: &str) -> bool {
    let mut lines = printed.lines().map(str::trim).filter(|l| !l.is_empty());
    let (Some(line), None) = (lines.next(), lines.next()) else { return false };
    let (line, name) = (line.to_lowercase(), name.to_lowercase());
    let said = line.strip_prefix("error response from daemon: ").or_else(|| line.strip_prefix("error: ")).unwrap_or(&line);
    said == format!("no such container: {name}") || said == format!("no container with name or id \"{name}\" found: no such container")
}

/// `code` is the program's exit code when it is known: the engine ends with 1 for a container that isn't there.
pub fn ending(pin: &Pinned, failed: bool, code: Option<u32>, printed: &str) -> Ending {
    if failed && code == Some(1) && says_gone(printed, &pin.name) {
        return Ending { said: format!("There is no container named {} on {}.", pin.name, pin.place), ended: false, refused: true };
    }
    // Logs end when the container does: nobody left them, so the tab stays to be read.
    if !failed && pin.logs {
        return Ending { said: format!("The logs of {} on {} ended.", pin.name, pin.place), ended: false, refused: false };
    }
    Ending { said: String::new(), ended: !failed, refused: false }
}

/// The place's engine and the words of its program, for the tab of a Containers session.
pub fn place_of(kind: &Kind) -> Result<(Place, String), String> {
    let Kind::Containers { engine, on, context, namespace, program, shell, via, .. } = kind else { return Err("not a Containers session".into()) };
    if !on.is_empty() && via.is_none() {
        return Err("the server this runs on isn't in this workspace (its saved SSH session was removed or changed): pick the server again".into());
    }
    let program = program_words(*engine, if via.is_some() { program.there() } else { program.here() });
    Ok((Place { engine: *engine, program, context: context.clone(), namespace: namespace.clone() }, shell.clone()))
}

/// The words a pinned container's tab runs, the server (with its login filled in) it runs them on,
/// and the command looked for (for what is said when it isn't there). Always by the pin's name,
/// never an id kept from a list.
pub fn pinned(kind: &Kind) -> Result<(Vec<String>, Option<Ssh>, String), String> {
    let Kind::Containers { pin: Some(pin), via, .. } = kind else { return Err("not a pinned container".into()) };
    let (place, shell) = place_of(kind)?;
    let target = Target { kind: ItemKind::Container, name: pin.name.clone(), container: pin.container.clone(), namespace: place.namespace.clone(), id: String::new() };
    let action = match pin.open {
        crate::config::PinOpen::Shell => Action::Shell { shell },
        crate::config::PinOpen::Logs => Action::Logs,
    };
    let words = argv(&place, &action, Some(&target))?;
    let looked_for = words[0].clone();
    Ok((words, via.as_deref().cloned(), looked_for))
}

// ---- running

/// What a program answered when it ended: its output, its error text and its exit code.
pub struct Done {
    pub out: Vec<u8>,
    pub err: Vec<u8>,
    pub code: u32,
}

/// How a start failed, before it is said in words (`Runner::go` knows the program).
enum Fail {
    Start(String),
    Missing,
    Closed,
    TooLong(Vec<u8>, Vec<u8>),
}

/// The 20 seconds a list or an action is given.
const LIMIT: Duration = Duration::from_secs(20);

/// Starts a place's programs: here, or on the server of a saved SSH session over a connection of
/// its own, kept for the next one and ended with the runner (`close`). Every program has its input
/// closed and `limit` to answer, and is ended, with what it started, when that runs out or the
/// runner is closed. Has no `Debug`: the server's login can hold a password.
pub struct Runner {
    how: How,
    limit: Duration,
    closed: tokio::sync::watch::Sender<bool>,
}

enum How {
    Here,
    On(Box<Remote>),
}

struct Remote {
    ssh: Ssh,
    prompt: Prompter,
    conn: tokio::sync::Mutex<Option<Arc<ssh::Conn>>>,
}

impl Runner {
    fn new(how: How, closed: tokio::sync::watch::Sender<bool>) -> Self {
        Self { how, limit: LIMIT, closed }
    }

    /// Programs of this computer, found as a local shell's are (`term.rs` `run_argv`).
    pub fn here() -> Self {
        Self::new(How::Here, tokio::sync::watch::channel(false).0)
    }

    /// Programs of `ssh`'s host, on a connection opened when first needed, with its login, jump host,
    /// gateway and host key rules; its questions go to `prompt` and are taken away when the runner is closed.
    pub fn on(ssh: Ssh, prompt: Prompter) -> Self {
        let closed = tokio::sync::watch::channel(false).0;
        let prompt = prompt.until(closed.subscribe());
        Self::new(How::On(Box::new(Remote { ssh, prompt, conn: Default::default() })), closed)
    }

    pub fn with_limit(mut self, limit: Duration) -> Self {
        self.limit = limit;
        self
    }

    /// Ends what runs (and what waits for a question or a connection) and the connection; nothing runs after.
    pub fn close(&self) {
        self.closed.send_replace(true);
    }

    fn host(&self) -> Option<&str> {
        match &self.how {
            How::Here => None,
            How::On(r) => Some(&r.ssh.target.host),
        }
    }

    /// The connection to the server, opened when there isn't a live one. Several asks at once
    /// open one (and ask its questions once).
    async fn conn(&self, r: &Remote) -> Result<Arc<ssh::Conn>, String> {
        let mut slot = r.conn.lock().await;
        if let Some(c) = slot.as_ref().filter(|c| !c.handle.is_closed()) {
            return Ok(c.clone());
        }
        *slot = None;
        let opts = ssh::Options { agent: false, ..ssh::Options::of(Some(&r.ssh)) };
        let mut closed = self.closed.subscribe();
        let connecting = ssh::connect(&r.ssh.target, r.ssh.jump.as_ref(), &opts, &r.prompt, None);
        let conn = tokio::select! {
            c = connecting => c.map_err(|e| format!("couldn't connect to {}: {e:#}", r.ssh.target.label()))?,
            _ = closed.wait_for(|c| *c) => return Err("the tab was closed".into()),
        };
        let conn = Arc::new(conn);
        *slot = Some(conn.clone());
        Ok(conn)
    }

    /// Runs `words`; the program's answer whatever its exit code, an error when it can't be started,
    /// isn't found, takes longer than the limit or is closed on.
    pub async fn go(&self, words: Vec<String>) -> Result<Done, String> {
        let program = words.first().cloned().unwrap_or_default();
        let limit = self.limit;
        if *self.closed.borrow() {
            return Err("the tab was closed".into());
        }
        let ran = match &self.how {
            How::Here => {
                let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
                let _end = Stopper(stop.clone());
                // The runner's close reaches the program's thread through the same flag.
                let (mut closed, watch) = (self.closed.subscribe(), stop.clone());
                let relay = tokio::spawn(async move {
                    let _ = closed.wait_for(|c| *c).await;
                    watch.store(true, std::sync::atomic::Ordering::Relaxed);
                });
                let r = tokio::task::spawn_blocking({
                    let words = words.clone();
                    move || run_here(words, limit, None, &stop)
                })
                .await;
                relay.abort();
                r.unwrap_or_else(|_| Err(Fail::Start("the program couldn't be waited for".into())))
            }
            How::On(r) => {
                let conn = self.conn(r).await?;
                let mut closed = self.closed.subscribe();
                let ran = tokio::select! {
                    ran = ssh::run_on(&conn, &words, limit) => ran,
                    _ = closed.wait_for(|c| *c) => return Err("the tab was closed".into()),
                };
                match ran {
                    Ok((out, err, code)) => Ok(Done { out, err, code }),
                    Err(e) => match e.downcast::<ssh::TimedOut>() {
                        Ok(t) => Err(Fail::TooLong(t.out, t.err)),
                        Err(e) if e.is::<ssh::Lost>() => {
                            *r.conn.lock().await = None;
                            return Err(format!("the connection to {} was lost", r.ssh.target.host));
                        }
                        Err(e) => return Err(format!("{program} couldn't be run on {}: {e:#}", r.ssh.target.host)),
                    },
                }
            }
        };
        let done = ran.map_err(|f| match f {
            Fail::Start(why) => why,
            Fail::Missing => missing(&program, None),
            Fail::Closed => "the tab was closed".into(),
            Fail::TooLong(out, err) => match question(&out, &err) {
                Some(q) => format!("{program} may have been waiting for input (its last words were \"{q}\") and was ended after {} seconds", limit.as_secs().max(1)),
                None => format!("{program} took longer than {} seconds and was ended", limit.as_secs().max(1)),
            },
        })?;
        if let Some(host) = self.host()
            && let Some(m) = lacks(&program, host, done.code, &words_of(&done.err, b"").unwrap_or_default())
        {
            return Err(m);
        }
        Ok(done)
    }

    /// Runs `words`; its output and error text when it ended well, an error with its own words when it didn't.
    pub async fn run(&self, words: Vec<String>) -> Result<(Vec<u8>, Vec<u8>), String> {
        let program = words.first().cloned().unwrap_or_default();
        let d = self.go(words).await?;
        match d.code {
            0 => Ok((d.out, d.err)),
            code => Err(failure(&program, code, &d.out, &d.err)),
        }
    }
}

/// Tells a program's thread to stop when the call waiting for it is dropped.
struct Stopper(Arc<std::sync::atomic::AtomicBool>);

impl Drop for Stopper {
    fn drop(&mut self) {
        self.0.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// The most of a stream that is kept: a hair over what `read` takes, so it can say it was too long.
const MAX_OUT_RAW: usize = MAX_OUT + 1;

/// Starts `words` here and waits for it, on this thread: input closed, output kept (4 MiB of each
/// stream), ended with what it started at `limit` or when `stop` is set. `path` is where a
/// program is looked for (a test's); else the shell's PATH, else the app's.
fn run_here(words: Vec<String>, limit: Duration, path: Option<&std::ffi::OsStr>, stop: &std::sync::atomic::AtomicBool) -> Result<Done, Fail> {
    use std::io::Read;
    use std::process::Stdio;
    use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
    let path = path
        .map(std::ffi::OsString::from)
        .or_else(|| crate::support::shell_env().iter().find(|(k, _)| k == "PATH").map(|(_, v)| v.into()))
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default();
    let (argv, beside) = crate::term::through_cmd_whole(words, &path).map_err(Fail::Start)?;
    let mut cmd = std::process::Command::new(&argv[0]);
    cmd.args(&argv[1..]);
    crate::support::with_shell_env(&mut cmd);
    // cmd looks a `.cmd` up again by its name: the folder it was found in goes first, plainly.
    if let Some(dir) = beside
        && let Ok(p) = std::env::join_paths(std::iter::once(dir).chain(std::env::split_paths(&path)))
    {
        cmd.env("PATH", p);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    crate::term::no_window(&mut cmd);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // A session of its own: no terminal for a program to ask on, and one group to end.
        // SAFETY: setsid is safe to call between fork and exec.
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            })
        };
    }
    let mut child = cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => Fail::Missing,
        std::io::ErrorKind::PermissionDenied => Fail::Start(format!("{} may not be run here: {e}", argv[0])),
        _ if e.raw_os_error() == Some(193) => {
            Fail::Start(format!("{} on your PATH is a script Windows can't start: give the path of a .exe as the session's program", argv[0]))
        }
        _ => Fail::Start(format!("{} couldn't be started: {e}", argv[0])),
    })?;
    let read = |mut from: Box<dyn Read + Send>| {
        let (buf, done) = (Arc::new(Mutex::new(Vec::<u8>::new())), Arc::new(AtomicBool::new(false)));
        let (b, d) = (buf.clone(), done.clone());
        std::thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            while let Ok(n @ 1..) = from.read(&mut chunk) {
                let mut b = b.lock().unwrap();
                let room = MAX_OUT_RAW.saturating_sub(b.len());
                b.extend_from_slice(&chunk[..n.min(room)]);
            }
            d.store(true, Relaxed);
        });
        (buf, done)
    };
    let (out, out_done) = read(Box::new(child.stdout.take().unwrap()));
    let (err, err_done) = read(Box::new(child.stderr.take().unwrap()));
    let started = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if stop.load(Relaxed) => {
                end_tree(&mut child);
                return Err(Fail::Closed);
            }
            Ok(None) if started.elapsed() >= limit => {
                // What it printed so far, for telling a question from a slow answer.
                let (o, e) = (out.lock().unwrap().clone(), err.lock().unwrap().clone());
                end_tree(&mut child);
                return Err(Fail::TooLong(o, e));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(Fail::Start(format!("{} couldn't be waited for: {e}", argv[0]))),
        }
    };
    // The rest of what it wrote is on its way; a program it left running may keep the pipes open.
    let waited = std::time::Instant::now();
    while !(out_done.load(Relaxed) && err_done.load(Relaxed)) && waited.elapsed() < Duration::from_millis(500) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let taken = |b: &Arc<Mutex<Vec<u8>>>| std::mem::take(&mut *b.lock().unwrap());
    Ok(Done { out: taken(&out), err: taken(&err), code: status.code().map_or(1, |c| c as u32) })
}

/// Ends the program and what it started. Windows: `taskkill /T` (the child of a `.cmd` shim, which
/// killing the shim alone leaves running). Elsewhere the program's own session (`setsid`) gets
/// TERM, which `sudo` passes on, and KILL two seconds later if anything is still there.
fn end_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        let mut kill = std::process::Command::new("taskkill");
        kill.args(["/PID", &child.id().to_string(), "/T", "/F"]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        crate::term::no_window(&mut kill);
        let _ = kill.status();
        let _ = child.kill();
        let _ = child.wait();
    }
    #[cfg(unix)]
    {
        let group = -(child.id() as i32);
        // SAFETY: a signal to the group this program started.
        unsafe { libc::kill(group, libc::SIGTERM) };
        let until = std::time::Instant::now() + Duration::from_secs(2);
        while std::time::Instant::now() < until && !matches!(child.try_wait(), Ok(Some(_))) {
            std::thread::sleep(Duration::from_millis(20));
        }
        // Only while the leader is still there: once it is reaped, the group's number may be
        // another's, and nothing is sent to it.
        if matches!(child.try_wait(), Ok(None)) {
            // SAFETY: as above.
            unsafe { libc::kill(group, libc::SIGKILL) };
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

// ---- what a place's tab does

/// What the page's list shows: the items, the context they came from (to hand back with every
/// action and tab opened from it), what else was said beside them, and for each item whether an
/// action may be offered (`Item::actionable`).
#[derive(Serialize, Clone, Debug)]
pub struct Listed {
    pub items: Vec<Item>,
    pub actionable: Vec<bool>,
    pub context: String,
    pub said: String,
}

type Answer = Option<Result<Listed, String>>;

/// A place's tab: its engine, its program and the runner that starts it. One list runs at a time:
/// a second ask while one runs gets that one's answer, unless an action finished since (then it
/// starts a fresh list). No `Debug`: the runner may hold a password.
pub struct PlaceTab {
    place: Place,
    runner: Runner,
    /// Counted up each time an action ends: a list that began before it isn't joined after it.
    epoch: std::sync::atomic::AtomicU64,
    seq: std::sync::atomic::AtomicU64,
    listing: Mutex<Option<(u64, u64, tokio::sync::watch::Receiver<Answer>)>>,
    /// The contexts this tab's own lists resolved: an action in a context of none of them is refused.
    resolved: Mutex<std::collections::HashSet<String>>,
    /// The saved session this tab was opened for (its id, and the server's id): how a tool finds the
    /// tab that is open for a place rather than starting a second program and connection.
    owner: (String, String),
}

/// Takes the running list out of its slot when the one running it ends, however it ends.
struct Slot<'a>(&'a PlaceTab, u64);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut l = self.0.listing.lock().unwrap();
        if l.as_ref().is_some_and(|(seq, ..)| *seq == self.1) {
            *l = None;
        }
    }
}

impl PlaceTab {
    pub fn new(place: Place, runner: Runner) -> Self {
        Self { place, runner, epoch: 0.into(), seq: 0.into(), listing: Mutex::new(None), resolved: Default::default(), owner: Default::default() }
    }

    /// Says which saved session (`id`, its server's id `on`) this tab is the list of.
    pub fn owned_by(mut self, id: &str, on: &str) -> Self {
        self.owner = (id.into(), on.into());
        self
    }

    /// Whether this is the open tab of the saved session `id` as it is now: same server, same engine,
    /// program, context and namespace (a session changed since the tab opened has another place).
    pub fn serves(&self, id: &str, on: &str, place: &Place) -> bool {
        !id.is_empty() && self.owner.0 == id && self.owner.1 == on && self.place == *place
    }

    /// Takes `context` as one this tab's lists would have resolved: for a caller that read it itself
    /// (a tool, which shows it to the person before it acts) and acts in exactly that one.
    pub fn knows(&self, context: &str) {
        self.resolved.lock().unwrap().insert(context.into());
    }

    /// Ends the running program and the connection; the tab's asks end with an error.
    pub fn close(&self) {
        self.runner.close();
    }

    /// The place's containers. A second ask while one runs gets its answer.
    pub async fn list(&self) -> Result<Listed, String> {
        use std::sync::atomic::Ordering::Relaxed;
        let epoch = self.epoch.load(Relaxed);
        // The lock is held only in here, never across an await.
        let ask = {
            let mut slot = self.listing.lock().unwrap();
            match slot.as_ref().filter(|(_, e, _)| *e == epoch) {
                Some((_, _, rx)) => Err(rx.clone()),
                None => {
                    let (tx, rx) = tokio::sync::watch::channel(None);
                    let seq = self.seq.fetch_add(1, Relaxed) + 1;
                    *slot = Some((seq, epoch, rx));
                    Ok((tx, seq))
                }
            }
        };
        let (tx, seq) = match ask {
            Ok(mine) => mine,
            Err(mut rx) => {
                let got = rx.wait_for(|a| a.is_some()).await.map_err(|_| "the list was interrupted".to_string())?;
                return got.clone().unwrap_or_else(|| Err("the list was interrupted".into()));
            }
        };
        let _slot = Slot(self, seq);
        let r = self.list_now().await;
        tx.send_replace(Some(r.clone()));
        r
    }

    /// The context a list or an action goes to. An empty one is the engine's current one: its name is
    /// looked up once here and every action and tab from this list carries it, so a click can't go where
    /// the current one moved to. With DOCKER_HOST set, `docker context show` says `default`, and
    /// `--context default` is that DOCKER_HOST (checked on Docker 29), so the name stays true to where the list went.
    pub async fn context(&self) -> Result<String, String> {
        let place = &self.place;
        if place.engine != Engine::Docker || !place.context.is_empty() {
            return Ok(place.context.clone());
        }
        let done = self.runner.go(argv(place, &Action::Context, None)?).await?;
        let name = String::from_utf8_lossy(&done.out).lines().next().unwrap_or("").trim().to_string();
        if done.code != 0 || context(&name).is_err() {
            let program = name_of(place.engine);
            return Err(format!(
                "couldn't tell which context {program} uses: {}",
                if done.code != 0 {
                    failure(program, done.code, &done.out, &done.err)
                } else {
                    format!("it answered \"{}\"", shown(&cut(&name, 64), false))
                }
            ));
        }
        self.resolved.lock().unwrap().insert(name.clone());
        Ok(name)
    }

    async fn list_now(&self) -> Result<Listed, String> {
        let mut place = self.place.clone();
        place.context = self.context().await?;
        let done = self.runner.go(argv(&place, &Action::List, None)?).await?;
        let (items, said) = read(place.engine, &done.out, &done.err, done.code)?;
        Ok(Listed { actionable: items.iter().map(Item::actionable).collect(), items, context: place.context, said })
    }

    /// `start`, `stop`, `restart` (the program's own answer, usually the name) or `details`
    /// (the engine's own text, secrets left out), on `target`, in the context `context` the list
    /// came with unless the session names one.
    pub async fn act(&self, target: &Target, action: &str, context: &str) -> Result<String, String> {
        let a = match action {
            "start" => Action::Start,
            "stop" => Action::Stop,
            "restart" => Action::Restart,
            "details" => Action::Details,
            other => return Err(format!("\"{}\" isn't something to do to a container here", shown(&cut(other, 32), false))),
        };
        let mut place = self.place.clone();
        // The session's own context is used as it is. Otherwise the one sent must be one of this
        // tab's lists: an empty or unknown one would act on whatever is current by now.
        if place.context.is_empty() {
            if !self.resolved.lock().unwrap().contains(context) {
                return Err("this list is out of date or wasn't read yet: refresh it, then try again".into());
            }
            place.context = context.into();
        }
        let words = argv(&place, &a, Some(target))?;
        let program = words[0].clone();
        let done = self.runner.go(words).await;
        // The next list is a fresh one, the action's outcome in it.
        self.epoch.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let done = done?;
        if done.code != 0 {
            return Err(failure(&program, done.code, &done.out, &done.err));
        }
        let text = String::from_utf8_lossy(&done.out);
        Ok(match a {
            Action::Details => details(&text)?,
            _ => shown(text.trim(), true),
        })
    }
}

// ---- the tools (`containers`, `container`)

/// The place a tool names, among the saved sessions of the workspace in use: by "folder/name", by
/// name or by id, the first of those that is a Containers place. A pinned container isn't one: it is
/// opened as a session. The guard and the tools both find it here, so what is checked is what runs.
pub fn place_session(store: &crate::config::Store, want: &str) -> Result<usize, String> {
    let is_place = |s: &crate::config::Session| matches!(s.kind, Kind::Containers { pin: None, .. });
    let full = |s: &crate::config::Session| if s.folder.is_empty() { s.name.clone() } else { format!("{}/{}", s.folder, s.name) };
    let by: [&dyn Fn(&crate::config::Session) -> bool; 3] = [&|s| full(s) == want, &|s| s.name == want, &|s| !s.id.is_empty() && s.id == want];
    if let Some(i) = by.iter().find_map(|f| store.sessions.iter().position(|s| is_place(s) && f(s))) {
        return Ok(i);
    }
    let shown_want = shown(&cut(want, 64), false);
    match by.iter().find_map(|f| store.sessions.iter().find(|s| f(s) && !matches!(s.kind, Kind::Agent { .. }))) {
        Some(s) if matches!(s.kind, Kind::Containers { .. }) => Err(format!("\"{shown_want}\" is a pinned container: open it with open, and name its place here")),
        Some(_) => Err(format!("\"{shown_want}\" isn't a Containers session")),
        None => Err(format!("no session named {shown_want}")),
    }
}

/// What `container` is asked to do: the container's name (refused unless `named` takes it) and the
/// action, one of those a tool has. `details` is not one: it is a page's.
pub fn asked(args: &serde_json::Value) -> Result<(String, &'static str), String> {
    let text = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or_default();
    let name = named(text("name"))?.to_string();
    let action = match text("action") {
        "shell" => "shell",
        "logs" => "logs",
        "start" => "start",
        "stop" => "stop",
        "restart" => "restart",
        other => return Err(format!("\"{}\" isn't something a tool does to a container (shell, logs, start, stop or restart)", shown(&cut(other, 32), false))),
    };
    Ok((name, action))
}

/// Whether an action is one the person is asked about whatever the rule says.
pub fn always_asked(action: &str) -> bool {
    matches!(action, "stop" | "restart")
}

/// The answer of `containers`: the list's items without their empty fields, those matching `grep`
/// (against name, image, state, group and node), the first `limit`; what was left out is counted.
pub fn answer(l: &Listed, grep: Option<&regex::Regex>, limit: usize) -> serde_json::Value {
    use serde_json::{Value, json};
    let kept: Vec<(&Item, bool)> = l
        .items
        .iter()
        .zip(&l.actionable)
        .filter(|(i, _)| grep.is_none_or(|re| [&i.name, &i.image, &i.state, &i.group, &i.node].iter().any(|f| re.is_match(f))))
        .map(|(i, a)| (i, *a))
        .collect();
    let items: Vec<Value> = kept
        .iter()
        .take(limit)
        .map(|(i, ok)| {
            let mut v = json!({ "name": i.name, "image": i.image, "state": i.state, "ports": i.ports, "group": i.group, "node": i.node, "namespace": i.namespace, "restarts": (i.restarts > 0).then_some(i.restarts) });
            if i.kind != ItemKind::Container {
                v["kind"] = json!(i.kind);
            }
            // Listed, drawn as text, and not something a tool can act on: its name isn't one the engines take.
            v["refused"] = json!(!ok);
            crate::automation::lean(v)
        })
        .collect();
    let mut out = json!({ "context": l.context, "items": items, "said": l.said });
    if kept.len() > items.len() {
        out["more"] = json!(kept.len() - items.len());
    }
    crate::automation::lean(out)
}

/// Environment variables whose values aren't secret and are worth seeing; every other value in an
/// `Env` list is left out (a value may be a secret whatever its name says).
fn plain_env(name: &str) -> bool {
    matches!(name, "PATH" | "HOME" | "LANG" | "LC_ALL" | "TZ" | "TERM" | "HOSTNAME" | "PWD" | "SHELL" | "USER" | "SHLVL")
        || name.ends_with("_VERSION")
        || name.ends_with("_HOME")
}

/// Strings of an `inspect` that say what the engine itself made or what is plainly about the
/// container's identity: kept. Every other string is left out (a person typed it, or may have).
fn harmless_key(key: &str) -> bool {
    matches!(
        key,
        "Id" | "Created" | "Path" | "Image" | "Name" | "Driver" | "Platform" | "Status" | "StartedAt" | "FinishedAt" | "Hostname" | "Domainname"
            | "WorkingDir" | "ResolvConfPath" | "HostnamePath" | "HostsPath" | "LogPath" | "Type" | "Source" | "Destination" | "Mode"
            | "Propagation" | "IPAddress" | "Gateway" | "MacAddress" | "NetworkID" | "EndpointID" | "GlobalIPv6Address" | "IPv6Gateway"
            | "MountLabel" | "ProcessLabel" | "AppArmorProfile" | "NetworkMode" | "RestartPolicy" | "Isolation" | "CgroupnsMode"
            | "IpcMode" | "PidMode" | "UsernsMode" | "UTSMode" | "VolumeDriver" | "Health" | "SandboxKey" | "SandboxID" | "Pid"
    ) || key.starts_with("HostPort") || key == "HostIp"
}

/// Labels that say what built or grouped the container, and nothing a person types in: kept.
fn harmless_label(key: &str) -> bool {
    key.starts_with("com.docker.compose.") && !key.ends_with(".config-hash") || key.starts_with("org.opencontainers.image.")
}

/// Hides what `inspect` can't vouch for in `v`, in place; `key` is the name it was found under,
/// `free` whether it is in a map a person fills in (Labels and the like), where a value is kept only
/// for a harmless label.
fn hide(v: &mut serde_json::Value, key: &str, free: bool) {
    use serde_json::Value;
    const LEFT: &str = "[left out]";
    match v {
        Value::String(s) => {
            let keep = if free { harmless_label(key) } else { harmless_key(key) };
            if !keep {
                *s = LEFT.into();
            }
        }
        Value::Array(a) if key == "Env" && !free => {
            for e in a {
                let entry = e.as_str().map(str::to_string);
                *e = match entry.as_deref().map(|s| (s, s.split_once('='))) {
                    Some((_, Some((name, _)))) if !plain_env(name) => Value::String(format!("{name}={LEFT}")),
                    Some((s, _)) => Value::String(s.into()),
                    None => Value::String(LEFT.into()),
                };
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|e| hide(e, key, free)),
        Value::Object(m) => {
            let is_free = matches!(key, "Labels" | "Annotations" | "Options" | "DriverOpts" | "Sysctls" | "StorageOpt" | "Tmpfs");
            for (k, x) in m.iter_mut() {
                // a log driver's `Config` map is the person's; the container's own `Config` isn't
                let child_free = is_free || free || (k == "Config" && key == "LogConfig");
                // a value in a map the person fills in is looked up by its key, inside it by that key
                hide(x, k, child_free);
            }
        }
        _ => {}
    }
}

/// An engine's description (`docker inspect`'s JSON) with what can't be vouched for left out: the
/// names and the shape stay, every value is `[left out]` but those that are the engine's own
/// (`harmless_key`, a compose or image label, the plain `Env` ones), the numbers and the
/// booleans. That covers `Cmd`, `Entrypoint`, `Args`, a health check's test, the labels, the
/// options of a log driver, mounts and networks the person set up. The logs' filter
/// (`term::redacted`) goes over it as a second pass. What isn't the JSON of an inspect isn't shown
/// raw: the error says it couldn't be read. Keys come out in alphabetical order (the JSON is
/// read into a sorted map), and indented by four as Docker does.
pub fn details(text: &str) -> Result<String, String> {
    use serde::Serialize;
    let mut v: serde_json::Value = serde_json::from_str(text).map_err(|_| "docker's description couldn't be read as JSON, so it isn't shown")?;
    if !v.as_array().is_some_and(|a| !a.is_empty() && a.iter().all(|x| x.is_object())) {
        return Err("docker's description isn't the list of objects expected, so it isn't shown".into());
    }
    hide(&mut v, "", false);
    let mut out = vec![];
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b"    ");
    v.serialize(&mut serde_json::Serializer::with_formatter(&mut out, fmt)).map_err(|e| e.to_string())?;
    Ok(shown(&crate::term::redacted(&String::from_utf8_lossy(&out)), true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    const PS: &[u8] = include_bytes!("containers/samples/docker-ps.jsonl");
    const INSPECT: &str = include_str!("containers/samples/docker-inspect.json");

    fn place(program: &[&str], context: &str) -> Place {
        Place {
            engine: Engine::Docker,
            program: program.iter().map(|s| s.to_string()).collect(),
            context: context.into(),
            namespace: String::new(),
        }
    }

    fn target(name: &str) -> Target {
        Target { kind: ItemKind::Container, name: name.into(), container: String::new(), namespace: String::new(), id: String::new() }
    }

    fn v(words: &[&str]) -> Vec<String> {
        words.iter().map(|s| s.to_string()).collect()
    }

    fn line(p: &Place, a: &Action, t: Option<&Target>) -> Vec<String> {
        argv(p, a, t).unwrap()
    }

    /// What `read` makes of a list that ended well.
    fn items(out: &[u8], err: &[u8]) -> Vec<Item> {
        read(Engine::Docker, out, err, 0).unwrap().0
    }

    /// What `containers` answers: lean, narrowed by a pattern, bounded with the rest counted, and a name the
    /// engines wouldn't take marked, written out.
    #[test]
    fn the_list_a_tool_gets_is_lean_and_bounded() {
        let mut items = items(PS, b"");
        let first = items[0].name.clone();
        items.push(Item { name: "web\u{202e}x; rm".into(), ..items[0].clone() });
        let actionable = items.iter().map(Item::actionable).collect();
        let l = Listed { items, actionable, context: "desktop-linux".into(), said: String::new() };
        let all = answer(&l, None, 1000);
        assert_eq!(all["context"], "desktop-linux");
        let list = all["items"].as_array().unwrap();
        assert_eq!(list.len(), l.items.len());
        for i in list {
            assert!(i["name"].is_string() && i.get("kind").is_none() && i.get("running").is_none() && i.get("said").is_none(), "empty and known fields left out: {i}");
            assert!(i.as_object().unwrap().values().all(|v| v != "" && v != &serde_json::json!(false)), "{i}");
        }
        assert_eq!(list.last().unwrap()["refused"], true, "{}", list.last().unwrap());
        assert!(list[0].get("refused").is_none());
        assert!(all.get("more").is_none() && all.get("said").is_none());
        // a bound, and what it left out
        let few = answer(&l, None, 2);
        assert_eq!((few["items"].as_array().unwrap().len(), few["more"].as_u64()), (2, Some(l.items.len() as u64 - 2)));
        // a pattern narrows first, on name, image and state
        let re = regex::Regex::new(&regex::escape(&first)).unwrap();
        let some = answer(&l, Some(&re), 1000);
        assert!(some["items"].as_array().unwrap().iter().all(|i| i["name"] == first.as_str()) && !some["items"].as_array().unwrap().is_empty());
        let none = answer(&l, Some(&regex::Regex::new("^no such thing$").unwrap()), 10);
        assert!(none.get("items").is_none() && none["context"] == "desktop-linux", "nothing matched: no items, like every empty field");
    }

    /// What an action goes by is the container's own id when the list gave it (the page's rows and the
    /// tools do), as Docker takes names, and prefixes of ids, for the same word; the name is still checked.
    #[test]
    fn an_action_goes_by_the_containers_id() {
        let listed = items(PS, b"");
        assert!(listed.iter().all(|i| i.id.len() == 64 && i.id.chars().all(|c| c.is_ascii_hexdigit())), "{:?}", listed.iter().map(|i| &i.id).collect::<Vec<_>>());
        let p = place(&[], "prod");
        let id = &listed[0].id;
        let by = |name: &str, id: &str| Target { id: id.into(), ..target(name) };
        for (action, word) in [(Action::Start, "start"), (Action::Stop, "stop"), (Action::Restart, "restart"), (Action::Logs, "logs")] {
            let w = line(&p, &action, Some(&by("web", id)));
            assert_eq!(w.iter().filter(|x| *x == id).count(), 1, "{word}: {w:?}");
            assert!(!w.contains(&"web".to_string()), "{word}: by the id, not the name: {w:?}");
        }
        assert_eq!(line(&p, &Action::Details, Some(&by("web", id))).last(), Some(id));
        // no id: by the name, as before
        assert_eq!(line(&p, &Action::Stop, Some(&target("web"))).last().map(String::as_str), Some("web"));
        // the name is still checked, and an id is only the hex a list gives
        assert!(argv(&p, &Action::Stop, Some(&by("web;id", id))).is_err());
        for bad in ["3f", "3F4E3F4E3F4E", "3f4e3f4e3f4e; id", "--all", "web", &"a".repeat(65)] {
            assert!(argv(&p, &Action::Stop, Some(&by("web", bad))).is_err(), "{bad}");
        }
        let t: Target = serde_json::from_str(r#"{"kind":"container","name":"web"}"#).unwrap();
        assert_eq!(t.id, "");
    }

    /// A tool finds the open tab of a saved place only while it is that place as it is now.
    #[test]
    fn an_open_tab_serves_its_session_as_it_is() {
        let tab = PlaceTab::new(place(&[], "prod"), Runner::here()).owned_by("id1", "");
        assert!(tab.serves("id1", "", &place(&[], "prod")));
        assert!(!tab.serves("id2", "", &place(&[], "prod")), "another session");
        assert!(!tab.serves("id1", "srv", &place(&[], "prod")), "moved to a server");
        assert!(!tab.serves("id1", "", &place(&[], "other")), "another context");
        assert!(!tab.serves("id1", "", &place(&["podman"], "prod")), "another program");
        assert!(!PlaceTab::new(place(&[], ""), Runner::here()).serves("", "", &place(&[], "")), "a place that isn't saved is nobody's");
    }

    #[test]
    fn docker_lines() {
        let t = target("web-1");
        for (program, ctx, head) in [
            (&["docker"][..], "", v(&["docker"])),
            (&[][..], "", v(&["docker"])),
            (&["sudo", "docker"][..], "prod", v(&["sudo", "docker", "--context", "prod"])),
            (&["docker"][..], "prod", v(&["docker", "--context", "prod"])),
        ] {
            let p = place(program, ctx);
            let with = |rest: &[&str]| [head.clone(), v(rest)].concat();
            assert_eq!(line(&p, &Action::List, None), with(&["ps", "-a", "--no-trunc", "--format", "json"]));
            assert_eq!(
                line(&p, &Action::Shell { shell: String::new() }, Some(&t)),
                with(&["exec", "-it", "web-1", "sh", "-c", "command -v bash >/dev/null 2>&1 && exec bash || exec sh"])
            );
            assert_eq!(line(&p, &Action::Shell { shell: "/bin/ash -l".into() }, Some(&t)), with(&["exec", "-it", "web-1", "/bin/ash", "-l"]));
            assert_eq!(line(&p, &Action::Logs, Some(&t)), with(&["logs", "-f", "--tail", "500", "web-1"]));
            assert_eq!(line(&p, &Action::Start, Some(&t)), with(&["start", "web-1"]));
            assert_eq!(line(&p, &Action::Stop, Some(&t)), with(&["stop", "web-1"]));
            assert_eq!(line(&p, &Action::Restart, Some(&t)), with(&["restart", "web-1"]));
            assert_eq!(line(&p, &Action::Details, Some(&t)), with(&["inspect", "--type", "container", "web-1"]));
        }
        // which context is in use is asked of the program itself, with no context of its own
        assert_eq!(line(&place(&["sudo", "docker"], "prod"), &Action::Context, None), v(&["sudo", "docker", "context", "show"]));
        // an action with no container chosen, and one on a kind Docker lists only in a Swarm
        let p = place(&[], "");
        assert!(argv(&p, &Action::Logs, None).is_err());
        let mut svc = target("web");
        svc.kind = ItemKind::Service;
        assert!(argv(&p, &Action::Logs, Some(&svc)).is_err());
    }

    #[test]
    fn a_name_or_option_cannot_ride_along() {
        let t = target("web");
        // a context is a Docker context's name
        for bad in ["-H", "--host=tcp://x", "a b", "a\nb", "a;b", "$(id)", "ctx\u{1b}[0m"] {
            let e = argv(&place(&[], bad), &Action::List, None).unwrap_err();
            assert!(!e.contains('\n') && !e.contains('\u{1b}'), "{e:?}");
        }
        assert!(argv(&place(&[], "desktop-linux"), &Action::List, None).is_ok());
        assert!(argv(&place(&[], "my.ctx+1_x"), &Action::List, None).is_ok());
        // a shell with arguments: none may start an option of `docker exec` itself
        for bad in ["-u root sh", "--user=root sh", "sh\nid", "sh\u{1b}"] {
            assert!(argv(&place(&[], ""), &Action::Shell { shell: bad.into() }, Some(&t)).is_err(), "{bad:?}");
        }
        assert!(argv(&place(&[], ""), &Action::Shell { shell: "sh -c id".into() }, Some(&t)).is_ok(), "after the name, every word is the command's");
        // a program of the session is never an option of its own, nor empty
        assert!(argv(&place(&["-H", "x"], ""), &Action::List, None).is_err());
        for empty in [&[""][..], &["", "docker"][..]] {
            let e = argv(&place(empty, ""), &Action::List, None).unwrap_err();
            assert!(e.contains("program is empty"), "{e}");
        }
    }

    #[test]
    fn programs_are_split_on_spaces_with_quotes_for_paths() {
        assert_eq!(program_words(Engine::Docker, ""), v(&["docker"]));
        assert_eq!(program_words(Engine::Docker, "  "), v(&["docker"]));
        assert_eq!(program_words(Engine::Podman, ""), v(&["podman"]));
        assert_eq!(program_words(Engine::Kubernetes, ""), v(&["kubectl"]));
        assert_eq!(program_words(Engine::Docker, "sudo  docker"), v(&["sudo", "docker"]));
        assert_eq!(
            program_words(Engine::Docker, r#""C:\Program Files\Docker\docker.exe""#),
            v(&[r"C:\Program Files\Docker\docker.exe"])
        );
        assert_eq!(program_words(Engine::Docker, r#"sudo "/opt/my docker/docker" "#), v(&["sudo", "/opt/my docker/docker"]));
        // a path that holds spaces and exists as written needs no quotes
        let dir = std::env::temp_dir().join(format!("xtm ct2 {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("docker.exe");
        std::fs::write(&exe, b"").unwrap();
        let s = exe.to_string_lossy().to_string();
        assert_eq!(program_words(Engine::Docker, &s), vec![s.clone()]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn docker_list_is_read() {
        let (items, said) = read(Engine::Docker, PS, b"", 0).unwrap();
        assert_eq!(said, "");
        assert_eq!(items.len(), 3);
        assert_eq!(items.iter().map(|i| i.running).collect::<Vec<_>>(), [true, true, false], "running first");
        let web = items.iter().find(|i| i.name == "xtm-ct2-web").unwrap();
        assert_eq!(web.ports, "18080→80");
        assert_eq!(web.image, "nginx:alpine");
        assert_eq!(web.kind, ItemKind::Container);
        assert!(web.running && web.here && web.group.is_empty() && web.containers.is_empty());
        assert!(web.state.starts_with("Up "), "{}", web.state);
        let cache = items.iter().find(|i| i.name == "xtm-ct2-cache.v1-a").unwrap();
        assert_eq!(cache.ports, "6379", "published nowhere");
        let done = items.iter().find(|i| i.name == "xtm-ct2-done").unwrap();
        assert!(!done.running && done.state.starts_with("Exited (0)"), "{}", done.state);
        assert_eq!(done.ports, "");
        for i in &items {
            assert!(i.actionable(), "{}", i.name);
        }
        // the sample's inspect is one JSON array of one container
        let j: serde_json::Value = serde_json::from_str(INSPECT).unwrap();
        assert_eq!(j.as_array().unwrap().len(), 1);
    }

    #[test]
    fn ports_are_read_as_docker_prints_them() {
        let one = |ports: &str| {
            let l = format!(r#"{{"Names":"a","State":"running","Ports":"{ports}"}}"#);
            items(l.as_bytes(), b"").remove(0).ports
        };
        assert_eq!(one("0.0.0.0:8080->80/tcp, [::]:8080->80/tcp"), "8080→80", "IPv6 twin is dropped");
        assert_eq!(one("0.0.0.0:8000-8002->8000-8002/tcp"), "8000-8002→8000-8002");
        assert_eq!(one("0.0.0.0:53->53/udp, 0.0.0.0:53->53/tcp"), "53→53/udp, 53→53");
        assert_eq!(one("443/tcp, 53/udp"), "443, 53/udp");
        assert_eq!(one("127.0.0.1:18080->80/tcp"), "18080→80");
        assert_eq!(one("0.0.0.0:80->80/tcp, :::80->80/tcp"), "80→80");
        assert_eq!(one("something odd"), "something odd", "what isn't understood is shown as written");
        assert_eq!(one(""), "");
    }

    #[test]
    fn hostile_names_are_refused() {
        for bad in ["web; rm -rf /", "$(id)", "a\nb", "-rm", "", "--privileged", "a b", "`id`", "a\u{1b}[31mb", "a\u{202e}b", "é", "_x", ".x"] {
            for a in [Action::Logs, Action::Start, Action::Stop, Action::Restart, Action::Details, Action::Shell { shell: String::new() }] {
                let e = argv(&place(&[], ""), &a, Some(&target(bad))).unwrap_err();
                assert!(!e.contains('\n') && !e.contains('\u{1b}') && !e.contains('\u{202e}'), "{e:?}");
                assert!(e.contains("name"), "{e}");
            }
            assert!(named(bad).is_err(), "{bad:?}");
        }
        // the message writes the characters out
        let e = named("a\nb").unwrap_err();
        assert!(e.contains(r"a\nb"), "{e}");
        let e = named(&"x".repeat(100_000).replace('x', "-")).unwrap_err();
        assert!(e.len() < 200, "a long name is cut in the message");
        for good in ["web", "web-1", "xtm-ct2-cache.v1-a", "a:b", "registry/app@x", "a_b", "0"] {
            assert_eq!(named(good), Ok(good));
        }
        assert!(named(&"a".repeat(254)).is_err());
        assert!(named(&"a".repeat(253)).is_ok());
    }

    #[test]
    fn a_listed_name_that_is_refused_is_still_shown() {
        let l = "{\"Names\":\"web; rm -rf /\",\"State\":\"running\"}\n{\"Names\":\"a\\nb\\u001b[31m\",\"State\":\"exited\"}";
        let items = items(l.as_bytes(), b"");
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|i| !i.actionable()));
        assert_eq!(items[0].name, "web; rm -rf /");
        assert_eq!(items[1].name, r"a\nb\u{1b}[31m", "control characters are written out");
    }

    #[test]
    fn what_isnt_json_is_said() {
        let down = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n";
        // a program that failed gives its own words, never an empty list
        assert_eq!(read(Engine::Docker, b"", down.as_bytes(), 1), Err(down.trim().to_string()));
        assert_eq!(read(Engine::Docker, PS, b"permission denied", 1), Err("permission denied".into()), "a list from a program that failed isn't one");
        let table = "CONTAINER ID   IMAGE   COMMAND\nabc   nginx   \"x\"\n";
        let e = read(Engine::Docker, table.as_bytes(), b"", 0).unwrap_err();
        assert!(e.starts_with("docker answered with something that isn't a list: CONTAINER ID"), "{e}");
        // its own words win when it said something
        assert_eq!(read(Engine::Docker, table.as_bytes(), b"permission denied", 0).unwrap_err(), "permission denied");
        assert!(read(Engine::Docker, b"[]", b"", 0).is_err(), "a JSON array is not Docker's lines");
        // control characters in what a program said are written out
        let e = read(Engine::Docker, b"", b"denied\x1b[2J", 3).unwrap_err();
        assert!(!e.contains('\u{1b}'), "{e:?}");
    }

    #[test]
    fn a_program_that_ended_badly_gives_its_words_or_its_code() {
        assert_eq!(failure("docker", 1, b"", b"  \n"), "docker ended with exit code 1 and said nothing", "blanks aren't words");
        assert_eq!(failure("docker", 2, b"", b"\xc2\xa0\t\n"), "docker ended with exit code 2 and said nothing", "nor are unusual ones");
        assert_eq!(failure("docker", 1, b"only on stdout", b""), "only on stdout");
        let long = "e".repeat(100_000);
        assert!(failure("docker", 1, b"", long.as_bytes()).chars().count() < 2100);
        let f = failure("docker", 1, b"", b"bad\x1b[31m\nsecond line\x07");
        assert!(!f.contains('\u{1b}') && !f.contains('\u{7}') && f.contains("second line"), "{f:?}");
        // sudo that wants a password is told what to do
        let f = failure("sudo", 1, b"", b"sudo: a terminal is required to read the password\n");
        assert!(f.contains("NOPASSWD"), "{f}");
        assert!(!failure("docker", 1, b"", b"wrong password").contains("NOPASSWD"));
    }

    #[test]
    fn an_empty_list_is_an_empty_list() {
        assert_eq!(read(Engine::Docker, b"", b"", 0), Ok((vec![], String::new())));
        assert_eq!(read(Engine::Docker, b"\n\n", b"  \n", 0), Ok((vec![], String::new())), "blanks on standard error aren't a warning");
        assert_eq!(read(Engine::Docker, b"", b"\xc2\xa0\n", 0), Ok((vec![], String::new())));
        // a warning from a program that ended well is an empty list with a note
        assert_eq!(read(Engine::Docker, b"", b"WARNING: x\n", 0), Ok((vec![], "WARNING: x".into())));
    }

    #[test]
    fn a_warning_beside_a_good_list_is_a_note() {
        let (items, said) = read(Engine::Docker, PS, b"WARNING: Plugin x is not valid\n", 0).unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(said, "WARNING: Plugin x is not valid");
    }

    #[test]
    fn a_line_that_is_not_a_container_is_never_dropped_silently() {
        let good = r#"{"Names":"a","State":"running"}"#;
        for bad in ["42", r#"{"Foo":1}"#, r#"["a"]"#, "null", r#"{"Names":""}"#, "not json {"] {
            // alone, nothing is a list
            let alone = read(Engine::Docker, bad.as_bytes(), b"", 0).unwrap_err();
            assert!(alone.contains("isn't a list") && alone.contains(bad), "{alone}");
            // among good lines the list stands, and the note counts what couldn't be read
            let mixed = format!("{good}\n{bad}\n{good}");
            let (items, said) = read(Engine::Docker, mixed.as_bytes(), b"", 0).unwrap();
            assert_eq!(items.len(), 2);
            assert_eq!(said, "1 line of docker's list couldn't be read");
        }
        let two = format!("{good}\nx\ny");
        assert_eq!(read(Engine::Docker, two.as_bytes(), b"w", 0).unwrap().1, "w\n2 lines of docker's list couldn't be read");
        // unknown fields are ignored, missing ones tolerated
        let items = items(br#"{"Names":"a","Zzz":[1,2],"Ports":null}"#, b"");
        assert_eq!((items[0].image.as_str(), items[0].state.as_str(), items[0].running), ("", "", false));
        // the first of several names
        let it = self::items(br#"{"Names":"a,b/a","State":"running","Status":"Up 1 hour"}"#, b"");
        assert_eq!(it[0].name, "a");
        // CRLF lines
        assert_eq!(self::items(format!("{good}\r\n{good}\r\n").as_bytes(), b"").len(), 2);
    }

    #[test]
    fn output_is_bounded() {
        let big = vec![b'x'; MAX_OUT + 1];
        let e = read(Engine::Docker, &big, b"", 0).unwrap_err();
        assert!(e.contains("too long"), "{e}");
        let long = "e".repeat(100_000);
        let e = read(Engine::Docker, b"", long.as_bytes(), 1).unwrap_err();
        assert!(e.chars().count() < 2100, "{}", e.len());
        let line = format!(r#"{{"Names":"a","Image":"{}"}}"#, "i".repeat(100_000));
        assert!(items(line.as_bytes(), b"")[0].image.chars().count() < 600);
    }

    #[test]
    fn the_other_engines_come_later() {
        for e in [Engine::Podman, Engine::Kubernetes] {
            let mut p = place(&[], "");
            p.engine = e;
            assert_eq!(argv(&p, &Action::List, None), Err("not yet".into()));
            assert_eq!(read(e, b"", b"", 0), Err("not yet".into()));
        }
    }

    // ---- details: secrets stay out

    #[test]
    fn details_hide_what_they_cannot_vouch_for() {
        let hidden = |v: serde_json::Value| details(&v.to_string()).unwrap();
        let out = hidden(serde_json::json!([{
            "Id": "abc123", "Path": "/entry.sh", "RestartCount": 3,
            "Args": ["--password", "hunter2", "--password=abc", "--x"],
            "Config": {
                "Env": ["POSTGRES_PASSWORD=abc", "PATH=/usr/bin", "REDIS_VERSION=7.4.12", "API_KEY=k", "FOO=bar", "NOEQUALS", "A=b=c", "DATABASE_URL=postgres://u:p@h/db", 7],
                "Cmd": ["mysql", "-pSecretone"], "Entrypoint": ["run", "--token", "tokentwo"], "Image": "redis:7.4", "User": "usernamethree",
                "Healthcheck": { "Test": ["CMD-SHELL", "mysql -pSecretfour -e 'select 1'"], "Interval": 30000000000u64 },
                "Labels": { "db_password": "valuefive", "legacy": "admin:$apr1$abc$defghijklmnop", "com.docker.compose.project": "shop", "com.docker.compose.config-hash": "hashsix" }
            },
            "HostConfig": {
                "Binds": ["/srv/data/.secretseven:/run/secrets"],
                "LogConfig": { "Type": "awslogs", "Config": { "awslogs-credentials": "credeight" } },
                "Sysctls": { "net.x": "valuenine" }, "Privileged": false
            },
            "NetworkSettings": { "Networks": { "n": { "Aliases": ["aliasten"], "DriverOpts": { "o": "optioneleven" }, "IPAddress": "1.2.3.4" } } },
            "Mounts": [{ "Type": "volume", "Name": "v", "Source": "/var/lib/x", "Destination": "/data", "Driver": "local", "Mode": "z", "RW": true }],
            "Annotations": { "k": "notetwelve" }
        }]));
        for secret in [
            "hunter2", "=abc", "-pSecret", "tokentwo", "usernamethree", "valuefive", "admin:", "$apr1$", "hashsix", "secretseven", "credeight", "valuenine",
            "aliasten", "optioneleven", "notetwelve", "=k\"", "=bar", "b=c", "u:p@", "\"--x\"", "select 1",
        ] {
            assert!(!out.contains(secret), "{secret} in {out}");
        }
        for kept in [
            "\"POSTGRES_PASSWORD=[left out]\"", "\"PATH=/usr/bin\"", "\"REDIS_VERSION=7.4.12\"", "\"NOEQUALS\"", "\"Image\": \"redis:7.4\"", "\"Path\": \"/entry.sh\"",
            "\"db_password\": \"[left out]\"", "\"com.docker.compose.project\": \"shop\"", "\"RestartCount\": 3", "\"Interval\": 30000000000", "\"IPAddress\": \"1.2.3.4\"",
            "\"Source\": \"/var/lib/x\"", "\"RW\": true", "\"awslogs-credentials\"", "\"Privileged\": false",
        ] {
            assert!(out.contains(kept), "{kept} missing from {out}");
        }
        // an element of Env that isn't a string is left out too
        assert!(!out.contains(" 7"), "{out}");
        // what isn't an inspect isn't shown raw
        for bad in ["Error: No such object: web", "{\"Id\":\"x\"}", "[]", "[1,2]", "", "[{\"Id\":\"x\"}"] {
            let e = details(bad).unwrap_err();
            assert!(e.contains("isn't shown") && !e.contains("No such"), "{e}");
        }
        // a secret the filter of the logs knows is hidden where a value is kept
        let key = format!("AKIA{}", "ABCDEFGHIJKLMNOP"); // built here: a key's shape in the source would trip the repository's own scan
        assert!(!hidden(serde_json::json!([{ "Name": format!("/{key}") }])).contains(&key));
        // the sample: its own values stay, what a person typed in goes, the shape is the same
        let d = details(INSPECT).unwrap();
        assert!(d.contains("\"Image\": \"redis:7.4\"") && d.contains("REDIS_VERSION=7.4.12"), "{d}");
        assert!(!d.contains("redis-server"), "{d}");
        assert!(d.contains("\"Path\": \"docker-entrypoint.sh\""), "the program's own path stays");
        let (a, b): (serde_json::Value, serde_json::Value) = (serde_json::from_str(INSPECT).unwrap(), serde_json::from_str(&d).unwrap());
        assert_eq!(a.as_array().unwrap().len(), b.as_array().unwrap().len());
        // control characters are written out, line breaks stay
        assert!(!details("[{\"Name\":\"a\\u001b[31m\"}]").unwrap().contains('\u{1b}'));
    }

    // ---- running it

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("xtm-ct3-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A fake `docker` in `dir`: a `.cmd` on Windows, a script elsewhere. Each says what to do
    /// when called; both write what they were called with to `log` in `dir`.
    fn fake(dir: &Path, cmd: &str, sh: &str) -> PathBuf {
        if cfg!(windows) {
            let f = dir.join("docker.cmd");
            std::fs::write(&f, format!("@echo off\r\n{}\r\n", cmd.replace('\n', "\r\n"))).unwrap();
            f
        } else {
            let f = dir.join("docker");
            std::fs::write(&f, format!("#!/bin/sh\n{sh}\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            f
        }
    }

    fn at(dir: &Path, f: &Path) -> Place {
        let _ = dir;
        place(&[&f.to_string_lossy()], "")
    }

    fn ps_line() -> &'static str {
        r#"{"Names":"web","State":"running","Status":"Up 1 hour","Image":"nginx"}"#
    }

    fn calls(dir: &Path) -> Vec<String> {
        std::fs::read_to_string(dir.join("log.txt")).unwrap_or_default().lines().map(|l| l.trim().to_string()).collect()
    }

    /// A fake that logs its arguments, answers `context show` with a, then b, and lists one container.
    fn context_fake(dir: &Path, nap: &str) -> PathBuf {
        let (nap_cmd, nap_sh) = match nap {
            "" => (String::new(), String::new()),
            n => (format!("ping -n {n} 127.0.0.1 >nul"), format!("sleep {}", n.parse::<u32>().unwrap() - 1)),
        };
        fake(
            dir,
            &format!(
                "echo %*>>\"%~dp0log.txt\"\n{nap_cmd}\nif \"%1\"==\"context\" (\n  if exist \"%~dp0n\" (echo b) else (echo a& type nul>\"%~dp0n\")\n  exit /b 0\n)\nif \"%~3\"==\"ps\" echo {ps}\nif \"%1\"==\"ps\" echo {ps}\nexit /b 0",
                ps = ps_line()
            ),
            &format!(
                "echo \"$@\" >> \"$(dirname \"$0\")/log.txt\"\n{nap_sh}\nif [ \"$1\" = context ]; then if [ -e \"$(dirname \"$0\")/n\" ]; then echo b; else echo a; : > \"$(dirname \"$0\")/n\"; fi; exit 0; fi\ncase \" $* \" in *\" ps \"*) echo '{ps}';; esac",
                ps = ps_line()
            ),
        )
    }

    fn tab(p: Place) -> PlaceTab {
        PlaceTab::new(p, Runner::here())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_missing_program_is_named() {
        let e = Runner::here().run(v(&["xtm-ct3-nothing-like-this", "ps"])).await.unwrap_err();
        assert!(e.contains("xtm-ct3-nothing-like-this") && e.contains("isn't installed or isn't on the PATH"), "{e}");
        assert!(!e.contains('\n'));
        // on a server the shell's PATH may be the reason, and it says so
        let m = lacks("docker", "web1", 127, "sh: 1: docker: not found\n").unwrap();
        assert!(m.contains("docker") && m.contains("isn't installed or isn't on the PATH of web1") && m.contains("/usr/local/bin"), "{m}");
        assert!(lacks("docker", "web1", 127, "bash: line 1: docker: command not found").is_some());
        assert!(lacks("/opt/bin/docker", "web1", 126, "bash: /opt/bin/docker: Permission denied").unwrap().contains("can't be run"));
        // a failure of the program itself, or of the container, is not a missing program
        assert_eq!(lacks("docker", "web1", 1, "docker: not found"), None);
        assert_eq!(lacks("docker", "web1", 127, "OCI runtime exec failed: exec: \"sh\": executable file not found in $PATH"), None);
        assert_eq!(lacks("docker", "web1", 127, "something else entirely"), None);
        // a shell that isn't POSIX is told apart
        let m = lacks("docker", "winbox", 127, "'docker' is not recognized as an internal or external command").unwrap();
        assert!(m.contains("isn't installed or isn't on the PATH of winbox") && m.contains("POSIX"), "{m}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_program_that_waits_is_given_up_on() {
        let dir = scratch("waits");
        // It asks, without a line break, and then waits (its own input is closed from the start).
        let f = fake(
            &dir,
            "<nul set /p =Password: 1>&2\nping -n 31 127.0.0.1 >nul",
            "printf 'Password: ' >&2\nsleep 30",
        );
        let t = PlaceTab { runner: Runner::here().with_limit(Duration::from_secs(1)), ..tab(at(&dir, &f)) };
        let started = std::time::Instant::now();
        let e = t.list().await.unwrap_err();
        assert!(e.contains("may have been waiting for input") && e.contains("Password:"), "{e}");
        assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
        // The next ask starts again: nothing is stuck behind the first.
        let e = t.list().await.unwrap_err();
        assert!(e.contains("may have been waiting for input"), "{e}");
        // Only that is said as waiting: a slow answer took too long.
        let slow = fake(&dir, "ping -n 31 127.0.0.1 >nul", "sleep 30");
        let t = PlaceTab { runner: Runner::here().with_limit(Duration::from_secs(1)), ..tab(at(&dir, &slow)) };
        let e = t.list().await.unwrap_err();
        assert!(e.contains("took longer than 1 seconds") && !e.contains("waiting for input"), "{e}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_second_list_while_one_runs_starts_no_second_program() {
        let dir = scratch("second");
        let f = context_fake(&dir, "3");
        let t = Arc::new(tab(at(&dir, &f)));
        let (a, b) = tokio::join!(t.list(), t.list());
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_eq!((a.context.as_str(), b.context.as_str()), ("a", "a"), "the same answer");
        assert_eq!(a.items.len(), 1);
        let log = calls(&dir);
        assert_eq!(log.iter().filter(|l| l.contains("ps")).count(), 1, "{log:?}");
        assert_eq!(log.iter().filter(|l| l.starts_with("context")).count(), 1, "{log:?}");
        // Once it ended, the next ask is a new one.
        let c = t.list().await.unwrap();
        assert_eq!(c.context, "b");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_action_while_a_list_runs_is_not_lost_and_the_next_list_is_fresh() {
        let dir = scratch("during");
        let f = context_fake(&dir, "3");
        let t = Arc::new(tab(at(&dir, &f)));
        let list = tokio::spawn({
            let t = t.clone();
            async move { t.list().await }
        });
        tokio::time::sleep(Duration::from_millis(500)).await;
        // the list is running (a nap in each of its two programs); an action goes through beside it
        t.resolved.lock().unwrap().insert("a".into()); // as an earlier list of this tab would have
        t.act(&target("web"), "start", "a").await.unwrap();
        assert!(calls(&dir).iter().any(|l| l.contains("--context a start web")), "{:?}", calls(&dir));
        // a list asked now does not take the answer of the one that began before the action
        let later = t.list().await.unwrap();
        list.await.unwrap().unwrap();
        let log = calls(&dir);
        assert_eq!(log.iter().filter(|l| l.contains(" ps ")).count(), 2, "two lists ran: {log:?}");
        assert_eq!(later.items.len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_click_goes_where_the_list_came_from() {
        let dir = scratch("click");
        let f = context_fake(&dir, "");
        let t = tab(at(&dir, &f));
        let first = t.list().await.unwrap();
        assert_eq!(first.context, "a");
        // the current context moves meanwhile (the fake now says b): the click still goes to a
        t.act(&target("web"), "stop", &first.context).await.unwrap();
        let second = t.list().await.unwrap();
        assert_eq!(second.context, "b", "a new list names the new one");
        // (the fake prints no JSON, so the details are refused, but the program ran in the context of its list)
        assert!(t.act(&target("web"), "details", &first.context).await.unwrap_err().contains("isn't shown"));
        let log = calls(&dir);
        assert!(log.iter().any(|l| l.ends_with("--context a stop web")), "{log:?}");
        assert!(log.iter().any(|l| l.ends_with("--context a inspect --type container web")), "{log:?}");
        assert!(log.iter().any(|l| l.contains("--context a ps -a")) && log.iter().any(|l| l.contains("--context b ps -a")), "{log:?}");
        // a context that isn't a Docker context's name is refused before anything runs; so is an empty one, one
        // no list of this tab resolved, and any action before a list was read
        let n = calls(&dir).len();
        for ctx in ["", "c", "prod"] {
            let e = t.act(&target("web"), "stop", ctx).await.unwrap_err();
            assert!(e.contains("refresh"), "{ctx:?}: {e}");
        }
        let fresh = tab(at(&dir, &f));
        assert!(fresh.act(&target("web"), "stop", "a").await.unwrap_err().contains("refresh"), "before any list");
        assert!(fresh.act(&target("web"), "stop", "").await.unwrap_err().contains("refresh"));
        assert_eq!(calls(&dir).len(), n, "nothing ran");
        // a context of an earlier list is still this tab's: the click goes where its own list came from
        t.act(&target("web"), "start", "a").await.unwrap();
        let n = calls(&dir).len();
        assert!(t.act(&target("web"), "stop", "-H tcp://x").await.is_err());
        assert!(t.act(&target("web;id"), "stop", "a").await.is_err());
        assert!(t.act(&target("web"), "rm", "a").await.is_err(), "only the actions of this version");
        assert_eq!(calls(&dir).len(), n);
        // a session that names its own context keeps it, whatever the page says
        let mut p = at(&dir, &f);
        p.context = "prod".into();
        let t = tab(p);
        t.act(&target("web"), "start", "other").await.unwrap();
        assert!(calls(&dir).iter().any(|l| l.ends_with("--context prod start web")), "{:?}", calls(&dir));
        assert_eq!(t.list().await.unwrap().context, "prod");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_failed_action_gives_the_programs_words_and_a_good_one_its_answer() {
        let dir = scratch("words");
        let f = fake(&dir, "if \"%3\"==\"stop\" (echo Error response from daemon: no such container 1>&2 & exit /b 1)\necho web\nexit /b 0", "if [ \"$3\" = stop ]; then echo 'Error response from daemon: no such container' >&2; exit 1; fi; echo web");
        let mut p = at(&dir, &f);
        p.context = "x".into(); // the session's own context
        let t = tab(p);
        let e = t.act(&target("web"), "stop", "").await.unwrap_err();
        assert_eq!(e, "Error response from daemon: no such container");
        assert_eq!(t.act(&target("web"), "start", "").await.unwrap(), "web");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn closing_the_tab_ends_the_program() {
        let dir = scratch("close");
        let f = fake(&dir, "echo %*>>\"%~dp0log.txt\"\nping -n 31 127.0.0.1 >nul", "echo \"$@\" >> \"$(dirname \"$0\")/log.txt\"\nsleep 30");
        let t = Arc::new(tab(at(&dir, &f)));
        let list = tokio::spawn({
            let t = t.clone();
            async move { t.list().await }
        });
        tokio::time::sleep(Duration::from_millis(800)).await;
        let closed = std::time::Instant::now();
        t.close();
        let e = list.await.unwrap().unwrap_err();
        assert!(closed.elapsed() < Duration::from_secs(10), "{:?}", closed.elapsed());
        assert!(e.contains("closed"), "{e}");
        // and nothing starts afterwards
        assert!(t.list().await.is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The limit ends the program for real, with what it started: the `.cmd`'s own child (ping).
    #[cfg(windows)]
    #[tokio::test(flavor = "multi_thread")]
    async fn the_limit_ends_what_a_cmd_shim_started() {
        let dir = scratch("tree");
        // a count of pings no one else runs, so the process can be found by its command line
        let f = fake(&dir, "ping -n 41 127.0.0.1 >nul", "");
        let t = PlaceTab { runner: Runner::here().with_limit(Duration::from_secs(1)), ..tab(at(&dir, &f)) };
        assert!(t.list().await.is_err());
        tokio::time::sleep(Duration::from_millis(500)).await;
        let alive = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'PING.EXE' -and $_.CommandLine -like '*-n 41 127*' }).Count"])
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&alive.stdout).trim(), "0", "the shim's child is gone");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A program found as a `.cmd` goes through cmd.exe: the shell line holds `&&` and `>` and must
    /// reach it whole, or be refused with words.
    #[cfg(windows)]
    #[test]
    fn a_cmd_script_gets_the_shell_line_whole() {
        let dir = scratch("cmdline");
        fake(&dir, "echo %*>\"%~dp0args.txt\"", "");
        let path = std::env::join_paths(std::iter::once(dir.clone()).chain(std::env::split_paths(&std::env::var_os("PATH").unwrap()))).unwrap();
        let words = argv(&place(&[], ""), &Action::Shell { shell: String::new() }, Some(&target("web"))).unwrap();
        let done = run_here(words, Duration::from_secs(10), Some(&path), &Default::default()).map_err(|_| "failed").unwrap();
        assert_eq!(done.code, 0);
        let got = std::fs::read_to_string(dir.join("args.txt")).unwrap();
        assert_eq!(got.trim(), "exec -it web sh -c \"command -v bash >/dev/null 2>&1 && exec bash || exec sh\"");
        assert!(!dir.join("bash").exists() && !dir.join("null").exists(), "nothing was redirected or run");
        // a word cmd.exe would take as its own is refused, with words, and nothing runs
        for bad in ["a&b", "a|b", "a>b", "50%", "say \"hi\"", "x\ny"] {
            let mut w = v(&["docker", "exec"]);
            w.push(bad.to_string());
            let before = dir.join("args.txt").metadata().unwrap().modified().unwrap();
            let e = match run_here(w, Duration::from_secs(10), Some(&path), &Default::default()) {
                Err(Fail::Start(e)) => e,
                _ => panic!("{bad:?} was not refused"),
            };
            assert!(e.contains(".cmd script") && !e.contains('\n'), "{e:?}");
            assert_eq!(dir.join("args.txt").metadata().unwrap().modified().unwrap(), before);
        }
        // one with a space is quoted whole, `&` inside it harmless
        let w = v(&["docker", "exec", "a & b"]);
        run_here(w, Duration::from_secs(10), Some(&path), &Default::default()).map_err(|_| "failed").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("args.txt")).unwrap().trim(), "exec \"a & b\"");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Output is bounded and a program's output is read whole in between.
    #[tokio::test(flavor = "multi_thread")]
    async fn what_a_program_prints_is_read_whole() {
        let dir = scratch("whole");
        let f = fake(&dir, "echo out\necho err 1>&2\nexit /b 3", "echo out; echo err >&2; exit 3");
        let d = Runner::here().go(v(&[&f.to_string_lossy()])).await.unwrap();
        assert_eq!((String::from_utf8_lossy(&d.out).trim(), String::from_utf8_lossy(&d.err).trim(), d.code), ("out", "err", 3));
        let e = Runner::here().run(v(&[&f.to_string_lossy()])).await.unwrap_err();
        assert_eq!(e, "err");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// On a server (the in-process one of `ssh::tests`): every word quoted, the program missing there
    /// told with the PATH note, a slow one given up on at the limit, closing ends it all.
    #[tokio::test(flavor = "multi_thread")]
    async fn on_a_server_every_word_is_quoted_and_a_missing_program_is_named() {
        let _home = crate::ssh::tests::test_home();
        let port = crate::ssh::tests::echo_server(russh::Preferred::DEFAULT).await;
        let target = crate::config::Endpoint { host: "127.0.0.1".into(), port, user: "tester".into(), ..Default::default() };
        let ssh = Ssh { target, ..Default::default() };
        let runner = Runner::on(ssh.clone(), crate::ssh::tests::yes_prompter()).with_limit(Duration::from_secs(1));
        let (out, err) = runner.run(v(&["docker", "ps", "a b", "it's"])).await.unwrap();
        assert_eq!(String::from_utf8_lossy(&out), r#"ran: exec 'docker' 'ps' 'a b' 'it'\''s'"#);
        assert_eq!(err, b"warn");
        let e = runner.run(v(&["fail"])).await.unwrap_err();
        assert_eq!(e, "warn", "its own words");
        let e = runner.run(v(&["gone", "ps"])).await.unwrap_err();
        assert!(e.contains("gone isn't installed or isn't on the PATH of 127.0.0.1") && e.contains("/usr/local/bin"), "{e}");
        let t = std::time::Instant::now();
        let e = runner.run(v(&["sleep"])).await.unwrap_err();
        assert!(e.contains("took longer than 1 seconds") && t.elapsed() < Duration::from_secs(8), "{e}");
        // a place on a server lists through the same connection: the words reach it quoted
        let tab = PlaceTab::new(place(&[], ""), runner);
        let e = tab.list().await.unwrap_err();
        assert!(e.contains("couldn't tell which context docker uses"), "{e}");
        assert!(crate::ssh::tests::execed().iter().any(|l| l == "exec 'docker' 'context' 'show'"), "{:?}", crate::ssh::tests::execed());
        tab.close();
        assert!(tab.list().await.unwrap_err().contains("closed"));
    }

    /// The "File transfer" tab left its question on the screen after it closed: this one takes it away,
    /// and the connection it was making with it.
    #[tokio::test(flavor = "multi_thread")]
    async fn closing_the_tab_takes_its_question_away() {
        let _home = crate::ssh::tests::test_home();
        let port = crate::ssh::tests::echo_server(russh::Preferred::DEFAULT).await;
        let target = crate::config::Endpoint { host: "127.0.0.1".into(), port, user: "tester".into(), ..Default::default() };
        let (prompt, asked) = Prompter::new();
        let runner = Arc::new(Runner::on(Ssh { target, ..Default::default() }, prompt));
        let run = tokio::spawn({
            let runner = runner.clone();
            async move { runner.run(v(&["docker", "ps"])).await }
        });
        // the host key is new: the app asks, and nobody answers
        let question = tokio::task::spawn_blocking(move || {
            let q = asked.recv_timeout(Duration::from_secs(10)).unwrap();
            assert_eq!(q.title, "Unknown host key");
            q
        })
        .await
        .unwrap();
        assert!(!question.reply.is_closed(), "still waiting for the person");
        runner.close();
        assert_eq!(run.await.unwrap().unwrap_err(), "the tab was closed");
        for _ in 0..40 {
            if question.reply.is_closed() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(question.reply.is_closed(), "the question is taken away with the tab");
    }

    #[test]
    fn a_pinned_session_runs_by_its_name() {
        use crate::config::{Pin, PinOpen, Portable};
        let kind = |open, on: &str, via: bool| Kind::Containers {
            engine: Engine::Docker,
            on: on.into(),
            context: "prod".into(),
            namespace: String::new(),
            program: Portable::from("sudo docker"),
            shell: "/bin/ash".into(),
            pin: Some(Pin { name: "web-1".into(), container: String::new(), open }),
            via: via.then(|| Box::new(Ssh::default())),
        };
        let (w, server, looked) = pinned(&kind(PinOpen::Shell, "", false)).unwrap();
        assert_eq!(w, v(&["sudo", "docker", "--context", "prod", "exec", "-it", "web-1", "/bin/ash"]));
        assert!(server.is_none());
        assert_eq!(looked, "sudo");
        let (w, server, _) = pinned(&kind(PinOpen::Logs, "abc", true)).unwrap();
        assert_eq!(w, v(&["sudo", "docker", "--context", "prod", "logs", "-f", "--tail", "500", "web-1"]));
        assert!(server.is_some());
        // a server that isn't there is said
        let e = pinned(&kind(PinOpen::Shell, "abc", false)).err().unwrap();
        assert!(e.contains("isn't in this workspace"), "{e}");
    }

    #[test]
    fn what_the_question_to_the_person_hides_is_written_out_here_too() {
        // A no-break space and a soft hyphen pass for a space or nothing: the shared rule names them.
        assert_eq!(shown("a\u{a0}b\u{ad}c\u{202e}d\n", false), "a\\u{a0}b\\u{ad}c\\u{202e}d\\n");
        assert_eq!(shown("a\r\nb\tc", true), "a\nb\tc");
    }

    fn pin_kind(name: &str, open: crate::config::PinOpen) -> Kind {
        Kind::Containers {
            engine: Engine::Docker,
            on: String::new(),
            context: String::new(),
            namespace: String::new(),
            program: Default::default(),
            shell: String::new(),
            pin: Some(crate::config::Pin { name: name.into(), container: String::new(), open }),
            via: None,
        }
    }

    /// A pinned container that isn't there: the program's own "No such container" becomes one
    /// plain sentence naming the container and where, and nothing retries by itself.
    #[test]
    fn a_container_that_isnt_there_is_said_so() {
        use crate::config::PinOpen;
        let pin = pin_of(&pin_kind("api", PinOpen::Shell)).unwrap();
        assert_eq!(pin.place, "this computer");
        for printed in ["Error response from daemon: No such container: api", "Error: no container with name or ID \"api\" found: no such container"] {
            let e = ending(&pin, true, Some(1), printed);
            assert_eq!(e.said, "There is no container named api on this computer.", "{printed}");
            assert!(e.refused && !e.ended, "a retry on its own wouldn't help");
        }
        // a container that is there but stopped: Docker's own words stay, nothing is added
        let e = ending(&pin, true, Some(1), "Error response from daemon: container 5f2 is not running");
        assert!(e.said.is_empty() && !e.refused && !e.ended);
        // the words alone aren't enough: the shell that ended with 0 printed them in its own session
        assert!(ending(&pin, false, None, "No such container: api").said.is_empty());
        // a program of the session's own that failed for another reason
        assert!(ending(&pin, true, Some(127), "docker: command not found").said.is_empty());
        // a message about another container, the words inside a longer run, or another code: Docker's words stand alone
        for (code, printed) in [
            (Some(1), "Error response from daemon: No such container: other"),
            (Some(1), "Error response from daemon: No such container: api-2"),
            (Some(1), "root@x:/# echo 'No such container: api'\nNo such container: api\nroot@x:/# exit"),
            (Some(1), "Error response from daemon: No such container: api\nmore"),
            (Some(2), "Error response from daemon: No such container: api"),
            (None, "Error response from daemon: No such container: api"),
        ] {
            let e = ending(&pin, true, code, printed);
            assert!(e.said.is_empty() && !e.refused, "{code:?} {printed:?}");
        }
    }

    /// Logs end when the container stops, which is no "exit" of the person's: the tab stays to be read.
    #[test]
    fn logs_that_end_keep_their_tab() {
        use crate::config::PinOpen;
        let logs = pin_of(&pin_kind("api", PinOpen::Logs)).unwrap();
        let e = ending(&logs, false, None, "last line");
        assert_eq!(e.said, "The logs of api on this computer ended.");
        assert!(!e.ended && !e.refused);
        let shell = pin_of(&pin_kind("api", PinOpen::Shell)).unwrap();
        let e = ending(&shell, false, None, "bye");
        assert!(e.said.is_empty() && e.ended, "exit in a shell closes its tab, as a shell's does");
        let mut place = pin_kind("x", PinOpen::Shell);
        if let Kind::Containers { pin, .. } = &mut place {
            *pin = None;
        }
        assert!(pin_of(&place).is_none(), "a place has no such end");
    }
}
