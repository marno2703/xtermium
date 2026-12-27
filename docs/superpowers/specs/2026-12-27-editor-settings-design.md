# Editor settings: wrap, tab size, guides, whitespace, scroll past end

Approved by the owner on 2026-12-27.

## Why

The File tab's editor shows every file one way: long lines run off to the right, a tab is four
columns, and nothing shows where indentation or stray whitespace is. The owner asked for the
settings other editors keep behind a "…" button.

## What people see

A **…** button at the end of the editor's bar opens a menu, for files of this computer, files of a
server and the strings view alike:

| Item | Values | At first | What it does |
|---|---|---|---|
| Word wrap | on, off | off | a long line goes on in the next row; its number stays on its first row |
| Tab size | 2, 4, 8 | 4 | how wide a tab is drawn; the file is never changed |
| Indent guides | on, off | on | a thin line at each tab stop inside a line's indentation |
| Show whitespace | on, off | off | faint marks for spaces and tabs; copying never copies a mark |
| Scroll past end | on, off | off | the last line can be scrolled up to the top |

The settings are the app's, not the file's: every open editor follows at once, in every window, and
they are kept with the other settings. In a tab shared in Terminal Co-op each person sees their own.
A file over 1 MB isn't wrapped; the menu item is off then and says why.

## Approaches

1. **Keep the plain text field and draw around it** (chosen). The field stays the one that is typed
   in; numbers, colours, guides and marks are drawn under it for the rows on screen. Wrapping needs
   each line's row count, which has to be measured from the same font, width and tab size the field
   wraps with, so the two can't drift apart.
2. **Bring in an editor library** (CodeMirror, Monaco). Everything comes ready, but it replaces the
   editor that just shipped, weighs hundreds of kilobytes, and Co-op, find and save would have to
   be wired again.
3. **Wrap without numbers or colours.** Little work, and worse than not wrapping.

## Rules that hold

- The text in the field is the file's text: no mark, guide or wrap ever gets into it, a copy or a
  save.
- With wrapping off, nothing changes in speed: the 120,000-line file stays smooth. With it on, typing
  in a 1 MB file stays smooth too.
- Row n of the colours and the number of line n sit exactly on line n of the field, wrapped or not,
  after a resize, a zoom, a font change, a scrollbar showing, and a tab-size change.
- Find brings a match to the middle, wrapped or not.
- Text runs left to right in every interface language.

## Not in this version

HTML and Markdown preview (a design of its own), a file tree, preview tabs, go to file, settings per
file or per language, spaces instead of tabs, a column ruler.
