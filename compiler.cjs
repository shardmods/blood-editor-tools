"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { homedir } = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const downloads = require("./downloads.cjs");
const platform = process.platform + "-" + process.arch;
const official = downloads.release(platform, true);
const analyzer = downloads.release(platform);
const optedIn = () =>
  process.env.BLOOD_ANALYZER === "1" || process.argv[2] === "--analyzer";
let warning, managedAnalyzer;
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
    .filter(
      (v) => /^v\d+\.\d+\.\d+$/.test(v) && executable(path.join(base, v, exe)),
    )
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((v) => v.slice(1));
}
function compiler() {
  const env = process.env;
  if (env.BLOOD_EXECUTABLE)
    return env.BLOOD_EXECUTABLE.replace(/^~\//, home + "/");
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
  if (process.platform === "win32")
    return official && downloads.ready(official);
  const base = path.join(cache, "toolchains");
  const version = versions(base)[0];
  return version ? path.join(base, "v" + version, exe) : null;
}
function serverEnv(bin) {
  if (
    process.platform !== "win32" ||
    bin !== (analyzer && path.join(analyzer.dir, analyzer.binary))
  )
    return process.env;
  return {
    ...process.env,
    BLOOD_STD_STORE: path.join(analyzer.dir, "std-store"),
  };
}
function forkServer() {
  warning = undefined;
  managedAnalyzer = false;
  const file = process.env.BLOOD_SHARIFHSN_LSP;
  if (file && path.isAbsolute(file) && executable(file)) return file;
  if (!optedIn()) return null;
  try {
    const bin = downloads.install(analyzer);
    const probe = spawnSync(bin, ["--version"], {
      env: serverEnv(bin),
      timeout: 5000,
      windowsHide: true,
    });
    if (probe.status !== 0) throw Error("Analyzer could not start");
    managedAnalyzer = true;
    return bin;
  } catch (e) {
    warning = "Blood Analyzer unavailable. Using official Blood. " + e.message;
    console.error(warning);
    return null;
  }
}
function status() {
  return {
    warning,
    version: managedAnalyzer ? downloads.compilerVersion : null,
  };
}
function native() {
  const args = process.argv.slice(2);
  if (args[0] === "--analyzer") args.shift();
  const server = !args.length || (args.length === 1 && args[0] === "lsp");
  const fork = server && forkServer();
  let bin = fork || compiler();
  if (
    !bin &&
    (process.platform === "win32" || typeof require.main === "undefined")
  )
    bin = downloads.install(official);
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
      throw new Error(
        "Blood install failed. Set BLOOD_EXECUTABLE to a local compiler.",
      );
    bin = compiler();
  }
  if (!bin) throw new Error("Install Blood or set BLOOD_EXECUTABLE");
  const hints = managedAnalyzer && process.env.BLOOD_OWNERSHIP_HINTS !== "0";
  const child = spawn(bin, args.length ? args : ["lsp"], {
    env: fork ? serverEnv(fork) : process.env,
    stdio: hints ? ["pipe", "pipe", "inherit"] : "inherit",
  });
  if (hints) require("./hints.cjs").bridge(child);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => child.kill(signal));
  child.on("close", (code) => process.exit(code ?? 1));
}
if (require.main === module || typeof require.main === "undefined") native();
module.exports = { compiler, versions, forkServer, serverEnv, status };
