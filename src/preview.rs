//! What the editor's preview of HTML and Markdown asks of the backend (ui/lib/TextFile.svelte,
//! ui/lib/preview.ts): Markdown turned into HTML, and the two things a preview may hand to the
//! system, a link and a saved page. Each is checked here whatever the page says, as `open_url` is:
//! the page decides nothing about what the computer opens.

use pulldown_cmark::{html, Options, Parser};
use std::path::{Path, PathBuf};

/// The longest Markdown that is turned into HTML, in bytes: the page offers a preview up to
/// 2 MB of characters, and a character is at most four bytes.
const MARKDOWN_MAX: usize = 8 << 20;

/// The file endings `page` hands to the system's browser.
const PAGES: [&str; 3] = [".html", ".htm", ".xhtml"];

/// Markdown as HTML: tables, task lists, strikethrough and footnotes, raw HTML kept as it is. The
/// page cleans the result like any other HTML (ui/lib/preview.ts), so what this returns is never
/// shown as it is. Heading attributes stay off: they can carry event handlers.
pub fn markdown(text: &str) -> Result<String, String> {
    if text.len() > MARKDOWN_MAX {
        return Err("this file is too long to preview".into());
    }
    let options = Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_FOOTNOTES;
    let mut out = String::with_capacity(text.len() + text.len() / 2);
    html::push_html(&mut out, Parser::new_ext(text, options));
    Ok(out)
}

/// A link of a previewed page that may be opened in the person's browser: `http`, `https` or
/// `mailto`, written out in ASCII (the page sends the address as the URL parser wrote it, so
/// nothing in it is hidden), with no space or control character in it.
pub fn link(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    let kind = ["http://", "https://", "mailto:"].iter().any(|s| lower.starts_with(s));
    if !kind || url.len() > 8192 || !url.is_ascii() || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("only http, https and mailto links open in the browser".into());
    }
    Ok(())
}

/// Whether `name` itself ends in `.html`, `.htm` or `.xhtml` (and is more than that ending).
fn page_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    PAGES.iter().any(|e| lower.len() > e.len() && lower.ends_with(e))
}

/// A saved page of this computer that may be handed to the system's browser: a file whose own name
/// ends in `.html`, `.htm` or `.xhtml`, and so does the one it leads to when it is a link. Never by
/// what the editor thinks the language is: the system opens anything it is handed (a `.bat` runs),
/// so only the name decides. Not a folder, not a stream of a file (`page.html:stream` ends
/// otherwise), not a file on the network.
pub fn page(path: &str) -> Result<PathBuf, String> {
    const WHY: &str = "only a saved .html, .htm or .xhtml file opens in the browser";
    let p = Path::new(path);
    let named = p.file_name().and_then(|n| n.to_str()).is_some_and(page_name);
    if !named || (cfg!(windows) && (path.starts_with("\\\\") || path.starts_with("//") || p.file_name().is_some_and(|n| n.to_string_lossy().contains(':')))) {
        return Err(WHY.into());
    }
    let real = std::fs::canonicalize(p).map_err(|e| format!("{path}: {e}"))?;
    let leads_to_page = real.file_name().and_then(|n| n.to_str()).is_some_and(page_name);
    if !real.is_file() || !leads_to_page || real.to_string_lossy().starts_with(r"\\?\UNC\") {
        return Err(WHY.into());
    }
    Ok(p.to_path_buf())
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
        assert!(markdown(&"a".repeat(MARKDOWN_MAX + 1)).is_err());
    }

    #[test]
    fn links_open_only_as_http_https_or_mailto() {
        for ok in ["http://a.example/", "HTTPS://a.example/x?y=1#z", "mailto:me@a.example?subject=hi%20there"] {
            assert!(link(ok).is_ok(), "{ok}");
        }
        for bad in ["javascript:alert(1)", "file:///C:/Windows/System32/calc.exe", "data:text/html,x", "ftp://a.example/", "tel:1", "\\\\host\\share\\x", "C:\\x.bat", "https://a.example/ x", "https://a.example/\n", "https://a.example/\u{202e}x", "//a.example/", "#x", ""] {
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
