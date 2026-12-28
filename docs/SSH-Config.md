# SSH Config

Open **SSH Config** in the sidebar to connect to a host from `~/.ssh/config`. The app uses its built-in SSH client. You do not need to import the file or start a local shell.

## Open a session or save a shortcut

1. Expand **SSH Config**. A host with one login has a single row. Expand a host with multiple logins to see its users.
2. Double-click a host or user to connect. If single-click opening is enabled, click once.
3. To keep a shortcut, drag the host or user onto a folder in the saved sessions tree. You can also drop it next to a saved session. The source stays in **SSH Config**.
4. Rename the saved session, choose a color or set its assistant permissions as usual. The alias and user identify the login. Changes to the server address or key belong in the SSH file.
5. For a group, open the desired tabs and save a layout. Opening that layout connects the sessions again with the current configuration.

The sidebar sorts hosts and the users under each host alphabetically, ignoring case and treating numbers naturally (`web2` comes before `web10`). Connections still use the order of the blocks in `~/.ssh/config`.

The sidebar refreshes when you expand the section or bring the window back into focus. Each new SSH connection reads the file again, including reconnects. An open connection keeps its original destination. The SFTP panel on an SSH tab uses that connection.

## Use two logins on one server

```sshconfig
Host *
    IdentityAgent ~/.ssh/agent.sock

Host web1 web1.example.org
    HostName 192.0.2.10
    User admin
    IdentityFile ~/.ssh/web1_admin.pub
    IdentitiesOnly yes

Host web1 web1.example.org
    HostName 192.0.2.10
    User deploy
    IdentityFile ~/.ssh/web1_deploy.pub
    IdentitiesOnly yes
```

The sidebar shows only the first literal name on each `Host` line. Searching for **web1.example.org** also finds **web1**. Both names work when connecting. Under **web1**, choosing **deploy** selects the second block. The agent signs with the key matching `web1_deploy.pub`. The first block's key is excluded.

For a manually created SSH session, enter `web1` in **Host**. Leave **User** empty to use the first matching block, here **admin**. Specify a user to select the first block with that user. A block without a User can supply connection settings for a manually entered login. If no block applies to the selected user, the connection stops.

If a block contains several `HostName` lines, the first active one sets the destination. To switch addresses, move the desired line to the top of the block and reconnect. The app does not retry the other lines if the connection fails.

This selection rule is specific to the fork. It keeps different users' identity lists separate. Host names are compared without regard to case. User names are case-sensitive. An ordinary saved address without a matching alias keeps its existing connection settings. A shortcut dragged from the config reports an error if its alias disappears.

## Agent and identity selection

- The selected block takes precedence over global defaults and `Host *`. Use `HostName` for the network destination and `Port` for a nonstandard port.
- On macOS, `IdentityAgent` names a Unix socket. Quoted paths with spaces and a leading `~/` work. Without a configured path, the usual agent environment applies. The app does not change the process-wide socket.
- Use public OpenSSH key files for `IdentityFile`. If you omit the `.pub` suffix, the reader looks for the public companion first. Matching uses public key material, so comments can differ.
- With `IdentitiesOnly yes`, only matching agent identities are offered. An unreadable key, unavailable configured agent or missing required identity stops the connection. Unlock the agent and check the socket and public key paths. A server can still require a second factor after accepting a key.
- Without that restriction, matching identities go first and other identities can follow. Agent forwarding is a separate setting. Leave it off unless needed.
- The existing MCP permissions apply. When checking SSH and SFTP destinations the app considers both the alias and the configured destination and port. Set permissions on saved sessions as usual.

## Scope

This reader handles literal aliases, global defaults, `Host *`, `HostName`, `Port`, `User`, `IdentityAgent`, `IdentityFile` and `IdentitiesOnly`. It does not interpret `Include`, conditional `Match` sections, general host globs, proxy commands or the full OpenSSH syntax. The original import command is still a one-time copy. Use the sidebar for live references.
