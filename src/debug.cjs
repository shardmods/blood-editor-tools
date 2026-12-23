// Debugging is an explicit action. Never run a project on open or save.
let debugging = false,
  debugChild;
function stopDebugger() {
  debugChild?.kill("SIGKILL");
  debugChild = null;
}
process.once("exit", stopDebugger);
async function debugAt(p, choose, notify) {
  const [uri, line] = p.arguments || [];
  const doc = docs.get(uri);
  if (debugging) throw Error("A Blood debug session is already running.");
  if (
    !doc ||
    !root?.startsWith("file:") ||
    !uri.startsWith("file:") ||
    !Number.isInteger(line) ||
    line < 1 ||
    line > doc.text.split("\n").length
  )
    throw Error("Open a saved Blood source file.");
  const cwd = fileURLToPath(root),
    file = fileURLToPath(uri);
  const relative = path.relative(cwd, file).split(path.sep).join("/");
  if (
    !/^[\w./-]+\.blood$/.test(relative) ||
    relative.startsWith("../") ||
    relative.startsWith("/")
  )
    throw Error("Debugging requires a simple relative Blood path.");
  let pkg = path.dirname(file);
  while (!fs.existsSync(path.join(pkg, "package.blood"))) {
    if (pkg === cwd || path.dirname(pkg) === pkg)
      throw Error("No package.blood for this file.");
    pkg = path.dirname(pkg);
  }
  const bin = compiler() || resolvedCompiler;
  if (!bin) throw Error("Install Blood first.");
  const { execFile, spawn } = require("node:child_process");
  debugging = true;
  let dir, child;
  try {
    if (
      (await choose(
        "Build and run this project under GDB at " +
          relative +
          ":" +
          line +
          "?",
        ["Debug", "Cancel"],
      )) !== "Debug"
    )
      return;
    if (
      docs.get(uri) !== doc ||
      fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") !==
        doc.text.replace(/\r\n/g, "\n")
    )
      throw Error("Save the file and request debugging again.");
    dir = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "blood-debug-"),
    );
    const exe = path.join(dir, "program");
    notify("Building Blood with debug symbols…", 4);
    await require("node:util").promisify(execFile)(
      bin,
      ["build", "--dev", "--symbols", "-o", exe],
      { cwd: pkg, timeout: 120000 },
    );
    child = spawn(
      "gdb",
      ["-nx", "-q", "-ex", "set confirm off", "-ex", "set pagination off", exe],
      { cwd, env: { ...process.env, DEBUGINFOD_URLS: "" } },
    );
    debugChild = child;
    const marker = require("node:crypto").randomUUID();
    let output = "",
      pending;
    child.stdin.on("error", () => {});
    child.on("error", (e) => pending?.reject(e));
    child.on("close", () => pending?.reject(Error("GDB closed.")));
    child.stderr.on("data", (data) => {
      output = (output + data).slice(-6000);
    });
    child.stdout.on("data", (data) => {
      output = (output + data).slice(-6000);
      if (output.includes(marker))
        pending?.resolve(
          output.split(marker)[0].replaceAll("(gdb) ", "").trim(),
        );
    });
    async function command(text) {
      output = "";
      if (child.exitCode !== null || child.killed) throw Error("GDB closed.");
      let timer;
      try {
        return await new Promise((resolve, reject) => {
          pending = { resolve, reject };
          timer = setTimeout(
            () => reject(Error("GDB timed out after 60 seconds.")),
            60000,
          );
          child.stdin.write(text + "\necho " + marker + "\\n\n");
        });
      } finally {
        clearTimeout(timer);
        pending = null;
      }
    }
    const breakpoint = await command("break " + relative + ":" + line);
    if (!/Breakpoint 1 at /.test(breakpoint))
      throw Error("No executable line here. " + breakpoint);
    let action = "run < /dev/null";
    const controls = {
      "Step over": "next",
      "Step into": "step",
      "Step out": "finish",
      Continue: "continue",
    };
    while (action) {
      const status = await command(action + "\nbt 6");
      if (!/^#0\s/m.test(status)) {
        notify(status || "Debug session ended.", 3);
        break;
      }
      const selected = await choose(status.slice(-2200), [
        ...Object.keys(controls),
        "Stop",
      ]);
      action = Object.hasOwn(controls, selected) ? controls[selected] : null;
    }
  } finally {
    stopDebugger();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    debugging = false;
  }
}
