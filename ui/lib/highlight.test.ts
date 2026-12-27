// The editor tab's syntax colours: what each language marks, what carries over a line end, and
// that no text is ever lost or changed on the way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeColours, langOf, LANGS, paint, type Lang } from "./highlight.ts";

/** Every line of `text` painted in turn: "cls:text" for each coloured run. */
function runs(lang: Lang, text: string): string[] {
  let state = "";
  return text.split("\n").flatMap((line) => {
    const [spans, next] = paint(lang, line, state);
    assert.equal(spans.map((s) => s[1]).join(""), line, "the line's text comes back whole");
    state = next;
    return spans.filter((s) => s[0]).map((s) => `${s[0]}:${s[1]}`);
  });
}

test("a file's language comes from its name, else its first line", () => {
  assert.equal(langOf("C:\\x\\deploy.PS1", ""), "powershell");
  assert.equal(langOf("/home/sotiris/.bashrc", ""), "shell");
  assert.equal(langOf("/etc/app/config.yml", ""), "yaml");
  assert.equal(langOf("/usr/local/bin/backup", "#!/usr/bin/env bash\nset -e"), "shell");
  assert.equal(langOf("pom", '<?xml version="1.0"?>'), "xml");
  assert.equal(langOf("/etc/hosts", "127.0.0.1 localhost"), "");
  assert.equal(langOf("constructor", ""), "", "not a name of Object's");
});

test("each language marks its own", () => {
  assert.deepEqual(runs("json", '{"a": [1, true, "x"]} // c'), ['p:"a"', "n:1", "k:true", 's:"x"', "c:// c"]);
  assert.deepEqual(runs("yaml", "port: 8080 # web\nname: 'a b'\n- on: yes"), ["p:port", "n:8080", "c: # web", "p:name", "s:'a b'", "p:on", "k:yes"]);
  assert.deepEqual(runs("yaml", "url: http://h:80/x\nip: 10.0.0.5"), ["p:url", "p:ip"], "an address is neither a key nor a number");
  assert.deepEqual(runs("shell", 'if [ "$1" = a ]; then echo $HOME#x; fi # done'), ["k:if", 's:"', "p:$1", 's:"', "k:then", "p:$HOME", "k:fi", "c: # done"]);
  assert.deepEqual(runs("powershell", 'Get-Item -Path $env:TEMP | Where { $_.Length -gt 10 } # big'), ["f:Get-Item", "t:-Path", "p:$env:TEMP", "p:$_", "t:-gt", "n:10", "c:# big"]);
  assert.deepEqual(runs("html", '<a href="x">&amp;</a><!-- c -->'), ["t:<a", "p:href", 's:"x"', "t:>", "n:&amp;", "t:</a>", "c:<!-- c -->"]);
  assert.deepEqual(runs("markdown", "# Title\n- see `code` and [a](b)"), ["t:# Title", "k:- ", "s:`code`", "p:[a](b)"]);
  assert.deepEqual(runs("rust", "fn f<'a>(x: &'a Vec<u8>) -> usize { println!(\"{}\", 1_0u8); 'x' as usize }"), ["k:fn", "p:'a", "p:'a", "t:Vec", "f:println!", 's:"{}"', "n:1_0u8", "s:'x'", "k:as"]);
  assert.deepEqual(runs("csv", 'a;"b;c";d'), ["v0:a", 'v1:"b;c"', "v2:d"]);
});

test("what is open at a line's end goes on in the next", () => {
  assert.deepEqual(runs("shell", "cat <<EOF\nit's $x\nEOF\necho 'a\nb' c"), ["k:<<EOF", "s:it's $x", "k:EOF", "s:'a", "s:b'"]);
  assert.deepEqual(runs("rust", '/* a /* b */\nc */ let s = r#"x"\ny"#;'), ["c:/* a /* b */", "c:c */", "k:let", 's:r#"x"', 's:y"#']);
  assert.deepEqual(runs("xml", "<a\n  b='1'><![CDATA[<x>\n]]></a>"), ["t:<a", "p:b", "s:'1'", "t:>", "k:<![CDATA[", "s:<x>", "s:]]>", "t:</a>"]);
  assert.deepEqual(runs("markdown", "```sh\n# not a title\n```\n# title"), ["k:```sh", "s:# not a title", "k:```", "t:# title"]);
  assert.deepEqual(runs("powershell", "<# a\nb #> $x = @'\n$no\n'@"), ["c:<# a", "c:b #>", "p:$x", "s:@'", "s:$no", "s:'@"]);
  assert.deepEqual(runs("csv", 'a,"b\nc,d",e'), ["v0:a", 'v1:"b', 'v1:c,d"', "v2:e"]);
});

test("any text is taken, in every language", () => {
  const odd = ["", "   ", "\t'\"`$#<>&\\", "<<", "'unclosed", '"unclosed', "/* open", "<!-- open", "x".repeat(5000) + ' "s"', "日本語: «é» 🙂"];
  for (const [lang] of LANGS) runs(lang, odd.join("\n"));
  const long = paint("json", `${" ".repeat(3000)}"k": 1`, "");
  assert.equal(long[0].length, 1, "past the longest line that is coloured, the rest is plain");
});

test("a code fence's language name is the editor's, and the code comes back whole", () => {
  const code = 'fn main() {\n    println!("hi"); // x\n}\n';
  for (const name of ["rust", "Rust", "rs"]) {
    const lines = codeColours(name, code)!;
    assert.equal(lines.map((l) => l.map((s) => s[1]).join("")).join("\n"), code);
    assert.ok(lines.flat().some(([cls]) => cls === "k" || cls === "s" || cls === "c"), name);
  }
  assert.ok(codeColours("yml", "a: 1"));
  assert.ok(codeColours("sh", "echo $HOME"));
  assert.ok(codeColours("shell", "echo"));
  assert.equal(codeColours("brainfuck", "+++"), null);
  assert.equal(codeColours("", "x"), null);
  assert.equal(codeColours("constructor", "x"), null);
});
