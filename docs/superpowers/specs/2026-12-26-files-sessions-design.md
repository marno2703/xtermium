# Files sessions: SFTP, S3 and FTP in a tab of their own

Status: approved by the owner, 2026-12-26.

## Why

Today files are reached only from the panel beside an SSH, RDP or VNC tab. A sysadmin also has
places with files and no terminal: an SFTP-only account, a bucket, an old FTP server. Those need a
second program now. A session type for them keeps that work in xtermium, saved, organised and
synced like every other session.

## Goals

- A new session type, **Files**, whose tab is a file manager in two columns: this computer on the
  left, the server on the right (the owner's choice, 2026-12-26).
- Three ways to reach the server: **SFTP**, **S3** (AWS and anything that speaks its API: R2,
  MinIO, Garage) and **FTP** (with TLS, or plain).
- Everything the file panel does today works there: browse, upload, download, copy, move, rename,
  delete, new folder, drag and drop, the Transfers list with Stop, Edit in an editor tab.
- Assistants and scripts reach a Files tab with the tools they already have (`files`, `upload`,
  `download`, `file_read`, `file_write`, `file_manage`), under the session's rule for assistants.

Not in this version: syncing two folders, comparing folders, bookmarks, bandwidth limits, resuming
a transfer that was stopped, S3 versions, storage classes, bucket policies and presigned links,
FTP in active mode, WebDAV, SCP. The panel beside SSH, RDP and VNC tabs stays one column.

It has failed if a stopped or failed transfer loses a file that was there, if a secret key is
shown to a tool or written to a log, or if plain FTP sends a password without the person having
been told it is unencrypted.

## Approaches

| | Trade-off |
|---|---|
| **A. A third and fourth backend in `files.rs`, and "this computer" as a backend too (chosen)** | Every job, clash question, Stop and tool works for the new places without being written again. `Fs` and the copy code learn what a bucket can't do |
| B. A separate file manager for Files tabs | Free of the panel's shape, but two copies of copy, move, delete, clash and Stop to keep right |
| C. Mount the place as a drive (rclone, WinFsp) | Nothing to build in the panel; needs other programs installed, differs on each system, and a tool can't be told what it may do there |

A is chosen because the dangerous parts (a replace that keeps the old file, a move that deletes
only after the copy is whole, links never walked through) exist once and are tested once.

## The session

`Kind::Files`, with `how`: `sftp`, `s3` or `ftp`.

| Field | For | |
|---|---|---|
| `host`, `port`, `user`, `key`, `jump`, `credential` | SFTP | as an SSH session's: agent, key file, password, one-time codes, a jump host, a shared login and its gateway |
| `endpoint` | S3 | empty for AWS; else the server's address, `https://…` |
| `region` | S3 | `us-east-1` when empty |
| `bucket` | S3 | empty lists the buckets the key may see |
| `path_style` | S3 | on for an endpoint of your own (MinIO, Garage), off for AWS and R2 |
| `user`, `credential` | S3 | the access key id in `user`, its secret key asked for and remembered like a password; or a shared login, whose user is the access key id and whose password is the secret key. `~/.aws` and `AWS_*` variables are not read in this version |
| `host`, `port`, `user`, `credential` | FTP | port 21 |
| `tls` | FTP | `explicit` (the default), `implicit`, or `none` |
| `start` | all | the folder the right column opens in |
| `local` | all | the folder the left column opens in, one value or one per system (`Portable`) |

- Passwords and secret keys are never in the session: they come from the shared login, a remembered
  login (`logins.xtm`), or a prompt with Remember, as an SSH session's do.
- The session syncs, exports and imports like any other. `clean.rs` cleans it. A build from
  before this type keeps the sessions it can read and may drop these when it next saves.
- What a rule for assistants holds for (`agent_guard`): the host and port, and for S3 the endpoint
  with the bucket, so one bucket set to Read only doesn't close every other bucket of the same
  provider.
- The command palette connects without saving: `sftp://user@host`, `ftp://host`, `s3://bucket`
  (which asks for the access key id and the secret key).

## The tab

```
┌ This computer ────────────────────┬ files on web1 (SFTP) ──────────────┐
│ ↑ ⟳ +  C:\Users\sotiris\site      │ ↑ ⟳ +  /var/www/site               │
│ assets/                           │ assets/                            │
│ index.html        4 KB   12:01    │ index.html        4 KB   yesterday │
│ deploy.sh         1 KB   11:40    │                                    │
├───────────────────────────────────┴────────────────────────────────────┤
│ Transfers   index.html: 2.1 MB of 9 MB  ■                Clear finished│
└────────────────────────────────────────────────────────────────────────┘
```

- Each column is today's list (`Files.svelte`'s rows, keys, menu and picking), with its own path
  field. The Transfers list is one, under both.
- Drag between the columns, or Cut, Copy and Paste, to upload and download. `F5`, or a button
  between the columns, copies what is picked to the other side. Enter on a file in the right
  column downloads it into the folder the left one shows, not into Downloads.
- The left column lists drives on Windows above `C:\`.
- A Files tab behaves like other tabs: panes, duplicate, reopened with your tabs, moved to its own
  window. It has no terminal, so broadcast, find and logging don't apply.
- Plain FTP says so in the column's head, in the warning colour, as a VNC tab says it is
  unencrypted.
- Terminal Co-op: not shared in this version.

## Backends

`Fs` gains `S3`, `Ftp` and `Local`. `Side::Local` goes away: a copy is between two `Fs`.

- **Local.** `std::fs` and `tokio::fs`. A delete in the left column goes to the system's bin (the
  owner's choice, 2026-12-26), through the `trash` crate, a second new dependency. Its question
  says "to the bin", not "This can't be undone". Where the system has no bin for that place (a
  network drive, some Linux mounts) the delete is refused with a message; nothing is deleted for
  good from the left column. A move out of the left column deletes the originals only once the copy
  is whole, as on a server, and those go to the bin too.
- **SFTP.** `Browser::sftp_alone`, which VNC tabs use today, with the session's own endpoint.
- **S3.** Signed requests (SigV4) over the `reqwest` the app has, lists read with `roxmltree`: no
  new dependency. Folders are prefixes ending in `/`; an empty folder is a zero-byte object of that
  name. Rename and move are a copy on the server and a delete, a folder's one object at a time.
  Uploads over 16 MB go in parts, and a stopped or failed one is aborted so no parts are left to
  pay for. There are no permissions, owners or links. A list is fetched 1,000 names at a time, as
  the panel scrolls.
- **FTP.** `suppaftp` 11 with its `tokio-rustls-ring` feature, the one new dependency (it uses the
  `rustls` and `ring` the app has). Passive mode. Lists by `MLSD`, falling back to `LIST`. A
  server's certificate is checked against the system's roots; one that isn't trusted is asked about
  and remembered by its fingerprint, as an RDP server's is. One connection: a transfer runs while
  the list waits. A server that refuses TLS when the session asks for it fails with a message;
  nothing falls back by itself. A session set to `none`, and `ftp://` from the palette, ask before
  the password is sent the first time ("This server takes your password unencrypted"), and the
  answer is remembered for that host.

What a backend can't do is refused with a plain message, and its menu item is off: no links on S3,
no permissions on FTP and S3.

## Rules that hold

- A replace on S3 is atomic on the server: stopped or failed, the old object stays. On FTP it is
  written straight over the old file, so the panel asks before a stop, as it does on SMB.
- Downloads go to a `.part` file renamed at the end (`Fs::fetch`), now for a folder's files too.
- Nothing follows a link out of the folder it was asked for, on either side.
- The secret key signs requests in the backend and never crosses to the page.
- Assistants' tools work on the right column only. This computer's files stay out of their reach
  through a Files tab.

## Tests

- `Fs::Local` against a scratch folder, and S3 and FTP against servers in containers (MinIO, a
  plain `vsftpd`), ignored by default like `smb_live`.
- SigV4 against AWS's published test vectors.
- The existing copy, move, delete and Stop tests run for each backend through one shared set.

## Calls made after the builder's review (2026-12-26)

Mine, for the owner to overrule: where S3 keys come from, the bucket as part of a rule's place,
what a refused or absent TLS does, and tools kept to the right column.

## Left to the builder

The order to build in (suggested: Local and two columns with SFTP, then S3, then FTP, each a pull
request), how the two columns share one Svelte component, and the session editor's layout.
