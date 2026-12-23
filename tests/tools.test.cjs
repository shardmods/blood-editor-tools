const test = require("node:test");
const assert = require("node:assert/strict");
const { format, handle, position } = require("../tools.cjs");
const uri = "untitled:test";
const textDocument = { uri };
function open(text) {
  handle("textDocument/didOpen", { textDocument: { uri, text } });
  return (method, at = text.length) =>
    handle("textDocument/" + method, {
      textDocument,
      position: position(text, at),
    });
}
test("completion across buffers, snippets, typed members and comments", () => {
  handle("initialize", {
    capabilities: {
      textDocument: {
        completion: { completionItem: { snippetSupport: true } },
      },
    },
  });
  handle("textDocument/didOpen", {
    textDocument: {
      uri: "untitled:other",
      text: "namespace util\npub fn longerName() -> u8 { 1 }",
    },
  });
  for (const [source, label] of [
    ["util.lon", "longerName"],
    ["test", "test …"],
    ["std.sys.St", "Stdio"],
    ["struct User { name: str }\nfn show(user: User) { user.na", "name"],
    ["let size = 2\nsi", "size"],
  ]) {
    assert.ok(
      open(source)("completion").items.some((i) => i.label === label),
      source,
    );
  }
  assert.deepEqual(open("// just text ")("completion", 7).items, []);
  handle("textDocument/didClose", { textDocument: { uri: "untitled:other" } });
});
test("signature help and hints count nested arguments and UTF-16 offsets", () => {
  const text =
    "fn scale(value: u8, times: u8) -> u8 { value }\n// 🍎\nscale(f(1,2), 3)";
  const query = open(text);
  assert.equal(query("signatureHelp", text.length - 1).activeParameter, 1);
  const hints = handle("textDocument/inlayHint", {
    textDocument,
    range: {
      start: { line: 2, character: 0 },
      end: position(text, text.length),
    },
  });
  assert.deepEqual(
    hints.map((h) => h.label),
    ["value:", "times:"],
  );
  assert.equal(hints[1].position.character, 14);
});
test("formatting preserves literals, comments, line endings and interpolation", () => {
  const src = [
    "pub fn f(x:u8)->u8{",
    'let a="a=b ${f("x:y")}"',
    'let b=r##" a=b "##',
    'let c="""',
    "  a,b  ",
    '"""',
    "// x=y",
    "x",
    "}",
  ].join("\r\n");
  const result = format(src);
  assert.equal(result, format(result));
  assert.ok(
    result.includes('f(x: u8) -> u8 {\r\n    let a = "a=b ${f("x:y")}"'),
  );
  assert.ok(result.includes('r##" a=b "##'));
  assert.ok(result.includes('"""\r\n  a,b  \r\n"""\r\n    // x=y'));
  assert.equal(format("fn broken(){"), "fn broken(){");
  assert.equal(format('let s="oops'), 'let s="oops');
});
test("compound operators remain intact", () => {
  assert.equal(
    format("for i in 0..=4 { n<<=i }"),
    "for i in 0..=4 { n <<= i }",
  );
});
test("standard library completions and signatures use the release index", () => {
  require("../tools.cjs").readLibrary(
    "fn std.text.join(parts: Vec<str>, sep: str) -> str",
  );
  assert.ok(
    open("std.text.jo")("completion").items.some((i) => i.label === "join"),
  );
  assert.equal(
    open("std.text.join(words, ")("signatureHelp").activeParameter,
    1,
  );
});
test("shutdown accepts null parameters", () => {
  assert.equal(handle("shutdown", null), null);
});
