const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { pathToFileURL } = require("node:url");
const { handle, position } = require("../tools.cjs");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "blood-edit-"),
);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const uri = (name) => pathToFileURL(path.join(dir, name + ".blood")).href;
handle("initialize", { rootUri: pathToFileURL(dir).href, capabilities: {} });
function query(text, name = "main") {
  const textDocument = { uri: uri(name), text };
  handle("textDocument/didOpen", { textDocument });
  return (m, i = text.length, params = {}) =>
    handle("textDocument/" + m, {
      textDocument,
      position: position(text, i),
      range: { start: position(text, 0), end: position(text, text.length) },
      ...params,
    });
}
test("cross-namespace edits include newly created files and preserve strings, fields and unrelated namespaces", () => {
  const src =
    "namespace app\npub fn answer() -> u8 { 1 }\nfn run(){ answer() }";
  const q = query(src);
  fs.writeFileSync(
    path.join(dir, "other.blood"),
    'namespace other\nfn answer() { app.answer() }\n// app.answer()\nfn f(){ answer() obj.answer() "app.answer()" }',
  );
  const go = (newName) => q("rename", src.indexOf("answer"), { newName });
  const edits = go("readValue").changes;
  assert.equal(edits[uri("main")].length, 2);
  assert.equal(edits[uri("other")].length, 1);
  assert.throws(() => go("run"));
  assert.throws(() => go("fn"));
  fs.writeFileSync(
    path.join(dir, "other.blood"),
    "namespace other\nfn f(){ app.answer() app.answer() }",
  );
  assert.equal(go("newAnswer").changes[uri("other")].length, 2);
  query('namespace other\nfn f(){ "${app.answer()}" }', "other");
  assert.throws(() => go("newAnswer"), /interpolation/);
  query("namespace app\nfn f(){ let answer = 4\n answer }", "other");
  assert.throws(() => go("newAnswer"), /shadow/);
  query("namespace other\nfn f(){}", "other");
  assert.equal(Object.keys(go("newAnswer").changes).length, 1);
});
test("attributes, derive filters, effect and failure clauses, type positions", () => {
  const labels = (s) =>
    query("namespace app\nservice Clock {}\nenum Error {}\nfn nope() {}\n" + s)(
      "completion",
    ).items.map((x) => x.label);
  assert.deepEqual(labels("@der"), ["derive"]);
  assert.ok(!labels("@derive(Copy, ").includes("Copy"));
  assert.ok(labels("@derive(Copy, ").includes("Eq"));
  assert.ok(labels("fn f() needs { Cl").includes("Clock"));
  assert.ok(labels("fn f() fails { Er").includes("Error"));
  assert.ok(!labels("fn f(x: ").includes("nope"));
  assert.ok(!labels("fn f() needs { ").includes("Error"));
  assert.deepEqual(labels("// @der"), []);
});
test("contextual fixes avoid literals, comments and user-defined len fields", () => {
  const text =
    'namespace demo\n@derive(Clone, Copy, Copy)\nstruct Data {len: u8}\nfn f(s: str, d: Data) {\n let mut x = s.len\n std::sys::Stdio\n d.len\n "// std::abc" // let mut x = d.len\n}';
  const q = query(text);
  const actions = q("codeAction", 0, { context: { only: ["quickfix"] } });
  const replacements = actions
    .map((a) => a.edit.changes[uri("main")][0].newText)
    .sort();
  assert.deepEqual(replacements, ["", "()", "@derive(Copy)", "std.sys.Stdio"]);
  assert.equal(
    q("codeAction", 0, {
      range: { start: { line: 3, character: 0 } },
      context: { only: ["refactor"] },
    }).filter((a) => a.title.startsWith("Add a test")).length,
    1,
  );
});

test("struct literals skip initialized fields and enum values match the declared type", () => {
  const labels = (s) =>
    query(
      "namespace app\nstruct Pair {left: u8, right: u8}\nenum Color {Red, Green}\nfn go() {\n" +
        s,
    )("completion").items.map((x) => x.label);
  assert.deepEqual(labels("let pair = Pair { left: 1, "), ["right"]);
  assert.deepEqual(labels("let color: Color = .G"), ["Green"]);
});
test("offer namespace fix in JetBrains rewrite-only requests and first in the unfiltered menu", () => {
  const q = query("namespace demo\nfn f(){std::sys::Stdio}");
  for (const only of [undefined, ["refactor.rewrite", "source.blood"]]) {
    const [a] = q("codeAction", 0, { context: { only } });
    assert.equal(a.edit.changes[uri("main")][0].newText, "std.sys.Stdio");
  }
});
test("provide suggests providers, wrap preserves selected lines and newline style", () => {
  const src =
    "namespace app\r\nlayer Live = {}\r\nfn f(){\r\n    a()\r\n    b()\r\n}";
  const q = query(src);
  const a = q("codeAction", 0, {
    range: { start: { line: 3, character: 4 }, end: { line: 4, character: 7 } },
    context: { only: ["refactor.rewrite"] },
  }).find((a) => a.title.startsWith("Wrap"));
  assert.equal(
    a.edit.changes[uri("main")][0].newText,
    "provide { std.sys.Host } {\r\n        a()\r\n        b()\r\n    }",
  );
  assert.ok(
    query(src + "\nprovide { ")("completion").items.some(
      (i) => i.label === "Live",
    ),
  );
});
