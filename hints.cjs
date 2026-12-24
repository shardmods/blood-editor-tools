"use strict";

// The analyzer uses full document sync. Augment its inlay replies using
// compiler hover data from the same buffer revision, never inferred writes.
function summarize(markdown) {
  if (
    typeof markdown !== "string" ||
    !/^`{3,}blood\r?\n[^\n]*\bfn\s/.test(markdown)
  )
    return "";
  const parts = [];
  for (const row of markdown
    .trimEnd()
    .split(/\r?\n\r?\n/)
    .reverse()) {
    const m =
      /^\*\*(May read|May change|Result may borrow)\*\* ((?:`[^`\n]+`)(?:, `[^`\n]+`)*(?:, …)?)$/.exec(
        row,
      );
    if (!m) break;
    parts.unshift(
      m[1].toLowerCase().replace("result ", "") +
        " " +
        m[2].replaceAll("`", ""),
    );
  }
  return parts.join(" · ");
}
function frames(stream, accept) {
  let data = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const end = data.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(
        data.toString("ascii", 0, end).match(/Content-Length:\s*(\d+)/i)?.[1],
      );
      if (!Number.isSafeInteger(length)) throw Error("Invalid LSP frame");
      const next = end + 4 + length;
      if (data.length < next) return;
      accept(JSON.parse(data.toString("utf8", end + 4, next)));
      data = data.subarray(next);
    }
  });
}
function send(stream, message) {
  const json = JSON.stringify(message);
  stream.write(
    "Content-Length: " + Buffer.byteLength(json) + "\r\n\r\n" + json,
  );
}
function bridge(child) {
  const docs = new Map(),
    pending = new Map(),
    lookups = new Map();
  let serial = 0;
  function flush(job) {
    clearTimeout(job.timer);
    pending.delete(job.id);
    for (const id of job.ids) lookups.delete(id);
    if (docs.get(job.uri) === job.doc && Array.isArray(job.reply.result))
      job.reply.result.push(...job.hints);
    send(process.stdout, job.reply);
  }
  frames(process.stdin, (msg) => {
    const { method, params: p, id } = msg,
      doc = p?.textDocument;
    if (
      method === "textDocument/didOpen" ||
      method === "textDocument/didChange"
    ) {
      const text = doc.text ?? p.contentChanges.at(-1)?.text;
      docs.set(doc.uri, text?.split(/\r?\n/));
    }
    if (method === "textDocument/didClose") docs.delete(doc.uri);
    if (method === "textDocument/inlayHint" && docs.get(doc.uri)) {
      pending.set(id, {
        id,
        uri: doc.uri,
        doc: docs.get(doc.uri),
        range: p.range,
        hints: [],
        ids: new Set(),
      });
    }
    if (method === "$/cancelRequest") {
      const job = pending.get(p.id);
      if (job?.reply) flush(job);
      else pending.delete(p.id);
    }
    send(child.stdin, msg);
  });
  process.stdin.on("end", () => child.stdin.end());
  child.stdin.on("error", (err) => {
    if (err.code !== "EPIPE") throw err;
  });
  frames(child.stdout, (msg) => {
    if (
      !msg.method &&
      typeof msg.id === "string" &&
      msg.id.startsWith("blood-ownership:")
    ) {
      const lookup = lookups.get(msg.id);
      if (!lookup) return;
      const { job, position } = lookup;
      const label = summarize(msg.result?.contents?.value);
      if (label)
        job.hints.push({
          position,
          label: label.length > 85 ? label.slice(0, 82) + "…" : label,
          tooltip: label,
          paddingLeft: true,
        });
      lookups.delete(msg.id);
      job.ids.delete(msg.id);
      if (!job.ids.size) flush(job);
      return;
    }
    const job = !msg.method && pending.get(msg.id);
    if (!job) return send(process.stdout, msg);
    job.reply = msg;
    if (msg.error || docs.get(job.uri) !== job.doc) return flush(job);
    msg.result ??= [];
    const { start, end } = job.range;
    for (
      let line = start.line;
      line <= end.line && line < job.doc.length && job.ids.size < 24;
      line++
    ) {
      const source = job.doc[line],
        character = source.length;
      const match = /^\s*(?:(?:pub|priv)\s+)?fn\s+[\w.]+/.exec(source);
      if (
        !match ||
        (line === end.line && character > end.character) ||
        (line === start.line && character < start.character)
      )
        continue;
      const id = "blood-ownership:" + ++serial;
      job.ids.add(id);
      lookups.set(id, { job, position: { line, character } });
      send(child.stdin, {
        jsonrpc: "2.0",
        id,
        method: "textDocument/hover",
        params: {
          textDocument: { uri: job.uri },
          position: { line, character: match[0].length - 1 },
        },
      });
    }
    if (!job.ids.size) flush(job);
    else job.timer = setTimeout(() => flush(job), 1200);
  });
}
module.exports = { bridge, summarize };
