let resolvedCompiler, sendMessage;
const running = new Map(),
  watchers = new Map();
function watchFolder(folder) {
  if (!sendMessage || watchers.has(folder) || watchers.size >= 1024) return;
  try {
    let timer;
    const queue = new Set();
    const watcher = fs.watch(folder, { persistent: false }, (_, name) => {
      if (!name || name.startsWith(".") || !name.endsWith(".blood")) return;
      queue.add(pathToFileURL(path.join(folder, name)).href);
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const uri of queue) disk(uri);
        queue.clear();
      }, 120);
    });
    watcher.on("error", () => {
      watcher.close();
      watchers.delete(folder);
    });
    watchers.set(folder, watcher);
  } catch {}
}
function fixes(doc, range) {
  const result = [];
  for (const m of doc.mask.matchAll(
    /\blet[ \t]+(mut[ \t]+)(?=[A-Za-z_]\w*\s*(?::|=))/g,
  )) {
    const start = position(doc.text, m.index + m[0].length - m[1].length);
    if (
      start.line < range.start.line ||
      start.line > (range.end || range.start).line
    )
      continue;
    result.push({
      range: {
        start,
        end: { ...start, character: start.character + m[1].length },
      },
      newText: "",
    });
  }
  return result;
}
function lintDiagnostics(file, json) {
  const results = [];
  for (const finding of json.findings || []) {
    const d = file.declarations.find(
      (d) => qualified(d.ns, d.name) === finding.def_name,
    );
    if (!d) continue;
    results.push({
      range: d.range,
      source: "blood lint",
      code: finding.rule,
      severity: finding.severity === "warning" ? 2 : 3,
      message: [finding.message, finding.suggestion].filter(Boolean).join("\n"),
    });
  }
  return results;
}
function clearLint(uri) {
  const job = running.get(uri);
  if (job) {
    clearTimeout(job.timer);
    job.child?.kill();
    running.delete(uri);
  }
  sendMessage?.({
    method: "textDocument/publishDiagnostics",
    params: { uri, diagnostics: [] },
  });
}
function onSave(uri) {
  clearLint(uri);
  if (
    !sendMessage ||
    !root?.startsWith("file:") ||
    !uri.startsWith("file:") ||
    !docs.has(uri) ||
    process.env.BLOOD_LINT_ON_SAVE === "0"
  )
    return;
  const cwd = fileURLToPath(root),
    file = fileURLToPath(uri),
    rel = path.relative(cwd, file);
  if (
    !rel.endsWith(".blood") ||
    path.isAbsolute(rel) ||
    rel.startsWith(".." + path.sep)
  )
    return;
  const job = {};
  running.set(uri, job);
  job.timer = setTimeout(() => {
    const bin = compiler() || resolvedCompiler;
    if (!bin) return;
    const saved = () => {
      try {
        return (
          fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") ===
          docs.get(uri).text.replace(/\r\n/g, "\n")
        );
      } catch {
        return false;
      }
    };
    if (!saved()) return;
    job.child = require("node:child_process").execFile(
      bin,
      ["--json", "lint", "./" + rel],
      { cwd, timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
      (error, out) => {
        if (running.get(uri) !== job) return;
        running.delete(uri);
        // Blood exits 1 for valid lint warnings.
        if ((error && error.code !== 1) || !saved()) return;
        try {
          const diagnostics = lintDiagnostics(files.get(uri), JSON.parse(out));
          if (diagnostics.length)
            sendMessage({
              method: "textDocument/publishDiagnostics",
              params: { uri, diagnostics },
            });
        } catch {}
      },
    );
    job.child.stdin.end();
  }, 280);
}
