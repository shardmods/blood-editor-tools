"use strict";
const { execFile } = require("node:child_process");
const { fileURLToPath } = require("node:url");
const path = require("node:path");
const { compiler, versions } = require("./compiler.cjs");
const recipes = new Map([
  ["Check", ["check"]],
  ["Lint", ["lint"]],
  ["Build", ["build"]],
  ["Release build", ["build", "--release"]],
  ["Run project", ["run"]],
  ["All tests", ["test"]],
  ["Retry failed tests", ["test", "--failed"]],
  ["Benchmark", ["bench"]],
  ["Compiler version", ["--version"]],
  ["List toolchains", ["toolchain", "list"]],
]);
const management = {
  "Install version": "install",
  "Pin project version": "use",
  "Set user default": "default",
};
function selections(doc) {
  const result = [];
  // Match declarations in the code mask, then read the literal name from source.
  for (const m of doc.mask.matchAll(/\b(?:test|prop)\b|\bfn\s+main\s*\(/g)) {
    if (m[0].startsWith("fn"))
      result.push({ at: m.index, title: "Run project" });
    else {
      const match = doc.text
        .slice(m.index)
        .match(/^(?:test|prop)\s+"([^"\\$\r\n]+)"/);
      if (match)
        result.push({ at: m.index, title: "Run " + match[1], test: match[1] });
    }
  }
  return result;
}
function lens(uri, doc, position) {
  if (!doc.text.length) return [];
  const entries = [{ at: 0, title: "Blood tasks…" }, ...selections(doc)];
  return entries.map(({ at, title, test }) => {
    const start = position(doc.text, at);
    return {
      range: { start, end: { ...start, character: start.character + 1 } },
      command: {
        title,
        command: "blood.task",
        arguments: [uri, test ? "exact" : title, test],
      },
    };
  });
}
function menu(doc, offset) {
  const entries = new Map(recipes);
  entries.set("Test current file", ["test", "@file"]);
  entries.set("Preview lint fixes", ["lint", "--fix", "--dry-run", "@file"]);
  entries.set("File outline", ["map", "--outline", "@file"]);
  entries.set("Dependencies", ["map", "--deps", "@file"]);
  const ns = doc.mask.match(/^\s*namespace\s+([\w.]+)/m)?.[1];
  if (offset !== undefined) {
    const word = doc.mask.slice(0, offset).match(/[\w.]+$/)?.[0] || "";
    const rest = doc.mask.slice(offset).match(/^[\w.]*/)[0];
    const candidate = word + rest;
    if (/^[A-Za-z_]\w*(?:\.\w+)*$/.test(candidate)) {
      const sym =
        ns && !candidate.includes(".") ? ns + "." + candidate : candidate;
      entries.set("Callers of " + sym, ["show", "--callers", sym]);
      entries.set("Documentation for " + sym, ["show", "--sig", "--docs", sym]);
      entries.set("Expanded code for " + sym, ["show", "--expanded", sym]);
    }
  }
  return entries;
}
function codeActions(uri, doc, at) {
  const entries = menu(doc, at);
  const names = [...entries.keys()].filter(
    (k) => k.includes(" of ") || k.includes(" for "),
  );
  return [
    ...names,
    "Blood tasks…",
    "Test current file",
    "Preview lint fixes",
  ].map((name) => ({
    title: name,
    kind: name === "Blood tasks…" ? "refactor.blood" : "source.blood",
    command: {
      title: name,
      command: "blood.task",
      arguments: [uri, name, null, at],
    },
  }));
}
function run(file, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: 300000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: "1" },
      },
      (err, out, stderr) => {
        const output = (out + "\n" + stderr).trim();
        if (err) reject(new Error(output || err.message));
        else resolve(output || "Finished successfully.");
      },
    ).stdin.end();
  });
}
async function execute(params, docs, root, choose, notify) {
  if (params.command !== "blood.task") throw new Error("Unknown Blood command");
  const [uri, name, test, at] = params.arguments;
  const doc = docs.get(uri);
  if (!doc || !uri.startsWith("file:"))
    throw new Error("Open a saved Blood file first.");
  const file = fileURLToPath(uri);
  const cwd = root?.startsWith("file:")
    ? fileURLToPath(root)
    : path.dirname(file);
  const relative = path.relative(cwd, file);
  if (
    path.isAbsolute(relative) ||
    relative.startsWith(".." + path.sep) ||
    !file.endsWith(".blood")
  )
    throw new Error("Open the Blood workspace root first.");
  const target = "./" + relative;
  let bin = compiler();
  // Analyzer ships its own store, never use that compiler for user tasks.
  if (
    !bin &&
    (process.argv[2] === "--analyzer" || process.env.BLOOD_ANALYZER === "1")
  ) {
    const { install, release } = require("./downloads.cjs");
    bin = install(release(process.platform + "-" + process.arch, true));
  }
  if (!bin)
    throw new Error(
      "Blood is unavailable. Check BLOOD_EXECUTABLE or restart after installation.",
    );
  const choices = menu(doc, at);
  const action =
    name === "Blood tasks…"
      ? await choose("Blood tasks", [
          ...choices.keys(),
          ...Object.keys(management),
        ])
      : name;
  if (!action) return;
  let args;
  if (action === "exact") {
    if (!test || !selections(doc).some((x) => x.test === test))
      throw new Error("Test selection changed. Refresh and retry.");
    args = ["test", target, "-k", test, "--exact"];
  } else if (Object.hasOwn(management, action)) {
    let choices = versions();
    if (action === "Install version") {
      if (["1", "true"].includes(process.env.BLOOD_OFFLINE))
        throw new Error("Blood is offline.");
      const releases = await fetch(
        "https://api.github.com/repos/anomalyco/blood/releases?per_page=50",
        { signal: AbortSignal.timeout(15000) },
      );
      if (!releases.ok)
        throw new Error(
          "Could not retrieve Blood releases: " + releases.status,
        );
      choices = (await releases.json())
        .filter((r) => !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name))
        .map((r) => r.tag_name.slice(1));
    }
    if (!choices.length)
      throw new Error(
        "No managed versions available. Choose Install version first.",
      );
    const version = await choose(action, choices);
    if (!version || !choices.includes(version)) return;
    args = ["toolchain", management[action], version];
  } else {
    if (!choices.has(action)) throw new Error("Unknown or stale task.");
    args = choices.get(action).map((v) => (v === "@file" ? target : v));
  }
  if (
    require("node:fs").readFileSync(file, "utf8").replace(/\r\n/g, "\n") !==
    doc.text.replace(/\r\n/g, "\n")
  )
    throw new Error("Save this file before running a Blood task.");
  notify("Blood: " + (test || action) + "…", 4);
  let workingDir = cwd;
  if (["run", "build"].includes(args[0])) {
    for (
      let dir = path.dirname(file);
      dir !== cwd && dir !== path.dirname(dir);
      dir = path.dirname(dir)
    ) {
      if (require("node:fs").existsSync(path.join(dir, "package.blood"))) {
        workingDir = dir;
        break;
      }
    }
  }
  const output = await run(bin, args, workingDir);
  notify(output, 3);
  return output;
}
module.exports = { lens, codeActions, execute, selections };
