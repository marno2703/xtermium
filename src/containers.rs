//! Container sessions, the pure part: the command line of every action, and what a program's
//! output says. Nothing here starts a program (the runner does, `docs/superpowers/specs/
//! 2026-12-26-containers-design.md`).
#![allow(dead_code)] // the runner and the tab that use these come in the next tasks

use crate::config::Engine;
use serde::Serialize;

pub struct Place {
    pub engine: Engine,
    pub program: Vec<String>,
    pub context: String,
    pub namespace: String,
}

pub enum Action {
    List,
    Shell { shell: String },
    Logs,
    Start,
    Stop,
    Restart,
    Details,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Container,
    Service,
    Task,
    Pod,
}

pub struct Target {
    pub kind: ItemKind,
    pub name: String,
    pub container: String,
    pub namespace: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Item {
    pub kind: ItemKind,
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

/// Docker's context names: `[A-Za-z0-9][A-Za-z0-9_.+-]*`, so never an option.
fn context(c: &str) -> Result<(), String> {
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
    if out[0].starts_with('-') || out.iter().any(|w| w.chars().any(char::is_control)) {
        return Err(format!("the program \"{}\" can't be used", shown(&cut(&out.join(" "), 64), false)));
    }
    if !place.context.is_empty() {
        context(&place.context)?;
        out.extend(["--context".into(), place.context.clone()]);
    }
    let words = |rest: &[&str]| rest.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    if matches!(action, Action::List) {
        out.extend(words(&["ps", "-a", "--no-trunc", "--format", "json"]));
        return Ok(out);
    }
    let t = target.ok_or("no container was chosen")?;
    if t.kind != ItemKind::Container {
        return Err("not yet".into()); // Swarm services and tasks come with Podman and Swarm
    }
    let name = named(&t.name)?;
    match action {
        Action::List => unreachable!(),
        Action::Shell { shell } => {
            out.extend(words(&["exec", "-it", name]));
            out.extend(shell_words(shell)?);
        }
        Action::Logs => out.extend(words(&["logs", "-f", "--tail", "500", name])),
        Action::Start => out.extend(words(&["start", name])),
        Action::Stop => out.extend(words(&["stop", name])),
        Action::Restart => out.extend(words(&["restart", name])),
        Action::Details => out.extend(words(&["inspect", name])),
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

/// `s` with what doesn't show written out (`\n`, `\u{1b}`, a right-to-left override); `lines`
/// keeps line breaks and tabs, for a program's own words.
fn shown(s: &str, lines: bool) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        let hidden =
            c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}');
        match c {
            '\n' | '\t' if lines => o.push(c),
            '\r' if lines => {}
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            c if hidden => o.push_str(&format!("\\u{{{:x}}}", c as u32)),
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

/// What a program's list says; `out` is its standard output, `err` its standard error.
/// - Nothing on either is an empty list.
/// - Words on `err` beside a good list are a warning and ignored; beside nothing, or beside
///   lines that aren't containers, they are the answer (the program's own words, as the error).
/// - A line that isn't a container is never dropped: it makes the whole answer an error naming
///   the line, so a list is never shown with a hole in it.
/// - More than 4 MiB of output isn't read.
pub fn read(engine: Engine, out: &[u8], err: &[u8]) -> Result<Vec<Item>, String> {
    if engine != Engine::Docker {
        return Err("not yet".into());
    }
    let said = || cut(&shown(String::from_utf8_lossy(err).trim(), true), MAX_SAID);
    if out.len() > MAX_OUT {
        return Err("docker answered with a list too long to read (over 4 MiB)".into());
    }
    let text = String::from_utf8_lossy(out);
    let mut items = vec![];
    let mut bad: Option<(usize, &str)> = None;
    for (n, l) in text.lines().enumerate().map(|(n, l)| (n + 1, l.trim())).filter(|(_, l)| !l.is_empty()) {
        match serde_json::from_str::<serde_json::Value>(l).ok().as_ref().and_then(container) {
            Some(i) => items.push(i),
            None => bad = bad.or(Some((n, l))),
        }
    }
    let err_words = !err.iter().all(u8::is_ascii_whitespace);
    match bad {
        None if items.is_empty() && err_words => Err(said()),
        None => {
            items.sort_by_key(|i| !i.running); // stable: running first, Docker's order within
            Ok(items)
        }
        Some(_) if err_words => Err(said()),
        Some((_, l)) if items.is_empty() => {
            Err(format!("docker answered with something that isn't a list: {}", shown(&cut(l, 200), false)))
        }
        Some((n, l)) => Err(format!("line {n} of docker's list isn't a container: {}", shown(&cut(l, 200), false))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        Target { kind: ItemKind::Container, name: name.into(), container: String::new(), namespace: String::new() }
    }

    fn v(words: &[&str]) -> Vec<String> {
        words.iter().map(|s| s.to_string()).collect()
    }

    fn line(p: &Place, a: &Action, t: Option<&Target>) -> Vec<String> {
        argv(p, a, t).unwrap()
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
            assert_eq!(line(&p, &Action::Details, Some(&t)), with(&["inspect", "web-1"]));
        }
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
        // a program of the session is never an option of its own
        assert!(argv(&place(&["-H", "x"], ""), &Action::List, None).is_err());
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
        let items = read(Engine::Docker, PS, b"").unwrap();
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
            read(Engine::Docker, l.as_bytes(), b"").unwrap().remove(0).ports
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
        let items = read(Engine::Docker, l.as_bytes(), b"").unwrap();
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|i| !i.actionable()));
        assert_eq!(items[0].name, "web; rm -rf /");
        assert_eq!(items[1].name, r"a\nb\u{1b}[31m", "control characters are written out");
    }

    #[test]
    fn what_isnt_json_is_said() {
        let down = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n";
        assert_eq!(read(Engine::Docker, b"", down.as_bytes()), Err(down.trim().to_string()));
        let table = "CONTAINER ID   IMAGE   COMMAND\nabc   nginx   \"x\"\n";
        let e = read(Engine::Docker, table.as_bytes(), b"").unwrap_err();
        assert!(e.starts_with("docker answered with something that isn't a list: CONTAINER ID"), "{e}");
        // the program's own words win when it said something
        assert_eq!(read(Engine::Docker, table.as_bytes(), b"permission denied").unwrap_err(), "permission denied");
        // never emptied to "no containers"
        assert!(read(Engine::Docker, b"", b"warning: x").is_err());
        assert!(read(Engine::Docker, b"[]", b"").is_err(), "a JSON array is not Docker's lines");
        // control characters in what a program said are written out
        let e = read(Engine::Docker, b"", b"denied\x1b[2J").unwrap_err();
        assert!(!e.contains('\u{1b}'), "{e:?}");
    }

    #[test]
    fn an_empty_list_is_an_empty_list() {
        assert_eq!(read(Engine::Docker, b"", b""), Ok(vec![]));
        assert_eq!(read(Engine::Docker, b"\n\n", b"  \n"), Ok(vec![]));
    }

    #[test]
    fn a_warning_beside_a_good_list_is_not_an_error() {
        let items = read(Engine::Docker, PS, b"WARNING: Plugin x is not valid\n").unwrap();
        assert_eq!(items.len(), 3);
    }

    #[test]
    fn a_line_that_is_not_a_container_is_never_dropped() {
        let good = r#"{"Names":"a","State":"running"}"#;
        // JSON that is not a container, alone and among good lines
        for bad in ["42", r#"{"Foo":1}"#, r#"["a"]"#, "null", r#"{"Names":""}"#, "not json {"] {
            let alone = read(Engine::Docker, bad.as_bytes(), b"").unwrap_err();
            assert!(alone.contains("isn't a list") && alone.contains(bad), "{alone}");
            let mixed = format!("{good}\n{bad}\n{good}");
            let e = read(Engine::Docker, mixed.as_bytes(), b"").unwrap_err();
            assert!(e.contains("line 2") && e.contains(bad), "{e}");
        }
        // unknown fields are ignored, missing ones tolerated
        let items = read(Engine::Docker, br#"{"Names":"a","Zzz":[1,2],"Ports":null}"#, b"").unwrap();
        assert_eq!((items[0].image.as_str(), items[0].state.as_str(), items[0].running), ("", "", false));
        // the first of several names
        let items = read(Engine::Docker, br#"{"Names":"a,b/a","State":"running","Status":"Up 1 hour"}"#, b"").unwrap();
        assert_eq!(items[0].name, "a");
        // CRLF lines
        assert_eq!(read(Engine::Docker, format!("{good}\r\n{good}\r\n").as_bytes(), b"").unwrap().len(), 2);
    }

    #[test]
    fn output_is_bounded() {
        let big = vec![b'x'; MAX_OUT + 1];
        let e = read(Engine::Docker, &big, b"").unwrap_err();
        assert!(e.contains("too long"), "{e}");
        let long = "e".repeat(100_000);
        let e = read(Engine::Docker, b"", long.as_bytes()).unwrap_err();
        assert!(e.chars().count() < 2100, "{}", e.len());
        let line = format!(r#"{{"Names":"a","Image":"{}"}}"#, "i".repeat(100_000));
        let items = read(Engine::Docker, line.as_bytes(), b"").unwrap();
        assert!(items[0].image.chars().count() < 600);
    }

    #[test]
    fn the_other_engines_come_later() {
        for e in [Engine::Podman, Engine::Kubernetes] {
            let mut p = place(&[], "");
            p.engine = e;
            assert_eq!(argv(&p, &Action::List, None), Err("not yet".into()));
            assert_eq!(read(e, b"", b""), Err("not yet".into()));
        }
    }
}
