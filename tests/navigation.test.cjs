const test = require("node:test");
const assert = require("node:assert/strict");
const { handle, position } = require("../tools.cjs");
const uri = "untitled:app";
function open(text, id = uri) {
  const textDocument = { uri: id };
  handle("textDocument/didOpen", { textDocument: { ...textDocument, text } });
  return (name, at = 0, extra = {}) =>
    handle("textDocument/" + name, {
      textDocument,
      position: position(text, at),
      range: { start: position(text, 0), end: position(text, text.length) },
      ...extra,
    });
}
test("cross-file refs, docs, direct calls, impls and inferred types", () => {
  const lib =
    "namespace lib\npub trait Read {}\npub struct Item { value: u8 }\nimpl Read for Item {}\n/// Make one item\npub fn make() -> Item { Item { value: 1 } }";
  const query = open(lib, "untitled:lib");
  const text =
    "namespace app\nfn main() -> u8 {\n let x = lib.make()\n let y = lib.make()\n // lib.make()\n x.value + y.value\n}";
  const q = open(text);
  const a = text.indexOf("make");
  const x = text.indexOf("x.value");
  assert.equal(
    q("references", a, { context: { includeDeclaration: false } }).length,
    2,
  );
  const [callee] = q("prepareCallHierarchy", a);
  assert.equal(
    handle("callHierarchy/incomingCalls", { item: callee })[0].fromRanges
      .length,
    2,
  );
  const [caller] = q("prepareCallHierarchy", text.indexOf("main"));
  assert.equal(
    handle("callHierarchy/outgoingCalls", { item: caller })[0].fromRanges
      .length,
    2,
  );
  assert.equal(q("typeDefinition", x).range.start.line, 2);
  assert.equal(
    query("implementation", lib.indexOf("Read"))[0].range.start.line,
    3,
  );
  assert.equal(q("inlayHint")[0].label, ": lib.Item");
  assert.equal(q("completion", x + 3).items[0].label, "value");
  assert.equal(q("completion", a + 2).items[0].documentation, "Make one item");
  assert.ok(q("semanticTokens/full").data.length > 10);
  open(text.replace("let y = lib.make()", "let y = x"));
  assert.equal(
    handle("callHierarchy/incomingCalls", { item: callee })[0].fromRanges
      .length,
    1,
  );
});
test("rename limits, highlights, collisions and protected text", () => {
  const text =
    "fn main() -> u8 {\n let count = 1\n // count\n count + count\n}\nfn other() {let count = 4}";
  const at = text.indexOf("count");
  const q = open(text);
  assert.ok(q("prepareRename", at));
  assert.equal(q("documentHighlight", at).length, 3);
  assert.equal(q("rename", at, { newName: "size" }).changes[uri].length, 3);
  for (const newName of ["fn", "other", "a.b", "_", "1"])
    assert.throws(() => q("rename", at, { newName }));
  for (const suffix of [
    "let count = 2",
    '"${count}"',
    "if true { count }",
    "obj.count",
    "match x { }",
  ]) {
    const code = "fn main() {let count = 1\n" + suffix + "\n}";
    assert.equal(open(code)("prepareRename", code.indexOf("count")), null);
  }
});
test("fix targets obsolete syntax only", () => {
  const q = open(
    'fn f() {\n let mut x = 1\n // let mut x = 1\n "let mut x = 1"\n}',
  );
  const edits = q("codeAction", 0, { context: { only: ["quickfix"] } });
  assert.equal(edits.length, 1);
  assert.equal(edits[0].edit.changes[uri][0].range.start.line, 1);
});
test("format selection keeps surrounding context", () => {
  const q = open("fn f(){\nlet a=1\nlet b=2\n}");
  const edits = q("rangeFormatting", 0, {
    range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } },
  });
  assert.equal(edits.length, 1);
  assert.equal(edits[0].newText, "    let a = 1");
});
test("do not infer the result of a chained expression from its first call", () => {
  const q = open(
    "namespace app\nfn main() {\n let x = lib.make().value\n x\n}",
  );
  assert.deepEqual(
    q("inlayHint").filter((h) => h.kind === 1),
    [],
  );
});
