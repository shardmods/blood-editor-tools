// Compact source index. Store offsets in JS string units (LSP UTF-16).
const files = new Map();
const legend = [
  "function",
  "struct",
  "enum",
  "interface",
  "type",
  "variable",
  "parameter",
  "namespace",
  "enumMember",
];
function analyze(uri, text, mask, valid) {
  const ns = mask.match(/^\s*namespace\s+([\w.]+)/m)?.[1] || "";
  const starts = [0],
    braces = [],
    ends = new Map(),
    declarations = [],
    impls = [],
    locals = [],
    uses = [];
  for (const m of mask.matchAll(/[\n{}]/g)) {
    if (m[0] === "\n") starts.push(m.index + 1);
    else if (m[0] === "{") braces.push(m.index);
    else if (braces.length) ends.set(braces.pop(), m.index + 1);
    else valid = false;
  }
  function pos(i) {
    let l = 0,
      h = starts.length;
    while (l + 1 < h) {
      const mid = (l + h) >> 1;
      if (starts[mid] <= i) l = mid;
      else h = mid;
    }
    return { line: l, character: i - starts[l] };
  }
  const range = (at, len) => ({ start: pos(at), end: pos(at + len) });
  const file = {
    uri,
    ns,
    range,
    declarations,
    impls,
    locals,
    uses,
    valid: valid && !braces.length,
  };
  for (const m of mask.matchAll(
    /^[ \t]*(?:(?:pub|priv|linear)\s+)*(fn|struct|enum|trait|type|service|layer|bundle|const)\s+([A-Za-z_]\w*)\b(?!\.)/gm,
  )) {
    const [whole, kind, name] = m,
      at = m.index + whole.length - name.length;
    const head = mask
      .slice(at + name.length, at + name.length + 800)
      .match(/^[^{\n]*/)[0];
    const open = at + name.length + head.length;
    const end = ends.get(open);
    const result = head.match(/\)\s*->\s*([\w.]+)\s*$/)?.[1];
    const decl = {
      name,
      at,
      kind,
      ns,
      uri,
      open,
      end,
      result,
      range: range(at, name.length),
    };
    declarations.push(decl);
    if (kind !== "fn" || !end) continue;
    const body = mask.slice(open, end);
    const add = (name, i, type, expr, parameter = false) => {
      locals.push({
        name,
        at: i,
        type,
        expr,
        parameter,
        fn: decl,
        range: range(i, name.length),
      });
    };
    for (const a of head.matchAll(
      /\b([A-Za-z_]\w*)\s*:\s*(?:view\s+)?([\w.]+)/g,
    ))
      add(a[1], at + name.length + a.index, a[2], null, true);
    for (const a of body.matchAll(
      /\blet\s+([A-Za-z_]\w*)\s*(?::\s*([\w.]+)\s*)?=(?!=)\s*/g,
    )) {
      const i = open + a.index + a[0].indexOf(a[1], 3);
      const expr = body
        .slice(a.index + a[0].length)
        .match(/^([\w.]+)\s*([({])/);
      let rhs;
      if (expr) {
        const at = a.index + a[0].length + expr[0].length - 1;
        const delimiter = expr[2],
          close = delimiter === "(" ? ")" : "}";
        let depth = 1,
          j = at + 1;
        while (depth && j < body.length) {
          if (body[j] === delimiter) depth++;
          if (body[j] === close) depth--;
          j++;
        }
        if (!depth && /^[ \t\r]*(?:\n|;|}|$)/.test(body.slice(j)))
          rhs = [expr[1], delimiter];
      }
      add(a[1], i, a[2], rhs);
    }
  }
  for (const m of mask.matchAll(
    /^\s*impl(?:<[^>\n]*>)?\s+([\w.]+)(?:<[^>\n]*>)?\s+for\s+([\w.]+)/gm,
  ))
    impls.push({
      trait: m[1],
      target: m[2],
      range: range(m.index + m[0].length - m[2].length, m[2].length),
    });
  for (const m of mask.matchAll(/\b[A-Za-z_]\w*\b/g)) {
    const at = m.index,
      name = m[0];
    if (keywords.includes(name)) continue;
    const prev =
      mask[at - 1] === "."
        ? mask.slice(Math.max(0, at - 160), at - 1).match(/[\w.]*$/)[0]
        : null;
    const tail = mask.slice(at + name.length, at + name.length + 24);
    uses.push({
      at,
      name,
      prev,
      call: /^\s*\(/.test(tail),
      field: /^\s*:/.test(tail),
    });
  }
  // A lexical match cannot distinguish nested bindings or patterns.
  for (const local of locals) {
    const fn = local.fn,
      body = mask.slice(fn.open, fn.end);
    const same = locals.filter((x) => x.fn === fn && x.name === local.name);
    const nested = [...ends].some(
      ([start, end]) => start > fn.open && start < local.at && local.at < end,
    );
    local.simple =
      same.length === 1 &&
      !nested &&
      !/\b(?:for|match|catch)\b|=>|\||\blet\s+(?!(?:mut\s+)?[A-Za-z_]\w*\s*(?::[^=\n]+)?=)/.test(
        body,
      );
  }
  return file;
}
function qualified(ns, name) {
  return ns ? ns + "." + name : name;
}
// Rebuild lazily after edits, once per snapshot rather than once per reference.
let symbolsByName;
function lookup(file, name, kind) {
  if (!symbolsByName) {
    symbolsByName = new Map();
    for (const f of files.values())
      for (const d of f.declarations) {
        const key = qualified(d.ns, d.name);
        if (!symbolsByName.has(key)) symbolsByName.set(key, []);
        symbolsByName.get(key).push(d);
      }
  }
  const key = name.includes(".") ? name : qualified(file.ns, name);
  const hits = symbolsByName
    .get(key)
    ?.filter(
      (d) =>
        (file.ns || name.includes(".") || file.uri === d.uri) &&
        (!kind || d.kind === kind),
    );
  if (hits?.length === 1) return hits[0];
}
function localAt(f, u) {
  if (!u || u.prev !== null) return;
  return f.locals.find(
    (l) =>
      l.simple &&
      l.name === u.name &&
      u.at >= l.at &&
      u.at < l.fn.end &&
      (!u.field || u.at === l.at),
  );
}
function target(f, u) {
  if (!u || u.prev === "" || localAt(f, u)) return;
  if (
    !u.prev &&
    f.locals.some((l) => l.name === u.name && l.at <= u.at && u.at < l.fn.end)
  )
    return;
  if (
    u.prev &&
    f.locals.some(
      (l) =>
        l.name === u.prev.split(".")[0] && l.fn.open < u.at && u.at < l.fn.end,
    )
  )
    return;
  return lookup(f, qualified(u.prev, u.name));
}
function inferred(f, l) {
  if (l.type) return l.type;
  if (!l.expr) return;
  if (f.locals.some((x) => x.fn === l.fn && x.name === l.expr[0].split(".")[0]))
    return;
  const [name, op] = l.expr;
  if (op === "{") return lookup(f, name, "struct")?.name && name;
  const d = lookup(f, name, "fn");
  if (!d?.result) return;
  return d.ns === f.ns || d.result.includes(".") || types.includes(d.result)
    ? d.result
    : qualified(d.ns, d.result);
}
function item(d) {
  const f = files.get(d.uri);
  return {
    name: d.name,
    kind: 12,
    uri: d.uri,
    detail: d.ns,
    selectionRange: d.range,
    range: d.end ? f.range(d.at, d.end - d.at) : d.range,
  };
}
function hierarchy(method, p) {
  const f = files.get(p.item?.uri);
  const d = f?.declarations.find(
    (x) =>
      x.kind === "fn" &&
      x.name === p.item.name &&
      x.range.start.line === p.item.selectionRange.start.line,
  );
  if (!d) return [];
  const incoming = method.endsWith("incomingCalls"),
    groups = new Map();
  for (const file of incoming ? files.values() : [f]) {
    for (const u of file.uses) {
      if (!u.call || (incoming && u.name !== d.name)) continue;
      const caller = file.declarations.find(
        (x) => x.kind === "fn" && x.open < u.at && u.at < x.end,
      );
      if (!caller || (!incoming && caller !== d)) continue;
      const callee = target(file, u);
      if (callee?.kind !== "fn" || (incoming && callee !== d)) continue;
      const other = incoming ? caller : callee;
      if (!groups.has(other))
        groups.set(other, {
          [incoming ? "from" : "to"]: item(other),
          fromRanges: [],
        });
      groups.get(other).fromRanges.push(file.range(u.at, u.name.length));
    }
  }
  return [...groups.values()];
}
function tokens(file) {
  const data = [],
    defs = new Map();
  for (const d of file.declarations)
    defs.set(
      d.at,
      { fn: 0, struct: 1, enum: 2, trait: 3, const: 5 }[d.kind] ?? 4,
    );
  for (const l of file.locals) defs.set(l.at, l.parameter ? 6 : 5);
  let line = 0,
    col = 0;
  for (const u of file.uses) {
    let kind = defs.get(u.at);
    if (kind === undefined) {
      if (u.call) kind = 0;
      else if (types.includes(u.name)) kind = 4;
      else if (/^[A-Z]/.test(u.name)) kind = u.prev === "" ? 8 : 4;
      else if (localAt(file, u)) kind = 5;
      else continue;
    }
    const pos = file.range(u.at, 0).start;
    data.push(
      pos.line - line,
      pos.character - (pos.line === line ? col : 0),
      u.name.length,
      kind,
      +defs.has(u.at),
    );
    line = pos.line;
    col = pos.character;
  }
  return { data };
}
function navigate(method, p, doc, f, at) {
  const u = f.uses.find((x) => x.at <= at && at <= x.at + x.name.length);
  const l = localAt(f, u),
    d = target(f, u);
  if (method === "prepareCallHierarchy")
    return d?.kind === "fn" ? [item(d)] : null;
  if (method === "typeDefinition") {
    const name = l ? inferred(f, l) : d?.result;
    const type = name ? lookup(files.get(d?.uri) || f, name) : d;
    return type && ["type", "struct", "trait", "enum"].includes(type.kind)
      ? { uri: type.uri, range: type.range }
      : null;
  }
  if (method === "implementation") {
    if (!d) return [];
    return [...files.values()].flatMap((file) =>
      file.impls
        .filter(
          (i) => lookup(file, d.kind === "trait" ? i.trait : i.target) === d,
        )
        .map((i) => ({ uri: file.uri, range: i.range })),
    );
  }
  if (!l && ["prepareRename", "rename"].includes(method))
    return globalRename(method, p, f, u, d);
  const refs = [];
  if (l) {
    for (const x of f.uses)
      if (
        localAt(f, x) === l &&
        (method !== "references" ||
          p.context?.includeDeclaration !== false ||
          x.at !== l.at)
      )
        refs.push({ uri: f.uri, range: f.range(x.at, x.name.length) });
  } else if (d && ["references", "documentHighlight"].includes(method)) {
    for (const file of files.values())
      for (const x of file.uses) {
        if (x.name !== d.name || target(file, x) !== d) continue;
        if (
          p.context?.includeDeclaration === false &&
          file.uri === d.uri &&
          x.at === d.at
        )
          continue;
        refs.push({ uri: file.uri, range: file.range(x.at, x.name.length) });
      }
  }
  if (method === "references") return refs;
  if (method === "documentHighlight")
    return refs
      .filter((x) => x.uri === f.uri)
      .map((x) => ({ range: x.range, kind: 1 }));
  // Refuse ambiguous edits, including hidden interpolation and shorthand fields.
  const body = l && doc.text.slice(l.fn.open, l.fn.end);
  const safe =
    l &&
    f.valid &&
    !l.parameter &&
    l.name !== "_" &&
    !/[$#]|[{}].*[{}].*[{}]|[^\x00-\x7F]/.test(body) &&
    !/[{}]/.test(doc.mask.slice(l.fn.open + 1, l.fn.end - 1)) &&
    !f.uses.some(
      (x) =>
        x.name === l.name &&
        x.at > l.fn.open &&
        x.at < l.fn.end &&
        (x.at < l.at || x.field || x.prev !== null),
    );
  if (method === "prepareRename")
    return safe ? f.range(u.at, u.name.length) : null;
  if (
    !safe ||
    !/^[a-z][A-Za-z0-9_]*$/.test(p.newName) ||
    keywords.includes(p.newName) ||
    types.includes(p.newName) ||
    new RegExp("\\b" + p.newName + "\\b").test(doc.mask)
  )
    throw Object.assign(
      new Error(
        "Choose an unused local name in a simple, unshadowed function.",
      ),
      { code: -32602 },
    );
  return {
    changes: {
      [f.uri]: refs.map(({ range }) => ({ range, newText: p.newName })),
    },
  };
}
