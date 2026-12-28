//! Fork addition: read connection settings afresh, without importing them into the session store.

use anyhow::{Context, Result, bail};
use serde::Serialize;
use crate::config::Endpoint;
use russh::keys::PublicKey;

#[derive(Default)]
struct Block {

    names: Vec<String>,
    host: Option<String>,
    user: Option<String>,
    port: Option<String>,
    agent: Option<String>,
    keys: Vec<String>,
    only: Option<String>,

}

#[derive(Default)]
pub struct Config(Vec<Block>);

#[derive(Serialize)]
pub struct Entry {

    alias: String,
    aliases: Vec<String>,
    users: Vec<String>,

}

// Quoted paths can contain spaces and '#'. Ignore trailing comments outside quotes.
fn words(line: &str) -> Vec<String> {

    let mut result = Vec::new();
    let mut part = String::new();
    let mut quoted = false;
    let mut chars = line.chars().peekable();

    while let Some(c) = chars.next() {

        match c {

            '"' => quoted = !quoted,
            '#' if !quoted && part.is_empty() => break,
            '\\' if chars.peek().is_some_and(|c| c.is_whitespace() || *c == '"') => part.push(chars.next().unwrap()),

            c if !quoted && c.is_whitespace() => {

                if !part.is_empty() {

                    result.push(std::mem::take(&mut part));

                }

            }

            c => part.push(c),

        }

    }

    if !part.is_empty() {

        result.push(part);

    }

    result

}

impl Config {

    pub fn read() -> Result<Self> {

        let path = crate::paths::expand("~/.ssh/config");

        match std::fs::read_to_string(&path) {

            Ok(text) => Ok(Self::parse(&text)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e).with_context(|| format!("Reading {}", path.display())),

        }

    }

    pub(crate) fn parse(text: &str) -> Self {

        let mut blocks = vec![Block::default()];
        let mut active = true;

        for line in text.lines().map(str::trim) {

            let Some((keyword, rest)) = line.split_once(|c: char| c.is_whitespace() || c == '=') else { continue };
            let args = words(rest.trim_start_matches(|c: char| c.is_whitespace() || c == '='));
            let Some(value) = args.first() else { continue };
            let block = blocks.last_mut().unwrap();

            match keyword.to_ascii_lowercase().as_str() {

                "host" => {

                    active = true;
                    blocks.push(Block { names: args, ..Default::default() });

                }

                "match" => active = false,
                _ if !active => continue,
                "hostname" if block.host.is_none() => block.host = Some(value.clone()),
                "user" => block.user = Some(value.clone()),
                "port" => block.port = Some(value.clone()),
                "identityagent" => block.agent = Some(value.clone()),
                "identityfile" => block.keys.push(value.clone()),
                "identitiesonly" => block.only = Some(value.clone()),
                _ => continue,

            }

        }

        Self(blocks)

    }

    fn entries(&self) -> Vec<Entry> {

        let mut entries: Vec<Entry> = Vec::new();

        for block in &self.0 {

            let mut names = block.names.iter().filter(|s| !s.contains(['*', '?', '!']));
            let Some(alias) = names.next() else { continue };
            let user = block.user.clone().unwrap_or_default();

            let item = match entries.iter_mut().find(|e| e.alias.eq_ignore_ascii_case(alias)) {

                Some(existing) => existing,
                None => {

                    entries.push(Entry { alias: alias.clone(), aliases: Vec::new(), users: Vec::new() });
                    entries.last_mut().unwrap()

                }

            };

            if !item.users.contains(&user) {

                item.users.push(user);

            }

            for name in names {

                if !name.eq_ignore_ascii_case(alias) && !item.aliases.iter().any(|a| a.eq_ignore_ascii_case(name)) {

                    item.aliases.push(name.clone());

                }

            }

        }

        entries

    }

    fn select(&self, alias: &str, user: &str) -> Result<Option<&Block>> {

        let mut found = false;

        for block in &self.0 {

            if !block.names.iter().any(|name| name.eq_ignore_ascii_case(alias)) {

                continue;

            }

            found = true;

            if user.is_empty() || block.user.as_deref() == Some(user) {

                return Ok(Some(block));

            }

        }

        if found {

            if let Some(block) = self.0.iter().find(|b| b.user.is_none() && b.names.iter().any(|n| n.eq_ignore_ascii_case(alias))) {

                return Ok(Some(block));

            }

            bail!("No matching User {user} for Host {alias} in ~/.ssh/config");

        }

        Ok(None)

    }

}

#[tauri::command]
pub async fn ssh_config_entries() -> Result<Vec<Entry>, String> {

    Config::read().map(|config| config.entries()).map_err(|e| format!("{e:#}"))

}

#[derive(Default)]
pub struct Auth {

    pub agent: Option<String>,
    pub keys: Vec<String>,
    pub only: bool,

}

impl Config {

    // A Host * block supplies defaults. Never merge identities across two concrete login blocks.
    pub fn resolve(&self, source: &Endpoint) -> Result<(Endpoint, Auth)> {

        let mut endpoint = source.clone();
        let mut auth = Auth::default();
        let Some(selected) = self.select(&source.host, &source.user)? else {

            if source.from_config {

                bail!("Host {} is no longer in ~/.ssh/config", source.host);

            }

            return Ok((endpoint, auth));

        };

        let mut only = None;
        let mut port = None;
        let mut hostname = None;

        for block in std::iter::once(selected).chain(self.0.iter().filter(|b| b.names.is_empty() || (b.names.len() == 1 && b.names[0] == "*"))) {

            hostname = hostname.or(block.host.as_deref());
            port = port.or(block.port.as_deref());

            if endpoint.user.is_empty() {

                endpoint.user = block.user.clone().unwrap_or_default();

            }

            auth.agent = auth.agent.or_else(|| block.agent.clone());
            auth.keys.extend(block.keys.iter().cloned());
            only = only.or(block.only.as_deref());

        }

        if let Some(name) = hostname {

            endpoint.host = name.replace("%h", &source.host);

        }

        if let Some(value) = port {

            endpoint.port = value.parse().with_context(|| format!("Invalid Port for {}", source.host))?;

            if endpoint.port == 0 {

                bail!("Invalid Port for {}", source.host);

            }

        }

        auth.only = match only.unwrap_or("no").to_ascii_lowercase().as_str() {

            "yes" => true,
            "no" => false,
            other => bail!("Invalid IdentitiesOnly {other} for {}", source.host),

        };

        Ok((endpoint, auth))

    }

}

impl Auth {

    pub fn public_keys(&self) -> Result<Vec<PublicKey>> {

        let mut keys = Vec::new();

        for name in &self.keys {

            if name.eq_ignore_ascii_case("none") {

                continue;

            }

            // Prefer a public sidecar when IdentityFile names a private key.
            let mut path = crate::paths::expand(name);

            if !name.ends_with(".pub") {

                let sidecar = crate::paths::expand(&format!("{name}.pub"));

                if sidecar.exists() {

                    path = sidecar;

                }

            }

            let text = std::fs::read_to_string(&path).with_context(|| format!("Reading IdentityFile {}", path.display()))?;
            let key = PublicKey::from_openssh(text.trim()).with_context(|| format!("Expected an SSH public key at {}", path.display()))?;
            keys.push(key);

        }

        if self.only && keys.is_empty() {

            bail!("IdentitiesOnly yes requires an IdentityFile with a public key");

        }

        Ok(keys)

    }

}

#[cfg(test)]
mod tests {

    use super::*;

    const FILE: &str = r#"
Host *
    IdentityAgent "~/.ssh/test agent/agent.sock"
Host web1 web1.example
    HostName 192.0.2.1
    User root
    IdentityFile ~/.ssh/root.pub
    IdentitiesOnly yes
Host web1 web1.example
    HostName 192.0.2.2
    user deploy
    Port=2222
    IdentityFile "~/.ssh/a key.pub" # comment
    IdentitiesOnly YES
"#;

    #[test]
    fn login_blocks_stay_separate() {

        let config = Config::parse(FILE);
        let mut ep = Endpoint { host: "web1".into(), ..Default::default() };
        let (first, auth) = config.resolve(&ep).unwrap();
        assert_eq!(first.user, "root");
        assert_eq!(first.host, "192.0.2.1");
        assert_eq!(auth.keys, ["~/.ssh/root.pub"]);
        ep.user = "deploy".into();
        let (second, auth) = config.resolve(&ep).unwrap();
        assert_eq!(second.host, "192.0.2.2");
        assert_eq!(second.port, 2222);
        assert!(auth.only);
        assert_eq!(auth.agent.as_deref(), Some("~/.ssh/test agent/agent.sock"));
        assert_eq!(auth.keys, ["~/.ssh/a key.pub"]);
        assert_eq!(ep.host, "web1");
        ep.user = "missing".into();
        assert!(config.resolve(&ep).is_err());

    }

    #[test]
    fn first_hostname_wins_within_each_login_block() {

        let config = Config::parse(r#"
Host web1
    User admin
    HostName 192.0.2.1
    HostName 2001:db8::1
Host web1
    User deploy
    HostName 2001:db8::1
    HostName 192.0.2.1
"#);
        let mut ep = Endpoint { host: "web1".into(), ..Default::default() };
        assert_eq!(config.resolve(&ep).unwrap().0.host, "192.0.2.1");
        ep.user = "deploy".into();
        assert_eq!(config.resolve(&ep).unwrap().0.host, "2001:db8::1");

    }

    #[test]
    fn sidebar_groups_aliases_and_follows_changes() {

        let config = Config::parse(FILE);
        let entries = config.entries();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].alias, "web1");
        assert_eq!(entries[0].aliases, ["web1.example"]);
        assert_eq!(entries[0].users, ["root", "deploy"]);
        let ep = Endpoint { host: entries[0].aliases[0].clone(), from_config: true, ..Default::default() };
        let changed = Config::parse(&FILE.replace("192.0.2.1", "192.0.2.9"));
        assert_eq!(changed.resolve(&ep).unwrap().0.host, "192.0.2.9");
        assert!(Config::default().resolve(&ep).is_err());

    }

}
