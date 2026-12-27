# Preview of HTML and Markdown in the file editor

Approved by the owner on 2026-12-27: a locked frame in the tab, with Open in browser, as written
here, to be built after the editor settings.

## Why

An HTML or Markdown file is easier to check as a page than as text. Today that means saving it and
finding it in a browser, and a server's file has to be downloaded first.

## What people see

For a file whose language is HTML or Markdown, the bar has two buttons side by side, **Text** and
**Preview**. Other files don't have them.

```
 Save  Save as…  Open…  README.md        [ Text | Preview ]  Markdown  LF CRLF  UTF-8  …
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ 3 pictures or styles aren't shown.                                [Open in browser]   │
├──────────────────────────────────────────────────────────────────────────────────────┤
│  Backups                                                                             │
│  The nightly job writes to /srv/backup …                                              │
```

- **Preview** takes the editor's place, and shows the text as it is now, saved or not. A change made
  meanwhile (by another program, or by the person who has control in Terminal Co-op) shows after a
  short pause, and the page keeps its scroll place. Going back to Text finds the caret and the scroll
  where they were. Ctrl+S saves in both.
- **HTML** keeps the page's own styles, on white, as a browser would show it. **Markdown** takes the
  app's fonts and colours, light or dark: headings, lists, tables, task lists, strikethrough,
  footnotes, quotes and code (coloured by the editor's own highlighter where it knows the language).
- **Pictures and styles inside the file show.** Those on the internet or in files beside it don't, and
  the line on top says how many. No line when nothing was left out.
- **A link** asks before anything opens, showing its whole address, then opens in the person's browser.
  Only `http`, `https` and `mailto` links can be opened; a link to a place in the same page scrolls there.
- **Open in browser** hands a saved file of this computer to the system's browser. With unsaved changes
  it says that the browser shows what was last saved. A server's file, a tab shared with you and the
  strings view don't have it.
- **A setting** in the editor's … menu, "Open HTML and Markdown as preview", off at first.
- A file over 2 MB isn't previewed, and the button says why.

## Approaches

1. **A locked frame in the tab** (chosen). Safe for a file nobody vouched for, follows the typing, works
   for a server's files. A page built by its scripts looks empty or half done.
2. **A Browser tab.** Shows the real page, but runs its scripts and loads from the internet, and needs a
   saved local file.
3. **The person's browser only.** Least work and the real page, but no preview of unsaved text or of a
   server's file. Kept as the button.

For Markdown: `pulldown-cmark` in the backend (chosen: Rust, MIT, `default-features = false` with
`html`, brings one small crate with it), against `marked` in the page (a second runtime dependency of the
UI, more code in the page) and our own converter (the rules for nested lists and emphasis are long, and
the ones to get wrong). Its HTML goes through the same cleaning as an HTML file: raw HTML in Markdown
is as untrusted as any page.

## How the page is kept in

Tried on 2026-12-27 in headless Edge, on Windows, with a page that tries to load, run and phone home in
sixteen ways, inside a parent with a policy like the app's:

| Frame | What got out |
|---|---|
| sandboxed, no scripts | a background, two pictures, a prefetch, a preload and a preconnect |
| the same, with its own policy (`default-src 'none'`) | one connection, by `preconnect` |
| the same, with risky elements removed first | nothing |

No script ran in any of them. So all three layers are needed:

1. **Clean.** `DOMParser` reads the text into a document that loads nothing. Out go `script`, `link`,
   `meta`, `base`, frames, `object`, `embed`, and forms' targets; out go `on…` attributes, `ping`, and
   every address that isn't `data:` or a place in the page. What is left out is counted for the line on
   top.
2. **Policy.** The frame's document starts with a policy of its own: `default-src 'none'`, styles only
   from inside the page, pictures only from `data:`, no forms.
3. **Sandbox.** `sandbox="allow-same-origin"` and nothing else: no scripts, no pop-ups, no forms, no
   moving the window. The app needs that one word to hear clicks on links and to keep the scroll place;
   it is safe only while scripts are off, so `allow-scripts` is never added, and a test says so.

The app's own policy stays as it is. The frame never gets Tauri's bridge, and nothing in the page can
reach a tool, a session or a secret.

## Rules that hold

- Opening or previewing a file makes no connection to anywhere.
- The preview never changes the file.
- What a page says can't pass for the app: it stays inside the editor's area, and the question about a
  link is the app's own dialog.

## Tests

- The cleaning, as a pure function with the hostile page above: nothing on the list survives, a `data:`
  picture and the page's own styles do, the count is right.
- In the running app on Windows: a server on this computer that records every connection sees none, for
  HTML and for Markdown with raw HTML in it.
- `docs/QA.md`: the same check on macOS and Linux, whose web views (WebKit) weren't tried. Until someone
  has, those two systems are listed there as unproven.
- Markdown: a page with each kind of block against the HTML it should give.

## Calls made while writing, for the owner to overrule

- Preview replaces the text; side by side isn't in this version (a second pane does it for a saved file).
- Markdown gets the app's colours, HTML gets white.
- The 2 MB limit, and no counting of what a page would have loaded through its scripts.

## Not in this version

Pictures from files beside the page, following links between Markdown files, math, diagrams, printing,
scrolling text and preview together, a preview of other kinds of file.

## Order

After the editor settings (`feat/editor-settings`): both change `ui/lib/TextFile.svelte` and the … menu.
Its own branch and pull request.
