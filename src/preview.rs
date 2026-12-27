//! What the editor's preview of HTML and Markdown asks of the backend (ui/lib/TextFile.svelte,
//! ui/lib/preview.ts): Markdown turned into HTML, and the two things a preview may hand to the
//! system, a link and a saved page. Each is checked here whatever the page says, as `open_url` is:
//! the page decides nothing about what the computer opens.

use pulldown_cmark::{html, Event, Options, Parser};
use std::cell::Cell;
use std::path::{Path, PathBuf};

/// The longest Markdown that is turned into HTML, in bytes: the page offers a preview up to
/// 2 MB of characters, and a character is at most four bytes.
const MARKDOWN_MAX: usize = 8 << 20;

/// The file endings `page` hands to the system's browser.
const PAGES: [&str; 3] = [".html", ".htm", ".xhtml"];

/// The most blocks that may be open at once in Markdown (quotes in quotes, lists in lists), and
/// the most events a file may make: a file of `>` nests as many quotes as it has characters, and
/// as HTML it is many times its size (2 MB of `>` makes 56 MB). Such a file is refused, which the
/// page says as "nested too deeply" (`TooBig`'s "deep") and "too long".
const MARKDOWN_DEPTH: usize = 100;
const MARKDOWN_EVENTS: usize = 3_000_000;

/// Markdown as HTML: tables, task lists, strikethrough and footnotes, raw HTML kept as it is. The
/// page cleans the result like any other HTML (ui/lib/preview.ts), so what this returns is never
/// shown as it is. Heading attributes stay off: they can carry event handlers. The errors are
/// "deep" (nested too deeply) and "long" (too long), which the page words itself.
pub fn markdown(text: &str) -> Result<String, String> {
    if text.len() > MARKDOWN_MAX {
        return Err("long".into());
    }
    let options = Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_FOOTNOTES;
    let (mut depth, mut events, refused) = (0usize, 0usize, Cell::new(""));
    let checked = Parser::new_ext(text, options)
        .inspect(|e| {
            events += 1;
            match e {
                Event::Start(_) => depth += 1,
                Event::End(_) => depth = depth.saturating_sub(1),
                _ => {}
            }
            if depth > MARKDOWN_DEPTH {
                refused.set("deep");
            } else if events > MARKDOWN_EVENTS {
                refused.set("long");
            }
        })
        .take_while(|_| refused.get().is_empty());
    let mut out = String::with_capacity(text.len() + text.len() / 2);
    html::push_html(&mut out, checked);
    if !refused.get().is_empty() {
        return Err(refused.get().into());
    }
    Ok(out)
}

/// A link of a previewed page that may be opened in the person's browser: `http`, `https` or
/// `mailto`, written out in ASCII (the page sends the address as the URL parser wrote it, so
/// nothing in it is hidden), with no space or control character in it.
pub fn link(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    let kind = ["http://", "https://", "mailto:"].iter().any(|s| lower.starts_with(s));
    // A mail that names an attachment would send a file of this computer from the mail program.
    let attaches = lower.starts_with("mailto:") && lower.contains("attach");
    if !kind || attaches || url.len() > 8192 || !url.is_ascii() || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("only http, https and mailto links open in the browser".into());
    }
    Ok(())
}

/// Whether `name` itself ends in `.html`, `.htm` or `.xhtml` (and is more than that ending).
fn page_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    PAGES.iter().any(|e| lower.len() > e.len() && lower.ends_with(e))
}

/// Whether `path` is on a drive that is a network share (a mapped drive): the page then isn't on
/// this computer. Canonicalizing already turns most of them into `\\?\UNC\…`, which `page`
/// refuses; this asks the system for the rest.
#[cfg(windows)]
fn on_network_drive(path: &Path) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::GetDriveTypeW;
    /// `DRIVE_REMOTE` of the Windows API (winbase.h): a network drive.
    const DRIVE_REMOTE: u32 = 4;
    let text = path.to_string_lossy();
    let Some(letter) = text.chars().next().filter(|c| c.is_ascii_alphabetic()).filter(|_| text.as_bytes().get(1) == Some(&b':')) else { return true };
    let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain([0]).collect();
    // SAFETY: `root` is a NUL-ended wide string that lives through the call.
    unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) == DRIVE_REMOTE }
}
#[cfg(not(windows))]
fn on_network_drive(_: &Path) -> bool {
    // ponytail: on macOS and Linux a mounted share looks like any folder; telling them apart needs
    // the mount table. The person opened the file in an editor tab, so it is theirs to open.
    false
}

/// A saved page of this computer that may be handed to the system's browser: a file whose own name
/// ends in `.html`, `.htm` or `.xhtml`, and so does the one it leads to when it is a link. Never by
/// what the editor thinks the language is: the system opens anything it is handed (a `.bat` runs),
/// so only the name decides. Not a folder, not a stream of a file (`page.html:stream` ends
/// otherwise), not a file on the network (a UNC path or a mapped drive). The path that comes back
/// is the one that was checked (links followed, without the `\\?\` form), so what is handed over is
/// what was looked at.
pub fn page(path: &str) -> Result<PathBuf, String> {
    const WHY: &str = "only a saved .html, .htm or .xhtml file opens in the browser";
    let p = Path::new(path);
    let named = p.file_name().and_then(|n| n.to_str()).is_some_and(page_name);
    if !named || (cfg!(windows) && (path.starts_with("\\\\") || path.starts_with("//") || p.file_name().is_some_and(|n| n.to_string_lossy().contains(':')))) {
        return Err(WHY.into());
    }
    let real = dunce::canonicalize(p).map_err(|e| format!("{path}: {e}"))?;
    let leads_to_page = real.file_name().and_then(|n| n.to_str()).is_some_and(page_name);
    let on_network = real.to_string_lossy().starts_with("\\\\") || on_network_drive(&real);
    if !real.is_file() || !leads_to_page || on_network {
        return Err(WHY.into());
    }
    Ok(real)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_has_its_blocks_and_keeps_raw_html_for_the_page_to_clean() {
        let html = markdown("# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n\n~~gone~~ and a note[^1]\n\n[^1]: the note\n\n<b onclick=\"x()\">raw</b>").unwrap();
        for want in ["<h1>T</h1>", "<table>", "<td>1</td>", "type=\"checkbox\"", "<del>gone</del>", "footnote", "<b onclick=\"x()\">raw</b>"] {
            assert!(html.contains(want), "{want} in {html}");
        }
        // Heading attributes are off: the braces are text, not an `onclick`.
        let h = markdown("# T { onclick=x() }").unwrap();
        assert!(!h.contains("<h1 onclick"), "{h}");
        assert_eq!(markdown(&"a".repeat(MARKDOWN_MAX + 1)), Err("long".into()));
    }

    /// Shapes that nest or grow without limit are refused fast, not read to the end (the worst case
    /// measured is printed by `cargo test -- --nocapture`).
    #[test]
    fn markdown_that_would_nest_without_end_is_refused_quickly() {
        let big = 2 << 20;
        for (name, text) in [
            ("quotes", ">".repeat(big)),
            ("spaced quotes", "> ".repeat(big / 2)),
            ("lists", "- ".repeat(big / 2)),
            ("numbered", "1. ".repeat(big / 3)),
            ("nested lists", (0..2000).map(|i| format!("{}- x\n", "  ".repeat(i % 40))).collect::<String>().repeat(20)),
            ("emphasis", "*a ".repeat(big / 3)),
            ("brackets", "[".repeat(big)),
            ("links", "[a](".repeat(big / 4)),
            ("backticks", "`a".repeat(big / 2)),
            ("html", "<div>".repeat(big / 5)),
            ("table", "|a|b|\n|-|-|\n".to_string() + &"|c|d|\n".repeat(big / 6)),
        ] {
            let t = std::time::Instant::now();
            let r = markdown(&text);
            println!("{name}: {:?} in {} ms", r.as_ref().map(|h| h.len()).map_err(|e| e.clone()), t.elapsed().as_millis());
            assert!(t.elapsed().as_secs() < 20, "{name} took {:?}", t.elapsed());
        }
        assert_eq!(markdown(&">".repeat(100_000)), Err("deep".into()));
        assert!(markdown(&"> a\n".repeat(50)).is_ok());
    }

    #[test]
    fn links_open_only_as_http_https_or_mailto() {
        for ok in ["http://a.example/", "HTTPS://a.example/x?y=1#z", "mailto:me@a.example?subject=hi%20there"] {
            assert!(link(ok).is_ok(), "{ok}");
        }
        for bad in ["mailto:me@a.example?attach=C:/x.txt", "MAILTO:me@a.example?Attachment=x", "javascript:alert(1)", "file:///C:/Windows/System32/calc.exe", "data:text/html,x", "ftp://a.example/", "tel:1", "\\\\host\\share\\x", "C:\\x.bat", "https://a.example/ x", "https://a.example/\n", "https://a.example/\u{202e}x", "//a.example/", "#x", ""] {
            assert!(link(bad).is_err(), "{bad:?}");
        }
    }

    /// The system opens whatever it is handed, so only a file whose own name says it is a page goes.
    #[test]
    fn only_a_saved_page_is_handed_to_the_browser() {
        let dir = crate::config::temp().expect("a scratch folder");
        let write = |n: &str| {
            let p = dir.join(n);
            std::fs::write(&p, "x").unwrap();
            p.display().to_string()
        };
        for ok in ["ok.html", "OK.HTM", "a b.xhtml"] {
            assert!(page(&write(ok)).is_ok(), "{ok}");
        }
        for bad in ["evil.bat", "page.html.exe", "page.html.", ".html", "notes.txt", "page"] {
            assert!(page(&write(bad)).is_err(), "{bad}");
        }
        // A stream of a file, named so, and a name that isn't there.
        assert!(page(&format!("{}:stream", write("stream.html"))).is_err());
        assert!(page(&dir.join("missing.html").display().to_string()).is_err());
        // A folder named like a page.
        let folder = dir.join("folder.html");
        std::fs::create_dir_all(&folder).unwrap();
        assert!(page(&folder.display().to_string()).is_err());
        // A link to a program, named like a page, is the program.
        let program = write("tool.bat");
        let alias = dir.join("alias.html");
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&program, &alias).is_ok();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&program, &alias).is_ok();
        if linked {
            assert!(page(&alias.display().to_string()).is_err());
        }
        // Not on the network.
        assert!(page("\\\\host\\share\\x.html").is_err());
    }
}
