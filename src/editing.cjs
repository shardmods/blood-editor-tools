// Read the current project again before writing a multi-file edit. Watch
// events can arrive late, and opening an editor races the background scan.
function renameSnapshot() {
  if (!root?.startsWith("file:")) return [...files.keys()];
  const base = fileURLToPath(root);
  if (base === path.parse(base).root || base === process.env.HOME)
    throw Error("Open a Blood project folder first.");
  const dirs = [base],
    uris = new Set();
  let count = 0,
    total = 0;
  while (dirs.length) {
    if (++count > 1500)
      throw Error("Too many directories for a complete rename.");
    const dir = dirs.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".") ||
        ["target", "vendor", "build", "node_modules"].includes(entry.name)
      )
        continue;
      const name = path.join(dir, entry.name);
      if (entry.isDirectory()) dirs.push(name);
      else if (entry.name.endsWith(".blood")) {
        const uri = pathToFileURL(name).href;
        if (!entry.isFile() || uris.size >= 2000)
          throw Error("Cannot verify every Blood file in this project.");
        uris.add(uri);
        if (docs.has(uri)) continue;
        const size = fs.statSync(name).size;
        total += size;
        if (size > 524288 || total > 16 * 1024 * 1024)
          throw Error("Project exceeds the rename scan limit.");
        const text = fs.readFileSync(name, "utf8");
        if (files.get(uri)?.source !== text) update(uri, text, false);
      }
    }
  }
  for (const uri of files.keys()) {
    if (docs.has(uri)) {
      if (
        uri.startsWith("file:") &&
        fileURLToPath(uri).startsWith(base + path.sep)
      )
        uris.add(uri);
    } else if (!uris.has(uri)) {
      files.delete(uri);
      index.delete(uri);
      symbolsByName = null;
    }
  }
  return [...uris];
}
function globalRename(method, p, file, u, d) {
  const prepare = method === "prepareRename";
  function refuse(reason) {
    if (prepare) return null;
    throw Object.assign(Error(reason), { code: -32602 });
  }
  if (
    !d ||
    !d.ns ||
    !["fn", "const", "struct", "enum", "trait", "type"].includes(d.kind) ||
    ["main", "std"].includes(d.name) ||
    !u
  )
    return refuse(
      "Select a named function, constant or type in this workspace.",
    );
  const at = files.get(d.uri);
  if (
    !at ||
    !/^(?:pub |priv )?(?:fn|const|struct|enum|trait|type)\s+$/.test(
      at.source.slice(at.source.lastIndexOf("\n", d.at) + 1, d.at),
    )
  )
    return refuse("Only top-level declarations can be renamed.");
  if (prepare) return file.range(u.at, u.name.length);
  const name = p.newName;
  if (
    typeof name !== "string" ||
    !/^[A-Za-z_]\w*$/.test(name) ||
    ["std", "main", "_", d.name, ...keywords, ...types].includes(name)
  )
    return refuse("Choose an unused Blood identifier.");
  const uris = renameSnapshot();
  if (!uris.includes(d.uri) || target(file, u) !== d)
    return refuse("The declaration changed. Retry rename.");
  const changes = {};
  for (const uri of uris) {
    const f = files.get(uri),
      same = f.ns === d.ns;
    if (!f.valid)
      return refuse(
        "Finish incomplete blocks and strings before a workspace rename.",
      );
    if (same && f.declarations.some((x) => x.name === name))
      return refuse("That name is already declared in " + f.ns);
    if (
      f.interpolations.some((s) => new RegExp("\\b" + d.name + "\\b").test(s))
    )
      return refuse("A string interpolation may refer to this symbol.");
    const edits = [];
    for (const x of f.uses) {
      if (x.name !== d.name) continue;
      if (
        x.prev === null &&
        /\.\s+$/.test(f.source.slice(Math.max(0, x.at - 80), x.at))
      )
        return refuse("A spaced member access needs review.");
      if (x.prev !== d.ns && !(same && x.prev === null)) {
        if (x.prev && x.prev.endsWith("." + d.ns))
          return refuse("Ambiguous qualified reference.");
        continue;
      }
      if (
        f.locals.some(
          (l) =>
            l.at <= x.at &&
            x.at < l.fn.end &&
            [d.name, d.ns.split(".")[0]].includes(l.name),
        )
      )
        return refuse("A local shadows the declaration or its namespace.");
      if (
        target(f, x) !== d ||
        x.field ||
        f.source[x.at - 1] === "#" ||
        f.source[x.at - 1] === "@" ||
        (f.source[x.at + x.name.length] === "." && d.kind === "fn")
      )
        return refuse("A reference is ambiguous.");
      if (d.kind === "fn" && !x.call && !(d.uri === uri && d.at === x.at))
        return refuse("A possible indirect reference needs review.");
      edits.push({ range: f.range(x.at, x.name.length), newText: name });
    }
    if (edits.length) {
      if (
        f.uses.some(
          (x) => x.name === name && (x.prev === null || x.prev === d.ns),
        )
      )
        return refuse("The new name could capture an existing reference.");
      changes[uri] = edits;
    }
  }
  if (!changes[d.uri]) return refuse("No verified declaration.");
  return { changes };
}

function contextual(before, items, add, snippets, file) {
  const attr = before.match(/@(\w*)$/);
  const derive = before.match(/@derive\(([^()]*)$/);
  const clause = before.match(/\b(needs|fails|provide)\s*\{([^{}]*)$/);
  const literal = before.match(/\b([A-Z]\w*)\s*\{([^{}]*)$/);
  const variant = before.match(/:\s*([A-Z]\w*)\s*=\s*\.\w*$/);
  const typed = /(?:\w\s*:\s*|->\s*)\w*$/.test(before);
  if (attr) {
    for (const [name, args, detail] of [
      ["derive", "($1)", "Generate trait implementations"],
      ["budget", "(max_heap_allocs: 0)", "Set a heap allocation budget"],
      ["ptr", "", "Mark a foreign pointer argument"],
      ["inline", "(never)", "Control function inlining"],
      ["repr", "(C)", "Use C layout"],
      ["export", "", "Export a symbol"],
      ["overflow", "(wrap)", "Wrapping arithmetic"],
    ])
      add({
        label: name,
        kind: 14,
        detail,
        insertText: snippets ? name + args : name,
        insertTextFormat: snippets ? 2 : 1,
      });
  } else if (derive) {
    const used = derive[1].split(",").map((s) => s.trim());
    for (const name of ["Copy", "Eq", "Ord", "Hash", "Show", "std.Json"])
      if (!used.includes(name))
        add({ label: name, kind: 8, detail: "Derivable trait" });
  } else if (clause) {
    const providing = clause[1] === "provide",
      failure = clause[1] === "fails",
      used = clause[2].split(",").map((s) => s.trim());
    const offer = (label, kind, detail) => {
      if (!used.includes(label)) add({ label, kind, detail });
    };
    for (const i of items) {
      if (
        i.owner ||
        !(providing
          ? /^(layer|bundle) /.test(i.detail)
          : failure
            ? /^(enum|struct|type) /.test(i.detail)
            : /^service /.test(i.detail))
      )
        continue;
      offer(
        i.ns === file.ns ? i.label : qualified(i.ns, i.label),
        i.kind,
        i.detail,
      );
    }
    for (const [owner, entries] of library)
      for (const i of entries.values()) {
        if (
          (providing
            ? /^layer /
            : failure
              ? /^(?:enum|struct) .*?(?:Error|Bad|Fault)\b/
              : /^service /
          ).test(i.detail || "")
        )
          offer(qualified(owner, i.label), i.kind, i.detail);
      }
    for (const name of providing
      ? ["std.sys.Host"]
      : failure
        ? ["std.sys.IoError"]
        : ["std.sys.Stdio", "std.mem.Arena"])
      offer(name, 7, clause[1]);
  } else if (variant) {
    for (const item of items)
      if (item.kind === 20 && item.owner === variant[1] && item.ns === file.ns)
        add(item);
  } else if (
    literal &&
    lookup(file, literal[1], "struct") &&
    /(?:^|,)\s*\w*$/.test(literal[2])
  ) {
    const used = new Set(
      [...literal[2].matchAll(/\b(\w+)\s*:/g)].map((m) => m[1]),
    );
    for (const i of items)
      if (
        i.kind === 5 &&
        i.owner === literal[1] &&
        i.ns === file.ns &&
        !used.has(i.label)
      )
        add({ ...i, insertText: i.label + ": " });
  } else if (typed) {
    for (const i of items)
      if (!i.owner && [7, 8, 13, 22].includes(i.kind)) add(i);
    for (const name of [...types, "std"]) add({ label: name, kind: 7 });
  } else return false;
  return true;
}

function actionsFor(doc, uri, p, file) {
  const result = [];
  const from = p.range.start.line,
    to = p.range.end?.line ?? from;
  function offer(title, at, n, newText, kind = "quickfix") {
    const range = file.range(at, n);
    if (range.start.line > to || range.end.line < from) return;
    result.push({
      title,
      kind,
      edit: { changes: { [uri]: [{ range, newText }] } },
    });
  }
  for (const m of doc.mask.matchAll(/\b\w+(?:::\w+)+/g))
    offer(
      "Use Blood namespace separators",
      m.index,
      m[0].length,
      m[0].replaceAll("::", "."),
    );
  for (const m of doc.mask.matchAll(/@derive\(([\w., \t]+)\)/g)) {
    const names = m[1]
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const keep = [...new Set(names.filter((x) => x !== "Clone"))];
    if (
      keep.length !== names.length &&
      doc.text.slice(m.index, m.index + m[0].length) === m[0]
    )
      offer(
        "Remove redundant derivations",
        m.index,
        m[0].length,
        keep.length ? "@derive(" + keep.join(", ") + ")" : "",
      );
  }
  for (const m of doc.mask.matchAll(/\b(\w+)\.len\b(?!\s*\()/g)) {
    const binding = localAt(file, { at: m.index, name: m[1], prev: null });
    if (binding && ["str", "Vec", "Map"].includes(inferred(file, binding)))
      offer("Call len()", m.index + m[0].length, 0, "()");
  }
  for (const d of file.declarations) {
    if (
      d.kind !== "fn" ||
      !d.end ||
      d.name === "main" ||
      d.range.start.line > from ||
      file.range(d.at, d.end - d.at).end.line < from
    )
      continue;
    const label = d.name + " behavior";
    if (doc.text.includes('test "' + label + '"')) continue;
    const nl = doc.text.includes("\r\n") ? "\r\n" : "\n";
    result.push({
      title: "Add a test for " + d.name,
      kind: "refactor.rewrite",
      edit: {
        changes: {
          [uri]: [
            {
              range: file.range(d.end, 0),
              newText: [
                "",
                "",
                'test "' + label + '" {',
                "    // TODO: exercise " + d.name + " and assert its result",
                "    assert false",
                "}",
              ].join(nl),
            },
          ],
        },
      },
    });
  }
  const a = offset(doc.text, p.range.start),
    b = p.range.end ? offset(doc.text, p.range.end) : a;
  if (
    b > a &&
    file.declarations.some((d) => d.kind === "fn" && a > d.open && b < d.end) &&
    doc.mask.slice(a, b).trim() &&
    !doc.regions.some(
      ([lo, hi]) =>
        lo < b &&
        hi > a &&
        (a > lo || b < hi || doc.text.slice(lo, hi).includes("\n")),
    )
  ) {
    const nl = doc.text.includes("\r\n") ? "\r\n" : "\n";
    const indent = doc.text
      .slice(doc.text.lastIndexOf("\n", a - 1) + 1, a)
      .match(/^[ \t]*/)[0];
    const block = doc.text
      .slice(a, b)
      .split(/\r?\n/)
      .map((line, i) => "    " + (i ? "" : indent) + line)
      .join(nl);
    offer(
      "Wrap selection with std.sys.Host",
      a,
      b - a,
      "provide { std.sys.Host } {" + nl + block + nl + indent + "}",
      "refactor.rewrite",
    );
  }
  return result;
}
