// Syntax colours for the editor tab (TextFile.svelte): one line at a time, so only the lines on
// screen are worked out, each from the state the line before it ended in (inside a comment, a
// string, a here-document). Small grammars of our own: they colour what helps reading a config
// or a script, and don't try to be a parser.
// ponytail: no nesting of one language in another (a script inside HTML, code inside Markdown
// fences is one colour), and YAML's block texts (`|`, `>`) are read as YAML.

export type Lang = "" | "markdown" | "shell" | "powershell" | "html" | "xml" | "json" | "csv" | "yaml" | "rust";

/** In the order the editor's menu lists them; "" is plain text. */
export const LANGS: [Lang, string][] = [
  ["shell", "Shell"],
  ["powershell", "PowerShell"],
  ["json", "JSON"],
  ["yaml", "YAML"],
  ["markdown", "Markdown"],
  ["html", "HTML"],
  ["xml", "XML"],
  ["csv", "CSV"],
  ["rust", "Rust"],
];

/** A run of one colour: `c` comment, `s` string, `k` keyword, `n` number, `p` name (a key, a
 *  variable, an attribute), `t` tag or type, `f` function; `v0`…`v5` a CSV column; "" none. */
export type Span = [cls: string, text: string];

/** Where a match leads: a state's name, `name:argument`, or with "\n" in front the state the
 *  next line starts in (a here-document starts after the line that names it). */
type Next = string | ((m: RegExpExecArray, arg: string) => string);
/** Tried in order where the line has got to; every expression is sticky (`y`). */
type Rule = [re: RegExp, cls: string, next?: Next];
type Grammar = Record<string, Rule[] | ((arg: string) => Rule[])>;

/** A longer line is coloured up to here only: a minified file is one line of megabytes. */
const LONGEST = 2000;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NUMBER = /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/y;
const SHELL_VAR = /\$(?:\{[^}]*\}|[A-Za-z_]\w*|[0-9@#?$!*-])/y;

const markup = (xml: boolean): Grammar => ({
  "": [
    [/<!--/y, "c", "com"],
    ...(xml ? ([[/<!\[CDATA\[/y, "k", "cdata"]] as Rule[]) : []),
    [/<[!?][A-Za-z]+/y, "k", "tag"],
    [/<\/?[A-Za-z_][\w:.-]*/y, "t", "tag"],
    [/&[#\w]+;/y, "n"],
    [/[^<&]+|./y, ""],
  ],
  tag: [
    [/\??\/?>/y, "t", ""],
    [/"[^"]*"?|'[^']*'?/y, "s"],
    [/[A-Za-z_:@][\w:.-]*/y, "p"],
    [/\s+|./y, ""],
  ],
  com: [
    [/(?:[^-]|-(?!->))*-->/y, "c", ""],
    [/.+/y, "c"],
  ],
  cdata: [
    [/(?:[^\]]|\](?!\]>))*\]\]>/y, "s", ""],
    [/.+/y, "s"],
  ],
});

const GRAMMARS: Partial<Record<Lang, Grammar>> = {
  json: {
    "": [
      [/"(?:[^"\\]|\\.)*"(?=\s*:)/y, "p"],
      [/"(?:[^"\\]|\\.)*"?/y, "s"],
      [/\b(?:true|false|null)\b/y, "k"],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y, "n"],
      [/\/\/.*/y, "c"],
      [/\w+|\s+|./y, ""],
    ],
  },
  yaml: {
    "": [
      [/^#.*|\s+#.*/y, "c"],
      [/^(?:---|\.\.\.)(?:\s.*)?$/y, "k"],
      [/"(?:[^"\\]|\\.)*"?|'(?:[^']|'')*'?/y, "s"],
      // A key: what stands before a colon that ends the line or has a space after it.
      [/[^\s:#'"\-[\]{},&*!|>%@`][^:#[\]{},]*?(?=\s*:(?:\s|$))/y, "p"],
      // An address or a version is no number.
      [/\w+:\/\/\S+|\d+(?:\.\d+){2,}\S*/y, ""],
      [/[&*][\w-]+|![\w!/-]*/y, "f"],
      [/\b(?:true|false|null|yes|no|on|off)\b|~(?=\s|$)/iy, "k"],
      [NUMBER, "n"],
      [/[A-Za-z_][\w.-]*|\s+(?!#)|./y, ""],
    ],
  },
  shell: {
    "": [
      [/^#.*|\s+#.*/y, "c"],
      [/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/y, "k", (m) => `\nhere:${m[2]}`],
      [/'[^']*'/y, "s"],
      [/'[^']*/y, "s", "sq"],
      [/"/y, "s", "dq"],
      [SHELL_VAR, "p"],
      [/\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|select|return|exit|break|continue|local|export|readonly|declare|unset|source|alias|set|shift|trap|eval|exec)\b/y, "k"],
      [/\b\d+\b/y, "n"],
      [/\\./y, ""],
      [/[A-Za-z_][\w.-]*|\s+(?!#)|./y, ""],
    ],
    sq: [
      [/[^']*'/y, "s", ""],
      [/.+/y, "s"],
    ],
    dq: [
      [SHELL_VAR, "p"],
      [/\\./y, "s"],
      [/"/y, "s", ""],
      [/[^"\\$]+|./y, "s"],
    ],
    here: (word) => [
      [new RegExp(`^\\s*${esc(word)}\\s*$`, "y"), "k", ""],
      [/.+/y, "s"],
    ],
  },
  powershell: {
    "": [
      [/<#/y, "c", "com"],
      [/#.*/y, "c"],
      [/@"\s*$/y, "s", "hd"],
      [/@'\s*$/y, "s", "hs"],
      [/"(?:[^"`]|`.|"")*"?|'(?:[^']|'')*'?/y, "s"],
      [/\$(?:\{[^}]*\}|(?:[A-Za-z_]\w*:)?[A-Za-z_]\w*|[$?^_])/y, "p"],
      [/\[[A-Za-z_][\w.]*(?:\[\])?\]/y, "t"],
      [/\b[A-Za-z]+-[A-Za-z]\w*\b/y, "f"],
      [/\B-[A-Za-z]\w*/y, "t"],
      [/\b(?:if|else|elseif|foreach|for|while|do|until|switch|function|filter|param|return|try|catch|finally|throw|begin|process|end|class|enum|using|in|break|continue|exit)\b/iy, "k"],
      [NUMBER, "n"],
      [/[A-Za-z_]\w*|\s+|./y, ""],
    ],
    com: [
      [/(?:[^#]|#(?!>))*#>/y, "c", ""],
      [/.+/y, "c"],
    ],
    hd: [
      [/^"@/y, "s", ""],
      [/.+/y, "s"],
    ],
    hs: [
      [/^'@/y, "s", ""],
      [/.+/y, "s"],
    ],
  },
  html: markup(false),
  xml: markup(true),
  markdown: {
    "": [
      [/^(```|~~~).*/y, "k", (m) => `fence:${m[1]}`],
      [/^#{1,6}\s.*/y, "t"],
      [/^(?:\s*[-*_]){3,}\s*$/y, "k"],
      [/^\s*(?:[-*+]|\d+[.)])\s/y, "k"],
      [/^\s*>+/y, "k"],
      [/`[^`]+`/y, "s"],
      [/\*\*[^*]+\*\*|__[^_]+__/y, "n"],
      [/!?\[[^\]]*\]\([^)]*\)/y, "p"],
      [/<https?:[^>]+>|https?:\/\/[^\s)>]+/y, "p"],
      [/\\.|\w+|\s+|./y, ""],
    ],
    fence: (mark) => [
      [new RegExp(`^${esc(mark)}\\s*$`, "y"), "k", ""],
      [/.+/y, "s"],
    ],
  },
  rust: {
    "": [
      [/\/\/.*/y, "c"],
      [/\/\*/y, "c", "com:1"],
      [/b?r(#*)"/y, "s", (m) => `raw:${m[1].length}`],
      [/b?"/y, "s", "str"],
      [/b?'(?:[^'\\]|\\(?:x[\da-fA-F]{2}|u\{[\da-fA-F]+\}|.))'/y, "s"],
      [/'[A-Za-z_]\w*/y, "p"],
      [/#!?\[[^\]]*\]?/y, "p"],
      [/\b[A-Za-z_]\w*!/y, "f"],
      [/\b(?:as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while)\b/y, "k"],
      [/\b[A-Z]\w*\b/y, "t"],
      [/\b(?:0x[\da-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:[iuf](?:8|16|32|64|128|size))?\b/y, "n"],
      [/[a-z_]\w*|\s+|./y, ""],
    ],
    str: [
      [/(?:[^"\\]|\\.)*"/y, "s", ""],
      [/.+/y, "s"],
    ],
    // Block comments nest: the argument is how deep.
    com: () => [
      [/\/\*/y, "c", (_, n) => `com:${+n + 1}`],
      [/\*\//y, "c", (_, n) => (+n > 1 ? `com:${+n - 1}` : "")],
      [/(?:[^*/]|\*(?!\/)|\/(?!\*))+/y, "c"],
    ],
    raw: (n) => [
      [new RegExp(`(?:[^"]|"(?!#{${n}}))*"#{${n}}`, "y"), "s", ""],
      [/.+/y, "s"],
    ],
  },
};

const made = new Map<string, Rule[]>();
/** The rules of `state` (`name` or `name:argument`) in `lang`, and the argument. */
function rulesOf(lang: Lang, g: Grammar, state: string): [Rule[], string] {
  const cut = state.indexOf(":");
  const [name, arg] = cut < 0 ? [state, ""] : [state.slice(0, cut), state.slice(cut + 1)];
  const rules = g[name] ?? g[""];
  if (typeof rules !== "function") return [rules, arg];
  const key = `${lang} ${state}`;
  let r = made.get(key);
  if (!r) made.set(key, (r = rules(arg)));
  return [r, arg];
}

/** One CSV line, each column in a colour of its own. `state`: "" or `q<column>`, inside a quoted
 *  field that began on a line before. The separator is the line's commonest of `,` `;` tab `|`. */
function csv(line: string, state: string): [Span[], string] {
  const count = (c: string) => line.split(c).length;
  const sep = [",", ";", "\t", "|"].reduce((a, b) => (count(b) > count(a) ? b : a));
  let col = state ? +state.slice(1) : 0;
  let quoted = !!state;
  const out: Span[] = [];
  let from = 0;
  for (let i = 0; i <= line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    if (i < line.length && (quoted || c !== sep)) continue;
    if (i > from) out.push([`v${col % 6}`, line.slice(from, i)]);
    if (i < line.length) out.push(["", sep]);
    from = i + 1;
    if (i < line.length) col++;
  }
  return [out, quoted ? `q${col}` : ""];
}

/** The line in runs of one colour, and the state the next line starts in. */
export function paint(lang: Lang, line: string, state: string): [Span[], string] {
  if (lang === "csv") return csv(line, state);
  const g = GRAMMARS[lang];
  if (!g) return [[["", line]], ""];
  const out: Span[] = [];
  const push = (cls: string, s: string) => {
    const last = out[out.length - 1];
    if (last && last[0] === cls) last[1] += s;
    else out.push([cls, s]);
  };
  let later: string | null = null;
  const end = Math.min(line.length, LONGEST);
  let i = 0;
  scan: while (i < end) {
    const [rules, arg] = rulesOf(lang, g, state);
    for (const [re, cls, next] of rules) {
      re.lastIndex = i;
      const m = re.exec(line);
      if (!m || !m[0]) continue;
      push(cls, m[0]);
      i += m[0].length;
      if (next !== undefined) {
        const to = typeof next === "string" ? next : next(m, arg);
        if (to[0] === "\n") later = to.slice(1);
        else state = to;
      }
      continue scan;
    }
    push("", line[i++]);
  }
  if (i < line.length) push("", line.slice(i));
  return [out, later ?? state];
}

const BY_EXT: Record<string, Lang> = {
  md: "markdown", markdown: "markdown",
  sh: "shell", bash: "shell", zsh: "shell", ksh: "shell", bashrc: "shell", zshrc: "shell", profile: "shell", bash_profile: "shell", bash_aliases: "shell",
  ps1: "powershell", psm1: "powershell", psd1: "powershell",
  html: "html", htm: "html", xhtml: "html",
  xml: "xml", svg: "xml", xsl: "xml", xsd: "xml", plist: "xml", csproj: "xml",
  json: "json", jsonc: "json", webmanifest: "json",
  csv: "csv", tsv: "csv",
  yaml: "yaml", yml: "yaml",
  rs: "rust",
};

/** The language of a file by its name's ending (`.bashrc` counts as one), else by its first line. */
export function langOf(path: string, start: string): Lang {
  const ext = path.split(/[\\/]/).pop()!.split(".").pop()!.toLowerCase();
  if (Object.hasOwn(BY_EXT, ext)) return BY_EXT[ext];
  const first = start.split("\n", 1)[0];
  if (/^#!.*\b(?:pwsh|powershell)\b/.test(first)) return "powershell";
  if (/^#!.*\b(?:ba|z|k|da)?sh\b/.test(first)) return "shell";
  if (/^<\?xml\b/.test(first)) return "xml";
  if (/^<!doctype html/i.test(first)) return "html";
  return "";
}

/** Names a Markdown fence may give a language besides the endings `langOf` knows. */
const FENCE_NAMES: Record<string, string> = { rust: "rs", shell: "sh", powershell: "ps1", pwsh: "ps1", markdown: "md", console: "sh", shellscript: "sh" };

/** The lines of `code` as coloured runs, for the language a code fence names ("rust", "yml"…), or
 *  null when the editor doesn't colour it. The runs hold the code's text whole, line ends aside. */
export function codeColours(name: string, code: string): Span[][] | null {
  const key = name.toLowerCase();
  const lang = langOf(`x.${Object.hasOwn(FENCE_NAMES, key) ? FENCE_NAMES[key] : key}`, "");
  if (!lang) return null;
  let state = "";
  return code.split("\n").map((line) => {
    const [spans, next] = paint(lang, line, state);
    state = next;
    return spans;
  });
}
