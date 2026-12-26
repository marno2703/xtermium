# Files Sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session type, Files, whose tab is a two-column file manager (this computer beside a server) reaching SFTP, S3 and FTP.

**Architecture:** `src/files.rs` keeps one set of jobs (copy, move, delete, clash, Stop) over an `Fs` enum. `Fs` gains `Local`, `S3` and `Ftp`, and `Side` goes away, so an upload or a download is a paste between two `Fs`. Each column is a `files::Browser` with a tab number of its own, so every existing command (`files`, `Cmd::Paste { from }`) works between columns unchanged. The UI's list is lifted out of `Files.svelte` and used by both the panel and the new tab.

**Tech Stack:** Rust on tokio, Tauri 2, Svelte 5. New crates: `suppaftp` 11 (feature `tokio-rustls-ring`) and `trash`. S3 uses the `reqwest`, `ring`, `sha2` and `roxmltree` already in `Cargo.toml`.

**Spec:** `docs/superpowers/specs/2026-12-26-files-sessions-design.md`. Read it and `CLAUDE.md` before any task.

## Global Constraints

- New dependencies: `suppaftp` and `trash` only. Check each on docs.rs before use (Context7 has `/veeso/suppaftp`; it has nothing for `trash`).
- A secret key or password never crosses to the page, never reaches a tool's answer, the activity log or a terminal log.
- A stopped or failed transfer never loses a file that was there, except where the panel asked first (`Transfer::over`, as on SMB).
- Nothing follows a link out of the folder it was asked for, on either side.
- Deletes in the left column go to the system's bin or are refused; never for good.
- Not in this version (don't build): folder sync or compare, bookmarks, bandwidth limits, resume, S3 versions, storage classes, policies, presigned links, active FTP, WebDAV, SCP, Co-op sharing of a Files tab. The panel beside SSH, RDP and VNC tabs stays one column.
- UI text through `_()`, each string through the humanizer skill; spacing on the Fibonacci scale (`ui/lib/scale.test.ts`); controls as wide as their content.
- One pull request per task, branch `feat/files-<topic>` from an up-to-date `main`. Commit inside the branch as the steps say; **merge only on the owner's word**. No version bump.
- Each task ends with `npm run check`, `npm test`, `cargo clippy --all-targets` and `cargo test` clean (`CARGO_TARGET_DIR=target/work`), and its wiki text drafted in `../xtermium.wiki/Usage.md`, pushed once merged.
- Every tool and CLI word stays classified (`every_tool_is_classified`, `tools_stay_small`).

## Review Focus

1. **Names S3 must encode:** a key with a space, `+`, `%`, `é` or `//` lists, downloads, copies and deletes as itself (task 6, `keys_are_encoded_once`).
2. **A link or junction on this computer:** deleting one removes the link, never what it leads to, and a copy doesn't walk through one (task 1, `local_links_are_not_followed`).
3. **A clock that is wrong:** S3 answering `RequestTimeTooSkewed` says "this computer's clock is off by …", not a signature error (task 6, `a_wrong_clock_is_named`).
4. **An FTP server without `MLSD`:** a Unix `LIST` and a Windows (DOS-style) `LIST` both give names, sizes, folders and links (task 7, `both_list_styles_are_read`).
5. **Windows roots:** above `C:\` the left column lists drives; a UNC path (`\\nas\share\x`) and a path longer than 260 characters list and copy (task 1, `windows_roots_and_long_paths`, `#[cfg(windows)]`).

---

### Task 1: This computer as a backend (`Fs::Local`), `Side` removed

**Files:**
- Modify: `src/files.rs`
- Test: `src/files.rs` (`mod tests`)

**Interfaces:**
- Produces: `Fs::Local`; `Fs::join(&self, dir: &str, name: &str) -> String`, `Fs::parent(&self, path: &str) -> String`, `Fs::place(&self, dir: &str, name: &str) -> Result<String, String>` (today's `Side::join`, free `parent` and `Side::place`); `Fs::can(&self, what: Can) -> bool` with `enum Can { Links, Modes, Rename, EmptyFolders }`; `copy_tree(from: &Arc<Fs>, to: &Arc<Fs>, path, target, replace, m)`; `Browser::local(app: AppHandle, tab: u32, start: String) -> Browser`.
- Local paths are the system's own (`C:\Users\x`, `/home/x`). On Windows the path `""` lists the drives as folders.

- [ ] **Step 1: Write the failing tests** `local_lists_and_copies`, `local_links_are_not_followed` and (`#[cfg(windows)]`) `windows_roots_and_long_paths`: in a scratch folder under `crate::config::dir()`, `Fs::Local.list` gives the entries `Entry`-shaped (name, dir, link, size, secs); `copy_tree` from `tree()` (the MemFs fixture) to `Fs::Local` and back gives `COPIED`; a symlink (a junction on Windows) to a folder outside is listed with `link: true`, is left out of a copy, and `walk` never lists what is behind it; `Fs::Local.list("")` on Windows holds `C:`; a file under a 300-character path copies.
- [ ] **Step 2: Run** `cargo test --bin xtermium files::` and see them fail to compile.
- [ ] **Step 3: Add `Fs::Local`** and its arms in `home` (the home folder), `list`, `mkdir`, `rename`, `stat`, `children`, `real`, `read_into`, `write_from`, `rename_across`, `rename_over`. `delete` returns `Err("not yet")` until task 2. On Windows, paths go through `dunce`/`\\?\` so long ones work.
- [ ] **Step 4: Replace `Side`** by `Arc<Fs>` everywhere (48 uses): `Side::Local` becomes a shared `Fs::Local`, `Side::Remote(fs)` becomes `fs`. `Job::Download` and `Job::Upload` keep their behaviour (Downloads folder, `place_top`) by calling the same `copy_tree` with `Fs::Local` on one end. `Fs::fetch` (the `.part` file) is what a copy to `Fs::Local` uses for every file, so a folder's files get it too.
- [ ] **Step 5: Run** the whole `files::` set: the existing 20 tests pass unchanged in meaning (their `Side::` arguments updated), plus the new ones.
- [ ] **Step 6: Commit** `Files: this computer as a backend of the file panel`.

### Task 2: Local deletes go to the bin

**Files:**
- Modify: `Cargo.toml`, `src/files.rs`, `THIRD-PARTY-NOTICES.txt` (`npm run notices`)
- Test: `src/files.rs`

**Interfaces:**
- Consumes: `Fs::Local`.
- Produces: `Fs::delete` on `Local` moves to the bin; `Fs::bins(&self) -> bool` (true for `Local`), which the UI reads through `Snapshot.bin: bool`.

- [ ] **Step 1: Read the `trash` crate's docs** on docs.rs (functions for deleting one path, its error for "no bin here", its platform features); pin the version found.
- [ ] **Step 2: Write the failing test** `a_local_delete_can_be_put_back`: delete a file and a folder of the scratch tree through `delete_tree`; they are gone from the folder, and the bin holds them (found through the crate's listing where the system offers one, else the test asserts only that the call succeeded and nothing was deleted with `remove_file`). `a_place_without_a_bin_refuses`: a delete whose bin call errors returns `Err` containing "has no bin" and the file is still there (inject the error through a `#[cfg(test)]` switch).
- [ ] **Step 3: Implement.** One bin call per thing the person picked (the top node), not per file inside it; `delete_nodes` on `Local` therefore deletes only node 0.
- [ ] **Step 4: Run** `cargo test --bin xtermium files::`; `npm run notices`.
- [ ] **Step 5: Commit** `Files: deleting on this computer goes to the bin`.

### Task 3: The session type

**Files:**
- Modify: `src/config.rs` (`Kind::Files`), `src/clean.rs`, `src/agent_guard.rs` (`address`, `places`), `src/automation.rs` (kind name `files`), `src/term.rs` and `src/formats/mobaxterm.rs` (the matches that list every kind), `ui/lib/api.ts` (`Kind`, `newKind`, kind names and icon), `ui/lib/SessionEditor.svelte`, `ui/lib/Sidebar.svelte` (`KIND_NAMES`, the hint's lines), `assets/icons/session/` (one duotone icon)
- Test: `src/config.rs`, `src/clean.rs`, `src/agent_guard.rs`

**Interfaces:**
- Produces, in Rust (TS mirrors it, `type: "files"`):

```rust
Files {
    how: FilesHow,                      // sftp | s3 | ftp, serde lowercase
    #[serde(flatten)] target: Endpoint, // host, port, user, key: SFTP and FTP; `user` is S3's access key id
    #[serde(default)] jump: Option<Endpoint>,
    #[serde(default)] credential: String,
    #[serde(default)] endpoint: String, // S3: "" is AWS
    #[serde(default)] region: String,   // S3: "" is us-east-1
    #[serde(default)] bucket: String,
    #[serde(default)] path_style: bool,
    #[serde(default)] tls: FtpTls,      // explicit (default) | implicit | none
    #[serde(default)] start: String,
    #[serde(default)] local: Portable,
}
```

- `Kind::files_place(&self) -> Option<(String, u16)>`: SFTP and FTP `host:port`; S3 the endpoint's host with the bucket in front (`bucket.s3.eu-west-1.amazonaws.com`, or `bucket@host` for a path-style endpoint) and its port.

- [ ] **Step 1: Write the failing tests:** a `Files` session round-trips through TOML with defaults left out; `sanitize` trims and clamps its fields (port 1–65535, `tls` reset for non-FTP); `places` gives two S3 sessions on one endpoint with different buckets different places, and an SFTP `Files` session the same place as an SSH session to that host and port (`a_bucket_is_a_place_of_its_own`).
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement** the kind and every match the compiler names. Session editor: a **How** switch (SFTP, S3, FTP) and the fields of that way only; FTP's `none` shows "Unencrypted: your password and files can be read on the way." in the warning colour.
- [ ] **Step 4: Run** all checks.
- [ ] **Step 5: Commit** `Files sessions: the session type and its settings`.

### Task 4: The tab's backend, over SFTP

**Files:**
- Modify: `src/main.rs` (`Tab`, commands, `generate_handler!`), `src/files.rs`, `src/automation.rs` (`tabs` leaves local columns out; file tools take a Files tab)
- Test: `src/main.rs` or `src/files.rs`, `src/automation.rs`

**Interfaces:**
- Consumes: `Browser::local`, `Browser::sftp_alone`, `Kind::Files`.
- Produces: `Tab::Files(Box<FilesTab>)` with `struct FilesTab { session: Session, files: Option<files::Browser>, local: u32 }` and `Tab::Local(files::Browser)`, a column with a number of its own; commands `files_tab(session: Session) -> Res<FilesTabIds>` (`{ id, local }`) and `files_tab_close(id: u32)`, which closes both; `files_of` resolves both kinds. `Cmd::Download` gains `to: Option<String>` (a folder on this computer; none is Downloads).
- Passwords: the shared login's, else `config::login(<session id>)`, else `Prompter::ask` with Remember, as an SSH tab's.

- [ ] **Step 1: Write the failing tests:** against the in-process SSH server the `ssh::tests` use, `files_tab` for an SFTP session lists its start folder; a `Cmd::Paste { from: local, … }` sent to the remote column uploads, and one sent to the local column with `from: id` downloads into the left folder; `files_tab_close` drops both; the `files` tool on the tab's id lists the server, and on the local column's id answers "no such tab" (`tools_reach_the_server_side_only`).
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.** A Files tab is reopened with the others (`tabs.xtm`) and reconnects when asked (`reconnect`).
- [ ] **Step 4: Run** all checks.
- [ ] **Step 5: Commit** `Files sessions: a tab with two columns' worth of backend, over SFTP`.

### Task 5: The two-column tab

**Files:**
- Create: `ui/lib/FileList.svelte` (one column: tools, path field, rows, keys, menu, picking, drag and drop), `ui/lib/FilesTab.svelte` (two `FileList`s and one Transfers list)
- Modify: `ui/lib/Files.svelte` (uses `FileList`; no behaviour change), `ui/App.svelte` (mounts `FilesTab` for `kind.type === "files"`; tab menu without find, logging, broadcast), `ui/lib/Detached.svelte`
- Test: `ui/lib/pick.test.ts` stays green; visual check

**Interfaces:**
- Consumes: `files_tab`, `files_tab_close`, the `files` command, events `files` and `files-progress` (each column listens for its own number).
- Produces: `FileList` props `{ tab: number; title: string; bin?: boolean; other?: number; onedit?: (path: string) => void }`; `other` is the facing column, for <kbd>F5</kbd> and the copy button.

- [ ] **Step 1: Lift the list** out of `Files.svelte` into `FileList.svelte` with no change in what the panel does; `npm run check`, `npm test`, and a visual check of the SSH panel (rows, menu, picking, a drop from the desktop).
- [ ] **Step 2: Build `FilesTab.svelte`:** left "This computer", right the session's name and way, a button between them and <kbd>F5</kbd> that paste what is picked into the other column's folder; drag between the columns; Enter on a file in the right column downloads into the left folder (`Cmd::Download { to }`). The left column's delete question reads "Move {name} to the bin?" and has no "can't be undone". A plain-FTP column's head says "Unencrypted" in the warning colour.
- [ ] **Step 3: Visual check** in the test build (the recipe in `.claude/skills/xtermium-testing`): against the throwaway SFTP server, upload and download a folder by drag and by <kbd>F5</kbd>, Stop one, replace one, delete one on each side (the left one is in the bin), split the tab into a pane, move it to its own window, at corner radius 0 and 21 and in the light theme, and in Arabic.
- [ ] **Step 4: Run** all checks; draft the wiki's "Files sessions" section.
- [ ] **Step 5: Commit** `Files sessions: the two-column tab`.

### Task 6: S3

**Files:**
- Create: `src/s3.rs` (signing, requests, XML answers)
- Modify: `src/files.rs` (`Fs::S3`), `src/main.rs` (opening one), `src/agent_log.rs` if a new field is kept
- Test: `src/s3.rs`, `src/files.rs`

**Interfaces:**
- Produces: `pub struct S3 { … }` with `S3::new(endpoint: &str, region: &str, bucket: &str, path_style: bool, key_id: String, secret: String) -> Result<S3, String>` and async `buckets`, `list(prefix, after: Option<String>) -> (Vec<Entry>, Option<String>)` (1,000 a call, `delimiter=/`), `head`, `get(key) -> impl AsyncRead`, `put(key, src, size, m)`, `copy(from, to)`, `delete(key)`, `abort(key, upload_id)`; `Cmd::More` asks a column for its next 1,000 and `Snapshot.more: bool` says there are some.
- `Fs::can`: no `Links`, no `Modes`, no `Rename` (a move is `copy` then `delete`, per object), `EmptyFolders` as a zero-byte object named `prefix/`.

- [ ] **Step 1: Write the failing tests:** `sigv4_matches_the_published_vectors` (AWS's documented GET and PUT examples: canonical request, string to sign, signature); `keys_are_encoded_once` (keys `a b`, `a+b`, `a%b`, `é`, `a//b` in the path and in `prefix=`); `a_wrong_clock_is_named` (a 403 body with `RequestTimeTooSkewed` and both times becomes "this computer's clock is off by 17 minutes"); `lists_page_and_fold_prefixes` (two XML pages with `NextContinuationToken`, `CommonPrefixes` as folders); `a_stopped_upload_leaves_no_parts` (a stub server counts `CreateMultipartUpload`, `UploadPart`, `AbortMultipartUpload`: a 40 MB upload stopped after part 1 sends one abort and no complete).
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement `src/s3.rs`.** Parts of 16 MB, one at a time; a put of 16 MB or less is one request. The secret lives in the struct only; `Debug` isn't derived.
- [ ] **Step 4: Wire `Fs::S3`** into every `Fs` arm; what `can` refuses answers "S3 has no links" / "… no permissions" and the menu item is off (`Snapshot.can`). A replace is one `put`, so `writes_over` is never set. With no bucket, `/` lists buckets and `/<bucket>/key` is the path.
- [ ] **Step 5: Live test, ignored:** `s3_live` against `XT_S3=<key>:<secret>@<endpoint>/<bucket>` (MinIO or Garage in a container): the shared copy, move, delete and Stop set of task 1 runs on it.
- [ ] **Step 6: Run** all checks; visual check against a local MinIO; wiki.
- [ ] **Step 7: Commit** `Files sessions: S3 and what speaks it`.

### Task 7: FTP

**Files:**
- Create: `src/ftp.rs`
- Modify: `Cargo.toml` (`suppaftp = { version = "11", default-features = false, features = ["tokio-rustls-ring"] }`), `src/files.rs` (`Fs::Ftp`), `src/config.rs` (`Known.ftp: BTreeMap<String, String>` fingerprints, `Known.ftp_plain: BTreeSet<String>` hosts allowed unencrypted), `src/main.rs`, `THIRD-PARTY-NOTICES.txt`
- Test: `src/ftp.rs`, `src/files.rs`

**Interfaces:**
- Produces: `Fs::Ftp`; `ftp::listing(line: &str) -> Option<Entry>` for one `LIST` line; `Fs::can`: no `Modes`, no `Links` (a link is shown, never followed or made).

- [ ] **Step 1: Read `suppaftp`'s docs** (Context7 `/veeso/suppaftp`): the async stream type, `into_secure`, implicit TLS, `MLSD`, passive mode, retrieve and store as streams, abort.
- [ ] **Step 2: Write the failing tests:** `both_list_styles_are_read` (`-rw-r--r-- 1 u g 1234 Jan  5 12:01 a b.txt`, `drwxr-xr-x … dir`, `lrwxrwxrwx … l -> /x`, and `12-26-26  07:40PM  <DIR>  logs`, `12-26-26  07:41PM  1234 a.txt`); `tls_never_falls_back` (a stub server answering 502 to `AUTH TLS`: a session with `tls: explicit` fails with "this server refused encryption", and sends no `USER`); `plain_is_asked_about_once` (with `tls: none`, the prompter's `confirm` is called before `USER` the first time and not the second; a no sends nothing).
- [ ] **Step 3: Implement.** One connection behind a `tokio::sync::Mutex`; a list waits for a transfer. A certificate the system's roots don't vouch for is asked about with its SHA-256 and kept in `Known.ftp`, as `Known.rdp` is. A replace writes straight into the old file: `Fs::over` calls `m.writes_over(there)` for `Ftp`, so the panel asks before a stop.
- [ ] **Step 4: Live test, ignored:** `ftp_live` against `XT_FTP=<user>:<password>@<host>:<port>` with and without TLS (`vsftpd` in a container).
- [ ] **Step 5: Run** all checks; visual check; wiki.
- [ ] **Step 6: Commit** `Files sessions: FTP, with TLS or told that it has none`.

### Task 8: Around it

**Files:**
- Modify: `ui/lib/actions.ts` and `ui/lib/actions.test.ts` (`quickConnect`), `ui/lib/api.ts` (`addressSession`), `src/automation.rs` (`open --address`), `src/cli.rs` (`USAGE` line only), `docs/QA.md`, `README.md` (one line), wiki `Usage.md` and `AI-agents.md`
- Test: `ui/lib/actions.test.ts`, `src/automation.rs`

- [ ] **Step 1: Write the failing tests:** `quickConnect("sftp://sotiris@web1:2222")`, `("ftp://files.example")`, `("s3://backups")` give Files sessions of that way (S3 with `bucket: "backups"`); the `open` tool with those addresses opens a Files tab, under the place's rule.
- [ ] **Step 2: Implement.** `s3://` asks for the access key id, then the secret, through the prompter.
- [ ] **Step 3: `docs/QA.md`:** list what no one has seen working: macOS and Linux bins, a real AWS bucket, R2, an FTP server on the internet, a Windows FTP server.
- [ ] **Step 4: Run** all checks; push the wiki once merged.
- [ ] **Step 5: Commit** `Files sessions: addresses in the palette, tools and docs`.
