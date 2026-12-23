"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { homedir } = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const home = homedir();
const exe = process.platform === "win32" ? "blood.exe" : "blood";
const managed = path.join(home, ".blood", "toolchains");
const cache = path.join(home, ".cache", "blood-editors");

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
function versions(base = managed) {
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base)
    .filter((v) => /^v\d+\.\d+\.\d+$/.test(v) && executable(path.join(base, v, exe)))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((v) => v.slice(1));
}
function compiler() {
  const env = process.env;
  if (env.BLOOD_EXECUTABLE) return env.BLOOD_EXECUTABLE.replace(/^~\//, home + "/");
  const dirs = [
    ...(env.PATH || "").split(path.delimiter).filter(path.isAbsolute),
    path.join(env.BLOOD_HOME || path.join(home, ".blood"), "bin"),
    ...[".blood/bin", ".blood/default", ".local/bin", ".local/blood"].map((d) =>
      path.join(home, d),
    ),
  ];
  for (const dir of dirs) {
    const file = path.join(dir, exe);
    if (executable(file)) return file;
  }
  const base = path.join(cache, "toolchains");
  const version = versions(base)[0];
  return version ? path.join(base, "v" + version, exe) : null;
}
// An explicit local binary can replace the editor server only. Never
// install a fork, select it via PATH, or use it for tasks/toolchains.
function forkServer() {
  const file = process.env.BLOOD_SHARIFHSN_LSP;
  if (!file) return null;
  if (path.isAbsolute(file) && executable(file)) return file;
  console.error("Ignoring BLOOD_SHARIFHSN_LSP: expected an absolute executable path.");
  return null;
}
function native() {
  const args = process.argv.slice(2);
  const server = !args.length || (args.length === 1 && args[0] === "lsp");
  let bin = (server && forkServer()) || compiler();
  if (
    !bin &&
    ["linux", "darwin"].includes(process.platform) &&
    !["true", "1"].includes(process.env.BLOOD_OFFLINE) &&
    process.env.BLOOD_AUTO_DOWNLOAD !== "0"
  ) {
    // Official, checksum-verifying installer in a private cache. Leave user shims intact.
    fs.mkdirSync(cache, { recursive: true });
    const result = spawnSync(
      "/bin/sh",
      [
        path.join(__dirname, "install.sh"),
        "--repo",
        "anomalyco/blood",
        "--root",
        cache,
        "--version",
        "latest",
        "--no-default",
      ],
      { stdio: ["ignore", 2, 2], timeout: 240000 },
    );
    if (result.status !== 0)
      throw new Error("Blood install failed. Set BLOOD_EXECUTABLE to a local compiler.");
    bin = compiler();
  }
  if (!bin) throw new Error("Install Blood or set BLOOD_EXECUTABLE");
  const child = spawn(bin, args.length ? args : ["lsp"], { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 1));
}
if (require.main === module) native();
module.exports = { compiler, versions, forkServer };
