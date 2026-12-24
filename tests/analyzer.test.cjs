const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { handle, pinWarning, ensureIndex } = require("../tools.cjs");

function temp(t) {
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "blood analyzer "),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("manifest warnings and lazy fuzzy symbols track unsaved edits", async (t) => {
  const dir = temp(t),
    rootUri = pathToFileURL(dir).href;
  const manifest = path.join(dir, "workspace.blood");
  fs.writeFileSync(
    manifest,
    '// toolchain: "0.0.18"\nWorkspace { toolchain: "0.0.20" }',
  );
  assert.match(pinWarning(rootUri, "0.0.21"), /0\.0\.20/);
  assert.equal(pinWarning(rootUri, "0.0.20"), undefined);
  assert.equal(pinWarning(rootUri, null), undefined);
  const file = path.join(dir, "demo.blood"),
    uri = pathToFileURL(file).href;
  fs.writeFileSync(file, "namespace demo\npub fn mark_all_read() {}");
  handle("initialize", { rootUri });
  const results = () => handle("workspace/symbol", { query: "mAr" });
  assert.equal(ensureIndex("textDocument/formatting"), undefined);
  assert.equal(results().length, 0);
  await ensureIndex("workspace/symbol");
  const matches = handle("workspace/symbol", { query: "mard" });
  assert.equal(matches[0].name, "mark_all_read");
  assert.equal(matches[0].location.range.start.line, 1);
  assert.equal(results().length, 0); // native substring match
  handle("textDocument/didOpen", {
    textDocument: { uri, text: "fn different() {}" },
  });
  assert.equal(handle("workspace/symbol", { query: "mard" }).length, 0);
  handle("shutdown");
});
if (
  fs.existsSync(
    path.join(path.dirname(require.resolve("../tools.cjs")), "downloads.cjs"),
  )
) {
  const { release, verify, install, ready, compilerVersion } = require("../downloads.cjs");
  const { summarize } = require("../hints.cjs");
  test("Analyzer, compiler and cache versions stay paired", () => {
    assert.equal(compilerVersion, "0.0.22");
    for (const platform of ["linux-x64", "win32-x64", "darwin-arm64"]) {
      const spec = release(platform);
      const official = release(platform, true);
      assert.ok(official.url.includes("/v0.0.22/"));
      assert.ok(official.dir.includes(compilerVersion));
      assert.ok(spec.dir.includes("0.1.3"));
      assert.match(spec.hash, /^[0-9a-f]{64}$/);
      assert.match(official.hash, /^[0-9a-f]{64}$/);
      if (platform === "darwin-arm64") {
        assert.ok(spec.url.includes("sharifhsn/blood-analyzer/releases/download/v0.1.3/"));
      } else {
        assert.ok(spec.url.includes("shardmods/blood-editor-tools/releases/download/analyzer-0.1.3-1/"));
        assert.ok(spec.dir.endsWith("0.1.3-1"));
      }
    }
  });
  test("release selection, hashes, offline caching and incomplete installs", (t) => {
    const win = release("win32-x64");
    assert.equal(win.binary, "blood-analyzer.exe");
    assert.match(
      win.url,
      /^https:\/\/github\.com\/shardmods\/blood-editor-tools\/releases\/download\/.+\.zip$/,
    );
    assert.match(win.hash, /^[0-9a-f]{64}$/);
    assert.notEqual(win.dir, release("win32-x64", true).dir);
    assert.equal(release("win32-arm64"), null);
    assert.equal(release("linux-arm64"), null);
    assert.equal(release("win32-x64", true).binary, "bin/blood.exe");
    assert.equal(release("darwin-arm64").hash.length, 64);
    const dir = temp(t),
      spec = { ...release("linux-x64"), dir };
    const prior = process.env.BLOOD_OFFLINE;
    process.env.BLOOD_OFFLINE = "1";
    t.after(() => {
      if (prior === undefined) delete process.env.BLOOD_OFFLINE;
      else process.env.BLOOD_OFFLINE = prior;
    });
    assert.throws(() => install(spec), /disabled/);
    for (const name of ["blood-analyzer", "blood"])
      fs.writeFileSync(path.join(dir, name), "abc", { mode: 0o700 });
    assert.equal(ready(spec), null);
    fs.mkdirSync(path.join(dir, "std-store"));
    fs.writeFileSync(path.join(dir, spec.store), "test");
    const file = install(spec);
    verify(
      file,
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.throws(() => verify(file, spec.hash), /checksum/);
  });
  test("ownership hints require a compiler function signature and structured paths", () => {
    assert.equal(summarize("**May read** `inbox`"), "");
    const sig = "```blood\npub fn mark()\n```\n\n";
    assert.equal(
      summarize(
        sig + "**May change** `inbox.count`\n\n**Result may borrow** `inbox`",
      ),
      "may change inbox.count · may borrow inbox",
    );
    assert.equal(
      summarize(sig + "**May change** [link](https://example.com)"),
      "",
    );
  });
}
