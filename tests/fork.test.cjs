const test = require("node:test");
const assert = require("node:assert/strict");
const { handle } = require("../tools.cjs");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");

test("opt-in delegates only overlapping features", (t) => {
  const prior = process.env.BLOOD_SHARIFHSN_LSP;
  t.after(() => {
    if (prior === undefined) delete process.env.BLOOD_SHARIFHSN_LSP;
    else process.env.BLOOD_SHARIFHSN_LSP = prior;
  });
  const init = () => handle("initialize", { capabilities: {} }).capabilities;
  delete process.env.BLOOD_SHARIFHSN_LSP;
  const normal = init();
  process.env.BLOOD_SHARIFHSN_LSP = process.execPath;
  let capabilities = { ...normal };
  t.mock.method(require("node:child_process"), "spawnSync", () => {
    const reply = JSON.stringify({ id: 1, result: { capabilities } });
    return {
      stdout: Buffer.from(
        "Content-Length: " + Buffer.byteLength(reply) + "\r\n\r\n" + reply,
      ),
    };
  });
  const fork = init();
  for (const name of [
    "completion",
    "signatureHelp",
    "inlayHint",
    "references",
    "documentHighlight",
    "rename",
    "semanticTokens",
  ]) {
    assert.ok(normal[name + "Provider"]);
    assert.equal(fork[name + "Provider"], undefined);
  }
  for (const name of [
    "documentFormatting",
    "documentRangeFormatting",
    "typeDefinition",
    "implementation",
    "callHierarchy",
    "codeAction",
    "executeCommand",
  ]) {
    assert.deepEqual(normal[name + "Provider"], fork[name + "Provider"]);
  }
  assert.equal(fork.textDocumentSync.save, false);
  capabilities = { referencesProvider: true };
  const partial = init();
  assert.equal(partial.referencesProvider, undefined);
  assert.deepEqual(partial.completionProvider, normal.completionProvider);
  capabilities = {};
  assert.deepEqual(init(), normal);
  delete process.env.BLOOD_SHARIFHSN_LSP;
  assert.deepEqual(init(), normal);
});

if (
  process.platform !== "win32" &&
  fs.existsSync(
    path.join(path.dirname(require.resolve("../tools.cjs")), "compiler.cjs"),
  )
)
  test("only lsp opts into a valid fork, including paths with spaces", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blood fork "));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const normal = path.join(dir, "official"),
      fork = path.join(dir, "fork");
    for (const file of [normal, fork])
      fs.writeFileSync(file, '#!/bin/sh\necho "$0" "$@"\n', { mode: 0o755 });
    function run(value, ...args) {
      const res = spawnSync(
        process.execPath,
        [require.resolve("../compiler.cjs"), ...args],
        {
          env: {
            ...process.env,
            BLOOD_EXECUTABLE: normal,
            BLOOD_SHARIFHSN_LSP: value,
          },
          encoding: "utf8",
        },
      );
      assert.equal(res.status, 0, res.stderr);
      return res.stdout.trim();
    }
    assert.equal(run(""), normal + " lsp");
    const fallback = spawnSync(
      process.execPath,
      [require.resolve("../compiler.cjs"), "--analyzer"],
      {
        env: {
          ...process.env,
          HOME: dir,
          BLOOD_OFFLINE: "1",
          BLOOD_EXECUTABLE: normal,
          BLOOD_SHARIFHSN_LSP: "",
        },
        encoding: "utf8",
      },
    );
    assert.equal(fallback.stdout.trim(), normal + " lsp");
    assert.match(fallback.stderr, /Using official Blood/);
    assert.equal(run(fork), fork + " lsp");
    assert.equal(run(fork, "lsp"), fork + " lsp");
    for (const arg of ["build", "test", "run", "check", "--version"])
      assert.equal(run(fork, arg), normal + " " + arg);
    for (const invalid of ["./fork", dir, fork + "-missing"])
      assert.equal(run(invalid), normal + " lsp");
  });
