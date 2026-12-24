// Blood Editor Tools. Shared with the Zed extension, plus LSP task controls.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
// ADAPTER
const docs = new Map(),
  index = new Map();
const keywords =
  "namespace pub priv fn struct enum trait impl type const test prop service shareable extern default layer bundle linear dyn requires ensures needs fails where let mut move view is in from catch provide defer errdefer if else match loop while for continue return break try assert fail scope fork all race race_ok with_timeout true false self Self".split(
    " ",
  );
const types =
  "u8 u16 u32 u64 u128 i8 i16 i32 i64 i128 f32 f64 bool char str Vec Map Option Result".split(
    " ",
  );
const templates = {
  fn: "pub fn ${1:name}(${2:args}) -> ${3:u8} {\n\t$0\n}",
  test: 'test "${1:name}" {\n\tassert ${0:true}\n}',
  struct: "pub struct ${1:Name} {\n\t${2:field}: ${0:str}\n}",
  match:
    "match ${1:value} {\n\t.Some(${2:x}) => ${3:x}\n\t.None => ${0:return}\n}",
  for: "for ${1:item} in ${2:items} {\n\t$0\n}",
  main: "pub fn main() -> u8 {\n\t${0:0}\n}",
  guard: "let .Some(${1:value}) = ${2:option} else { ${0:return} }",
};

// Strip non-code without moving UTF-16 offsets. Treat interpolation as part
// of the enclosing string, including nested strings in the expression.
function scan(text) {
  const regions = [];
  let i = 0,
    valid = true;
  function quote(depth) {
    if (depth > 64) {
      valid = false;
      i = text.length;
      return;
    }
    const raw = text[i] === "r" && text.slice(i).match(/^r(#*)"/);
    const block = text.startsWith('"""', i);
    if (raw || block) {
      const delim = block ? '"""' : '"' + raw[1];
      const end = text.indexOf(delim, i + (block ? 3 : raw[0].length));
      if (end < 0) {
        valid = false;
        i = text.length;
      } else i = end + delim.length;
      return;
    }
    const q = text[i++];
    while (i < text.length && text[i] !== "\n") {
      if (text[i] === q) {
        i++;
        return;
      }
      if (text[i] === "\\" || text.startsWith("$$", i)) {
        i += 2;
        continue;
      }
      if (q === '"' && text.startsWith("${", i)) {
        i += 2;
        code(depth + 1);
        continue;
      }
      i++;
    }
    valid = false;
  }
  function code(depth) {
    let braces = 0;
    while (i < text.length) {
      const start = i;
      if (text.startsWith("//", i) || (!i && text.startsWith("#!"))) {
        i = text.indexOf("\n", i);
        if (i < 0) i = text.length;
      } else if (
        text[i] === '"' ||
        text[i] === "'" ||
        (text[i] === "r" &&
          /^r#*"/.test(text.slice(i)) &&
          !/\w/.test(text[i - 1] || ""))
      ) {
        quote(depth);
      } else {
        if (text[i] === "{") braces++;
        if (text[i++] === "}" && depth && !braces--) return;
        continue;
      }
      if (!depth) regions.push([start, i]);
    }
    if (depth) valid = false;
  }
  code(0);
  let p = 0,
    mask = "";
  for (const [a, b] of regions) {
    mask += text.slice(p, a) + text.slice(a, b).replace(/[^\r\n]/g, " ");
    p = b;
  }
  return { mask: mask + text.slice(p), regions, valid };
}

function format(text, options = {}) {
  const { mask, regions, valid } = scan(text);
  if (!valid) return text;
  const unit =
    options.insertSpaces === false
      ? "\t"
      : " ".repeat(Math.min(16, Math.max(1, options.tabSize || 4)));
  const stack = [],
    close = { ")": "(", "]": "[", "}": "{" };
  const lines = text.split("\n"),
    masked = mask.split("\n");
  let offset = 0,
    region = 0;
  const result = [];
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n],
      clean = masked[n],
      base = offset;
    offset += line.length + 1;
    while (region < regions.length && regions[region][1] <= base) region++;
    const inside = region < regions.length && regions[region][0] < base;
    let indent = stack.length;
    const first = line.search(/\S/);
    if (first >= 0 && close[clean[first]]) indent--;
    const edits = new Set();
    for (const m of clean.matchAll(
      /\.\.=|<<=|>>=|->|=>|==|!=|>=|<=|[+\-*\/%&|^]=|::|[{}()[\],:=]/g,
    )) {
      const op = m[0],
        k = m.index,
        end = k + op.length;
      if ("([{".includes(op)) stack.push(op);
      if (close[op] && stack.pop() !== close[op]) return text;
      if (op === "..=" || op === "::" || "()[]".includes(op)) continue;
      if (op === "=" && /[<>!=]/.test(clean[k - 1])) continue;
      if (
        !",:".includes(op) &&
        k > 0 &&
        !/[\s([{]/.test(line[k - 1]) &&
        (op !== "{" || /[\w)\]>]/.test(line[k - 1]))
      )
        edits.add(k);
      if (end < line.length && !/[\s,;)}\].?]/.test(line[end]) && op !== "}")
        edits.add(end);
    }
    if (inside) {
      result.push(line);
      continue;
    }
    let out = line;
    for (const k of [...edits].sort((a, b) => b - a))
      out = out.slice(0, k) + " " + out.slice(k);
    // Keep trailing bytes on lines opening multiline literals.
    let last = region;
    while (last + 1 < regions.length && regions[last + 1][0] < offset) last++;
    const multiline = regions[last]?.[0] < offset && regions[last][1] >= offset;
    const cr = line.endsWith("\r") ? "\r" : "";
    out = out.trimStart();
    if (!multiline) out = out.trimEnd() + cr;
    result.push((first < 0 ? "" : unit.repeat(Math.max(0, indent))) + out);
  }
  if (stack.length) return text;
  return result.join("\n");
}

function position(text, offset) {
  const lines = text.slice(0, offset).split("\n");
  return { line: lines.length - 1, character: lines.at(-1).length };
}
function offset(text, p) {
  let i = 0;
  for (let line = 0; line < p.line; line++) {
    i = text.indexOf("\n", i) + 1;
    if (!i) return text.length;
  }
  return Math.min(text.length, i + p.character);
}
function params(args) {
  const parts = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i <= args.length; i++) {
    if (i === args.length || (!depth && args[i] === ",")) {
      const label = args.slice(start, i).trim();
      if (label) parts.push({ label, name: label.match(/(\w+)\s*:/)?.[1] });
      start = i + 1;
    } else if ("<([{".includes(args[i])) depth++;
    else if (">)]}".includes(args[i]) && depth) depth--;
  }
  return parts;
}
function symbols(mask) {
  const ns = mask.match(/^\s*namespace\s+([\w.]+)/m)?.[1] || "";
  const items = [];
  for (const m of mask.matchAll(
    /\b(fn|struct|enum|trait|service|type|const|layer|bundle)\s+((?:r#)?\w+(?:\.(?:r#)?\w+)*)/g,
  )) {
    const names = m[2].split("."),
      label = names.pop(),
      owner = names.join(".");
    const line = mask
      .slice(m.index, m.index + 500)
      .split(/[\n{]/)[0]
      .trim();
    const item = {
      label,
      ns,
      owner,
      kind: { fn: 3, struct: 22, enum: 13, trait: 8, const: 21 }[m[1]] || 7,
      detail: line,
    };
    if (m[1] === "fn") {
      const args = line.match(/\(([^)]*)\)/);
      if (args) item.params = params(args[1]);
    }
    items.push(item);
    if (m[1] === "struct" || m[1] === "enum") {
      const body = mask
        .slice(m.index + m[0].length)
        .match(/^[^{;]*\{([^{}]*)\}/);
      if (!body) continue;
      const pattern =
        m[1] === "struct"
          ? /(?:^|[,\n])\s*(?:pub\s+|priv\s+)?(\w+)\s*:\s*([^,\n]+)/g
          : /(?:^|[,\n])\s*(\w+)/g;
      for (const field of body[1].matchAll(pattern))
        items.push({
          label: field[1],
          kind: field[2] ? 5 : 20,
          owner: label,
          ns,
          detail: field[0].replace(/^,/, "").trim(),
        });
    }
  }
  return items;
}

function update(uri, text, open = true) {
  const { mask, regions, valid } = scan(text);
  const items = symbols(mask);
  const file = analyze(uri, text, mask, valid);
  file.source = text;
  file.interpolations = regions
    .filter(([a]) => text[a] === '"')
    .map(([a, b]) => text.slice(a, b))
    .filter((s) => s.includes("$"));
  files.set(uri, file);
  symbolsByName = null;
  for (const d of file.declarations) {
    const pre = text.slice(Math.max(0, d.at - 2000), d.at);
    const comments = pre.match(
      /((?:^[ \t]*\/\/[^\n]*\n)+)[ \t]*(?:(?:pub|priv|linear)\s+)*\w+\s+$/m,
    );
    const item = items.find((i) => !i.owner && i.label === d.name);
    if (item && comments && comments.index + comments[0].length === pre.length)
      item.documentation = comments[1].replace(/^[ \t]*\/\/\/? ?/gm, "").trim();
  }
  index.set(uri, items);
  if (open) docs.set(uri, { text, mask, regions });
}
function disk(uri) {
  if (!uri.startsWith("file:") || docs.has(uri)) return;
  try {
    const file = fileURLToPath(uri);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 512 * 1024) {
      index.delete(uri);
      files.delete(uri);
      symbolsByName = null;
      return;
    }
    const text = fs.readFileSync(file, "utf8");
    if (files.get(uri)?.source !== text) update(uri, text, false);
  } catch {
    index.delete(uri);
    files.delete(uri);
    symbolsByName = null;
  }
}
let indexing;
function ensureIndex(method) {
  if (
    root &&
    /^(workspace\/symbol|callHierarchy\/.*|textDocument\/(completion|signatureHelp|references|implementation|typeDefinition|prepareCallHierarchy|inlayHint|codeAction|rename|prepareRename))$/.test(
      method,
    )
  )
    return (indexing ??= workspace(root).catch((e) =>
      console.error(e.message),
    ));
}
function fuzzySymbols(query) {
  const needle = query.trim().toLowerCase();
  if (!needle || needle.length > 128) return [];
  const matches = [];
  for (const file of files.values()) {
    for (const d of file.declarations) {
      const name = d.name.toLowerCase();
      // Native workspace symbols already cover literal substring matches.
      if (name.includes(needle)) continue;
      let i = 0,
        cost = 0;
      for (const c of needle) {
        const at = name.indexOf(c, i);
        if (at < 0) {
          i = -1;
          break;
        }
        cost += (at - i) * (i === 0 ? 4 : 1);
        i = at + 1;
      }
      if (i !== -1)
        matches.push({
          cost,
          symbol: {
            name: d.name,
            containerName: d.ns,
            kind:
              { fn: 12, struct: 23, enum: 10, trait: 11, const: 14 }[d.kind] ||
              5,
            location: { uri: d.uri, range: d.range },
          },
        });
    }
  }
  return matches
    .sort(
      (a, b) => a.cost - b.cost || a.symbol.name.localeCompare(b.symbol.name),
    )
    .slice(0, 100)
    .map((m) => m.symbol);
}
function pinWarning(uri, version) {
  if (!version || !uri?.startsWith("file:")) return;
  for (const name of ["workspace.blood", "package.blood"]) {
    try {
      const file = path.join(fileURLToPath(uri), name);
      if (fs.statSync(file).size > 524288) continue;
      const text = fs.readFileSync(file, "utf8");
      const match = /\btoolchain\s*:\s*"v?(\d+\.\d+\.\d+)"/.exec(
        text.replace(/\/\/[^\n]*/g, ""),
      );
      if (match && match[1] !== version)
        return (
          "Blood Analyzer targets Blood " +
          version +
          ". This project pins " +
          match[1] +
          ". Diagnostics may differ from builds."
        );
      return;
    } catch {}
  }
}
async function workspace(root) {
  if (!root?.startsWith("file:")) return;
  const dir = fileURLToPath(root);
  if (dir === path.parse(dir).root || dir === process.env.HOME) return;
  const queue = [dir];
  let files = 0,
    directories = 0;
  while (queue.length && files < 2000 && directories++ < 1500) {
    const folder = queue.shift();
    watchFolder(folder);
    const entries = await fs.promises
      .readdir(folder, { withFileTypes: true })
      .catch(() => []);
    for (const e of entries) {
      if (
        e.name.startsWith(".") ||
        ["node_modules", "target", "vendor", "build"].includes(e.name)
      )
        continue;
      const file = path.join(folder, e.name);
      if (e.isDirectory()) queue.push(file);
      if (e.isFile() && file.endsWith(".blood")) {
        disk(pathToFileURL(file).href);
        if (++files >= 2000) return;
        if (files % 16 === 0)
          await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }
}
// The release ships its public API in share/skill/std.sig. Keep a separate
// lookup by owner so ordinary completions never enumerate the entire SDK.
const library = new Map(),
  libraryCalls = new Map();
function readLibrary(source) {
  function add(owner, item) {
    if (!library.has(owner)) library.set(owner, new Map());
    library.get(owner).set(item.label, item);
  }
  for (const line of source.split("\n")) {
    const m = line
      .replace(/ default [\w.]+\./, ".")
      .match(
        /^(fn|struct|enum|trait|service|layer|type|const) (std(?:\.\w+)+)/,
      );
    if (!m) continue;
    const names = m[2].split("."),
      label = names.pop(),
      owner = names.join(".");
    for (let i = 1; i < names.length; i++) {
      const parent = names.slice(0, i).join(".");
      if (!library.get(parent)?.has(names[i]))
        add(parent, { label: names[i], kind: 9 });
    }
    const item = { label, detail: line, kind: m[1] === "fn" ? 3 : 7 };
    const args = m[1] === "fn" && line.match(/\(([^()]*)\)/);
    if (args) {
      item.params = params(args[1]);
      libraryCalls.set(m[2], item);
    }
    add(owner, item);
  }
}
function loadLibrary() {
  const { HOME, BLOOD_HOME, BLOOD_EXECUTABLE, PATH, XDG_DATA_HOME } =
    process.env;
  const home = HOME || require("node:os").homedir();
  const candidates = [
    compiler(),
    BLOOD_EXECUTABLE?.startsWith("~/")
      ? path.join(home, BLOOD_EXECUTABLE.slice(2))
      : BLOOD_EXECUTABLE,
    ...(PATH || "")
      .split(path.delimiter)
      .filter(Boolean)
      .map((d) => path.join(d, "blood")),
    path.join(BLOOD_HOME || path.join(home, ".blood"), "bin/blood"),
    path.join(home, ".blood/default/blood"),
    path.join(home, ".local/blood/blood"),
    path.join(home, ".local/bin/blood"),
  ];
  for (const base of [
    path.join(XDG_DATA_HOME || path.join(home, ".local/share"), "zed"),
    path.join(home, "Library/Application Support/Zed"),
  ]) {
    const dir = path.join(base, "extensions/work/blood");
    try {
      const current = fs
        .readFileSync(path.join(dir, "active.txt"), "utf8")
        .trim();
      if (/^blood-\d+\.\d+\.\d+$/.test(current))
        candidates.push(path.join(dir, current, "blood"));
    } catch {}
  }
  for (const bin of candidates) {
    if (!bin) continue;
    if (!resolvedCompiler && path.isAbsolute(bin) && fs.existsSync(bin))
      resolvedCompiler = bin;
    try {
      const file = path.join(
        path.dirname(fs.realpathSync(bin)),
        bin.endsWith("blood.exe")
          ? "../share/blood/skill/std.sig"
          : "share/skill/std.sig",
      );
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size < 4 * 1024 * 1024) {
        resolvedCompiler = fs.realpathSync(bin);
        readLibrary(fs.readFileSync(file, "utf8"));
        return;
      }
    } catch {}
  }
}

function complete(doc, at, items, snippets, file) {
  if (
    doc.regions.some(
      ([a, b]) =>
        a < at && (at < b || (at === b && doc.text.startsWith("//", a))),
    )
  )
    return [];
  const before = doc.mask.slice(0, at);
  const match = before.match(/([\w.]+)\.(\w*)$/);
  const prefix = match ? match[2] : before.match(/\w*$/)[0];
  const found = new Map();
  function add(item) {
    if (!item.label.startsWith(prefix) || found.has(item.label)) return;
    const { label, kind, detail, insertText, insertTextFormat } = item;
    found.set(label, {
      label,
      kind,
      detail,
      insertText,
      insertTextFormat,
      documentation: item.documentation,
    });
  }
  if (!match && contextual(before, items, add, snippets, file))
    return [...found.values()].slice(0, 250);
  if (match) {
    const name = match[1];
    let receiver = name;
    const binding = file.locals.find(
      (l) => l.simple && l.name === name && l.at < at && l.fn.end > at,
    );
    if (binding) receiver = inferred(file, binding)?.split(".").pop() || name;
    if (!binding)
      for (const m of before.matchAll(
        /\b(\w+)\s*(?::\s*(?:view\s+)?|=\s*)([A-Z]\w*)/g,
      ))
        if (m[1] === name) receiver = m[2];
    for (const item of items) {
      if (item.owner === receiver || (!item.owner && item.ns === name))
        add(item);
      if (item.ns.startsWith(name + "."))
        add({ label: item.ns.slice(name.length + 1).split(".")[0], kind: 9 });
    }
    const owner = library.has(receiver) ? receiver : "std." + receiver;
    for (const entry of library.get(owner)?.values() || []) add(entry);
    const std = {
      std: ["sys", "mem", "os", "bytes", "str", "math"],
      "std.sys": ["Stdio", "Fs", "IoError"],
      "std.sys.Stdio": ["write_out", "write_err"],
      "std.os": ["args"],
      "std.mem": ["take", "replace"],
      Vec: ["new"],
      Map: ["new"],
      Option: ["Some", "None"],
      Result: ["Ok", "Err"],
    };
    for (const label of std[name] || [])
      add({ label, kind: 9, detail: "Blood built-in" });
  } else {
    const scope = before.slice(Math.max(0, before.lastIndexOf("\n}")));
    for (const m of scope.matchAll(/\blet\s+(\w+)|\b(\w+)\s*:\s*[\w[]/g))
      add({ label: m[1] || m[2], kind: 6 });
    for (const item of items) {
      if (!item.owner) add(item);
      if (item.ns) add({ label: item.ns.split(".")[0], kind: 9 });
    }
    add({ label: "std", kind: 9 });
    for (const label of keywords) add({ label, kind: 14 });
    for (const label of types) add({ label, kind: 7 });
    if (snippets)
      for (const [label, insertText] of Object.entries(templates))
        add({
          label: label + " …",
          kind: 15,
          insertText,
          insertTextFormat: 2,
          detail: "Blood snippet",
        });
  }
  return [...found.values()].slice(0, 250);
}

// Only offer call hints when a function has an unambiguous declaration.
function calls(mask, items, limit) {
  const functions = new Map(),
    stack = [],
    hints = [];
  for (const item of items)
    if (item.params)
      functions.set(item.label, functions.has(item.label) ? null : item);
  for (const token of mask
    .slice(0, limit)
    .matchAll(/[()[\]{},]|[^\s()[\]{},]+/g)) {
    const part = token[0],
      k = token.index,
      frame = stack.at(-1);
    if (part === ",") {
      if (frame) {
        frame.arg++;
        frame.start = true;
      }
      continue;
    }
    if ([")", "]", "}"].includes(part)) {
      stack.pop();
      continue;
    }
    if (frame?.start) {
      const name = frame.fn?.params[frame.arg]?.name;
      if (name && name !== part && !name.startsWith("_"))
        hints.push({ at: k, name });
      frame.start = false;
    }
    if (["(", "[", "{"].includes(part)) {
      const prev = mask.slice(Math.max(0, k - 120), k);
      const name =
        part === "(" &&
        !/\bfn\s+[\w.]+\s*$/.test(prev) &&
        prev.match(/([\w.]+)\s*$/)?.[1];
      stack.push({
        fn:
          libraryCalls.get(name) ||
          (name ? functions.get(name.split(".").at(-1)) : undefined),
        arg: 0,
        start: true,
      });
    }
  }
  return { hints, active: stack.reverse().find((f) => f.fn) };
}
let snippets = false,
  root;
// Each editor starts two independent clients. Ask the configured binary
// about its capabilities without sending project data or opening files.
function forkCapabilities() {
  const bin = forkServer();
  if (!bin) return {};
  const frames = [
    {
      id: 1,
      method: "initialize",
      params: { processId: null, rootUri: null, capabilities: {} },
    },
    { method: "initialized", params: {} },
    { id: 2, method: "shutdown", params: null },
    { method: "exit" },
  ].map((message) => {
    const json = JSON.stringify({ jsonrpc: "2.0", ...message });
    return "Content-Length: " + Buffer.byteLength(json) + "\r\n\r\n" + json;
  });
  const result = require("node:child_process").spawnSync(bin, ["lsp"], {
    input: frames.join(""),
    env: serverEnv(bin),
    timeout: 5000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  let data = result.stdout;
  while (data?.length) {
    const end = data.indexOf("\r\n\r\n");
    if (end < 0) break;
    const size = Number(
      data.toString("ascii", 0, end).match(/Content-Length:\s*(\d+)/i)?.[1],
    );
    if (!size || end + 4 + size > data.length) break;
    try {
      const reply = JSON.parse(data.toString("utf8", end + 4, end + 4 + size));
      if (reply.id === 1 && reply.result?.capabilities)
        return reply.result.capabilities;
    } catch {
      break;
    }
    data = data.subarray(end + 4 + size);
  }
  console.error(
    "Could not read Blood fork capabilities. Keeping Editor Tools enabled.",
  );
  return {};
}
let forkLint = false,
  forkFixes = false;
function handle(method, p = {}) {
  if (method === "shutdown") {
    stopDebugger();
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
    for (const job of running.values()) {
      clearTimeout(job.timer);
      job.child?.kill();
    }
    running.clear();
    return null;
  }
  if (method === "initialize") {
    indexing = undefined;
    root = p.rootUri || p.workspaceFolders?.[0]?.uri;
    snippets =
      !!p.capabilities?.textDocument?.completion?.completionItem
        ?.snippetSupport;
    const native = forkCapabilities();
    forkLint = Boolean(
      native.referencesProvider &&
      native.completionProvider &&
      native.inlayHintProvider,
    );
    forkFixes = Boolean(native.codeActionProvider);
    const response = {
      capabilities: {
        textDocumentSync: { openClose: true, change: 1, save: true },
        semanticTokensProvider: {
          legend: { tokenTypes: legend, tokenModifiers: ["declaration"] },
          full: true,
        },
        workspaceSymbolProvider: true,
        referencesProvider: true,
        documentHighlightProvider: true,
        renameProvider: { prepareProvider: true },
        typeDefinitionProvider: true,
        implementationProvider: true,
        callHierarchyProvider: true,
        codeActionProvider: {
          codeActionKinds: actions
            ? ["quickfix", "source.blood", "refactor.blood", "refactor.rewrite"]
            : ["quickfix", "refactor.blood", "refactor.rewrite"],
        },
        ...(actions
          ? {
              codeLensProvider: { resolveProvider: false },
            }
          : {}),
        executeCommandProvider: {
          commands: actions ? ["blood.task", "blood.debug"] : ["blood.debug"],
        },
        completionProvider: { triggerCharacters: [".", "@", ":", "{"] },
        signatureHelpProvider: { triggerCharacters: ["(", ","] },
        inlayHintProvider: true,
        documentFormattingProvider: true,
        documentRangeFormattingProvider: true,
      },
    };
    if (forkLint) response.capabilities.textDocumentSync.save = false;
    {
      // The pinned fork provides these features from checked compiler data.
      // In particular, never offer an unchecked second edit after a refusal.
      for (const key of [
        "semanticTokensProvider",
        "referencesProvider",
        "documentHighlightProvider",
        "renameProvider",
        "completionProvider",
        "signatureHelpProvider",
        "inlayHintProvider",
      ]) {
        if (native[key]) delete response.capabilities[key];
      }
    }
    return response;
  }
  if (method === "initialized") {
    loadLibrary();
    const state = status();
    const warning = state.warning || pinWarning(root, state.version);
    if (warning)
      sendMessage?.({
        method: "window/showMessage",
        params: { type: 2, message: warning },
      });
    return;
  }
  if (method === "workspace/symbol") return fuzzySymbols(p.query || "");
  if (method === "workspace/didChangeWatchedFiles") {
    for (const f of p.changes) if (f.uri.endsWith(".blood")) disk(f.uri);
    return;
  }
  if (
    method === "callHierarchy/incomingCalls" ||
    method === "callHierarchy/outgoingCalls"
  )
    return hierarchy(method, p);
  const uri = p.textDocument?.uri;
  if (method === "textDocument/didSave")
    return forkLint ? undefined : onSave(uri);
  if (method === "textDocument/didChange" || method === "textDocument/didClose")
    if (!forkLint) clearLint(uri);
  if (method === "textDocument/didOpen")
    return update(uri, p.textDocument.text);
  if (method === "textDocument/didChange")
    return update(uri, p.contentChanges.at(-1).text);
  if (method === "textDocument/didClose") {
    docs.delete(uri);
    index.delete(uri);
    files.delete(uri);
    symbolsByName = null;
    disk(uri);
    return;
  }
  const doc = docs.get(uri);
  if (!doc) return null;
  const { text, mask } = doc;
  const file = files.get(uri);
  if (method === "textDocument/semanticTokens/full") return tokens(file);
  if (actions && method === "textDocument/codeLens")
    return actions.lens(uri, doc, position);
  if (method === "textDocument/codeAction") {
    const only = p.context?.only;
    const result = actions
      ? actions.codeActions(uri, doc, offset(text, p.range.start))
      : [];
    if (
      process.platform === "linux" &&
      uri.startsWith("file:") &&
      root?.startsWith("file:")
    )
      result.push({
        title: "Blood: Debug to cursor (GDB)",
        kind: "refactor.blood.debug",
        command: {
          title: "Debug to cursor",
          command: "blood.debug",
          arguments: [uri, p.range.start.line + 1],
        },
      });
    result.push(...actionsFor(doc, uri, p, file));
    for (const edit of forkFixes ? [] : fixes(doc, p.range))
      result.push({
        title: "Remove obsolete mut from let",
        kind: "quickfix",
        edit: { changes: { [uri]: [edit] } },
      });
    // LSP4IJ requests rewrites separately from diagnostic quick fixes.
    if (only?.includes("refactor.rewrite") && !only.includes("quickfix")) {
      for (const action of result)
        if (action.kind === "quickfix") action.kind = "refactor.rewrite";
    }
    result.sort((a, b) => Number(!a.edit) - Number(!b.edit));
    return result.filter(
      (a) =>
        !only || only.some((k) => a.kind === k || a.kind.startsWith(k + ".")),
    );
  }
  if (
    method === "textDocument/formatting" ||
    method === "textDocument/rangeFormatting"
  ) {
    const newText = format(text, p.options);
    if (method === "textDocument/rangeFormatting") {
      const lines = text.split("\n"),
        formatted = newText.split("\n"),
        edits = [];
      const end = p.range.end.line - (p.range.end.character === 0 ? 1 : 0);
      for (
        let line = p.range.start.line;
        line <= end && line < lines.length;
        line++
      ) {
        const old = lines[line].replace(/\r$/, ""),
          next = formatted[line].replace(/\r$/, "");
        if (old !== next)
          edits.push({
            range: {
              start: { line, character: 0 },
              end: { line, character: old.length },
            },
            newText: next,
          });
      }
      return edits;
    }
    return text === newText
      ? []
      : [
          {
            range: {
              start: { line: 0, character: 0 },
              end: position(text, text.length),
            },
            newText,
          },
        ];
  }

  const at = p.position ? offset(text, p.position) : text.length;
  if (
    /^textDocument\/(references|rename|prepareRename|documentHighlight|typeDefinition|implementation|prepareCallHierarchy)$/.test(
      method,
    )
  )
    return navigate(method.split("/")[1], p, doc, file, at);
  const items = [...index.values()].flat();
  if (method === "textDocument/completion")
    return {
      isIncomplete: true,
      items: complete(doc, at, items, snippets, file),
    };
  if (method === "textDocument/signatureHelp") {
    const f = calls(mask, items, at).active;
    return f
      ? {
          signatures: [
            {
              label: f.fn.detail,
              parameters: f.fn.params.map(({ label }) => ({ label })),
            },
          ],
          activeSignature: 0,
          activeParameter: Math.min(f.arg, Math.max(0, f.fn.params.length - 1)),
        }
      : null;
  }
  if (method === "textDocument/inlayHint") {
    const start = offset(text, p.range.start),
      end = offset(text, p.range.end);
    const hints = calls(mask, items, end)
      .hints.filter((h) => h.at >= start)
      .map((h) => ({
        position: position(text, h.at),
        label: h.name + ":",
        kind: 2,
        paddingRight: true,
      }));
    for (const l of file.locals) {
      if (!l.simple || l.type || l.at < start || l.at + l.name.length > end)
        continue;
      const name = inferred(file, l);
      if (name)
        hints.push({
          position: l.range.end,
          kind: 1,
          label: ": " + name,
          paddingLeft: false,
        });
    }
    return hints.sort(
      (a, b) =>
        a.position.line - b.position.line ||
        a.position.character - b.position.character,
    );
  }
  return null;
}
function serve() {
  sendMessage = write;
  let buffer = Buffer.alloc(0),
    serial = 0;
  const prompts = new Map();
  function write(message) {
    const json = JSON.stringify({ jsonrpc: "2.0", ...message });
    process.stdout.write(
      "Content-Length: " + Buffer.byteLength(json) + "\r\n\r\n" + json,
    );
  }
  function notify(message, type) {
    write({
      method: type === 4 ? "window/logMessage" : "window/showMessage",
      params: { type, message: message.slice(0, 6000) },
    });
  }
  function choose(message, names) {
    return new Promise((resolve) => {
      const id = "blood-" + ++serial;
      prompts.set(id, resolve);
      write({
        id,
        method: "window/showMessageRequest",
        params: {
          message,
          type: 3,
          actions: names.map((title) => ({ title })),
        },
      });
    });
  }
  async function dispatch({ id, method, params }) {
    if (!method) return;
    if (method === "exit") process.exit(0);
    try {
      const scan = ensureIndex(method);
      if (scan) await scan;
      const result =
        method === "workspace/executeCommand" &&
        params.command === "blood.debug"
          ? await debugAt(params, choose, notify)
          : actions && method === "workspace/executeCommand"
            ? await actions.execute(params, docs, root, choose, notify)
            : handle(method, params);
      if (id !== undefined) write({ id, result: result ?? null });
    } catch (e) {
      if (method === "workspace/executeCommand") notify(e.message, 1);
      if (id !== undefined)
        write({
          id,
          error: {
            code: e.code === -32602 ? -32602 : -32603,
            message: String(e),
          },
        });
    }
  }
  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const split = buffer.indexOf("\r\n\r\n");
      if (split < 0) return;
      const length = Number(
        buffer
          .toString("ascii", 0, split)
          .match(/Content-Length:\s*(\d+)/i)?.[1],
      );
      if (!Number.isSafeInteger(length)) process.exit(1);
      const end = split + 4 + length;
      if (buffer.length < end) return;
      const msg = JSON.parse(buffer.toString("utf8", split + 4, end));
      buffer = buffer.subarray(end);
      if (!msg.method && prompts.has(msg.id)) {
        prompts.get(msg.id)(msg.result?.title);
        prompts.delete(msg.id);
      } else dispatch(msg);
    }
  });
}
// MODULES
if (require.main === module || typeof require.main === "undefined") serve();
module.exports = {
  lintDiagnostics,
  scan,
  format,
  handle,
  position,
  workspace,
  pinWarning,
  ensureIndex,
  readLibrary,
};
