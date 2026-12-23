const test = require("node:test");
const assert = require("node:assert/strict");
const { handle } = require("../tools.cjs");
const { execute } = require("../actions.cjs");
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { tmpdir } = require("node:os");

test("only real declarations get run buttons and exact tests are file scoped", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "blood test "));
  const old = process.env.BLOOD_EXECUTABLE;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    if (old === undefined) delete process.env.BLOOD_EXECUTABLE;
    else process.env.BLOOD_EXECUTABLE = old;
  });
  const file = path.join(dir, "a b.blood");
  const text =
    'namespace demo\n// test "fake" {}\nfn main() {}\ntest "math" {}\ntest "math extended" {}\n';
  writeFileSync(file, text);
  const uri = pathToFileURL(file).href;
  const textDocument = { uri };
  handle("textDocument/didOpen", { textDocument: { uri, text } });
  const lenses = handle("textDocument/codeLens", { textDocument });
  assert.deepEqual(
    lenses.map((l) => l.command.title),
    ["Blood tasks…", "Run project", "Run math", "Run math extended"],
  );
  const docs = new Map([[uri, { text, mask: text }]]);
  const fake = path.join(dir, "blood");
  writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  process.env.BLOOD_EXECUTABLE = fake;
  const run = (cmd) =>
    execute(
      cmd,
      docs,
      pathToFileURL(dir).href,
      () => null,
      () => {},
    );
  assert.equal(
    await run(lenses[2].command),
    "test\n./a b.blood\n-k\nmath\n--exact",
  );
  await assert.rejects(
    run({ command: "blood.task", arguments: [uri, "exact", "fake name"] }),
    /changed/,
  );
  writeFileSync(file, "changed");
  await assert.rejects(run(lenses[2].command), /Save/);
});

test("symbol actions use namespace and ignore comments", () => {
  const text = "namespace shop\nfn total() {}\n// example";
  const textDocument = { uri: "file:///shop.blood", text };
  handle("textDocument/didOpen", { textDocument });
  const titles = (line) =>
    handle("textDocument/codeAction", {
      textDocument,
      range: { start: { line, character: 5 } },
    }).map((a) => a.title);
  assert.ok(titles(1).includes("Callers of shop.total"));
  assert.ok(!titles(2).some((t) => t.startsWith("Callers")));
});
test("run and build use the owning package inside a workspace", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "blood-package-"));
  const old = process.env.BLOOD_EXECUTABLE;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    if (old === undefined) delete process.env.BLOOD_EXECUTABLE;
    else process.env.BLOOD_EXECUTABLE = old;
  });
  const pkg = path.join(dir, "pkg");
  require("node:fs").mkdirSync(pkg);
  writeFileSync(path.join(pkg, "package.blood"), "");
  const file = path.join(pkg, "main.blood");
  const text = "pub fn main() -> u8 { 0 }";
  writeFileSync(file, text);
  const uri = pathToFileURL(file).href;
  const bin = path.join(dir, "blood");
  writeFileSync(bin, "#!/bin/sh\npwd\n", { mode: 0o755 });
  process.env.BLOOD_EXECUTABLE = bin;
  for (const name of ["Run project", "Build"])
    assert.equal(
      await execute(
        { command: "blood.task", arguments: [uri, name] },
        new Map([[uri, { text, mask: text }]]),
        pathToFileURL(dir).href,
        () => null,
        () => {},
      ),
      pkg,
    );
});
