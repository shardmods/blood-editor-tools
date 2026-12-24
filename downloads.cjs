"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const base = path.join(require("node:os").homedir(), ".cache", "blood-editors");

// Update the server, its matching store and the trusted release hashes together.
const analyzerVersion = "0.1.2";
const compilerVersion = "0.0.21";
const hashes = {
  "linux-x64":
    "14aeea40e2040a0741f7e5288efc8451e8e5171ca24565f316b732998870d4ac",
  "darwin-arm64":
    "ece561cba7e403962b794c18a97057dcc3b27828a582c0c42405b3f896956fab",
};
function release(platform, official = false) {
  if (!official && platform === "win32-x64")
    return {
      url: "https://github.com/shardmods/blood-editor-tools/releases/download/analyzer-0.1.2-win.1/blood-analyzer-win32-x64.zip",
      hash: "7fe3e7e5bfac71a679ae5cf7720984e3161861e7a789842255ac443a7bdb6519",
      dir: path.join(base, "analyzer", "win64-0.1.2-1"),
      binary: "blood-analyzer.exe",
      store: "std-store/sysroot.k2",
    };
  if (official && platform === "win32-x64")
    return {
      url: `https://github.com/anomalyco/blood/releases/download/v${compilerVersion}/blood-${compilerVersion}-windows-x86_64.zip`,
      hash: "14a9f40f751ad9c623b910f37febeb1b6077b25432b237b0650890751e27f664",
      dir: path.join(base, "windows", compilerVersion),
      binary: "bin/blood.exe",
      store: "share/blood/std-store/sysroot.k2",
    };
  if (official) {
    const asset = {
      "linux-x64": [
        "linux-x86_64",
        "d04da5052614a835d88a8b8f8e6a49d1a0351bdb8d20b0428f71d397247ab53c",
      ],
      "linux-arm64": [
        "linux-arm64",
        "6b64e1616218c160e4d42788cf559bff881f454b457e60e7df96f60ffa298870",
      ],
      "darwin-arm64": [
        "macos-arm64",
        "6e9ab48ee402bbec2d22ac5fcf414ab01d2fe5faec5a52c6204df1d299245f5a",
      ],
    }[platform];
    if (!asset) return null;
    return {
      url: `https://github.com/anomalyco/blood/releases/download/v${compilerVersion}/blood-${compilerVersion}-${asset[0]}.tar.gz`,
      hash: asset[1],
      dir: path.join(base, "toolchains", "v" + compilerVersion),
      binary: "blood",
      store: "std-store/sysroot.k2",
    };
  }
  if (!hashes[platform]) return null;
  return {
    url: `https://github.com/sharifhsn/blood-analyzer/releases/download/v${analyzerVersion}/blood-analyzer-${platform}.tar.gz`,
    hash: hashes[platform],
    dir: path.join(base, "analyzer", platform, analyzerVersion),
    binary: "blood-analyzer",
    store: "std-store/sysroot.k2",
  };
}
function offline() {
  return (
    ["true", "1"].includes(process.env.BLOOD_OFFLINE) ||
    process.env.BLOOD_AUTO_DOWNLOAD === "0"
  );
}
function run(command, args) {
  // Windows searches the current project before PATH for bare executables.
  if (process.platform === "win32")
    command = path.join(process.env.SystemRoot, "System32", command + ".exe");
  const result = spawnSync(command, args, {
    timeout: 150000,
    windowsHide: true,
  });
  if (result.status !== 0)
    throw Error(
      command +
        " failed: " +
        (result.error || result.stderr.toString().slice(-300)),
    );
}
function verify(file, expected) {
  const hash = createHash("sha256"),
    buffer = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    let n;
    while ((n = fs.readSync(fd, buffer))) hash.update(buffer.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  if (hash.digest("hex") !== expected)
    throw Error("Blood download checksum mismatch");
}
function ready(spec, dir = spec.dir) {
  try {
    for (const name of [
      spec.binary,
      spec.store,
      ...(spec.binary === "blood-analyzer" ? ["blood"] : []),
    ]) {
      const file = path.join(dir, name);
      if (!fs.lstatSync(file).isFile()) return null;
      fs.accessSync(
        file,
        name === spec.store ? fs.constants.R_OK : fs.constants.X_OK,
      );
    }
    return path.join(dir, spec.binary);
  } catch {
    return null;
  }
}
// Both editor clients may launch together. Elect a single downloader and
// publish only complete installations via a same-filesystem rename.
function install(spec) {
  if (!spec) throw Error("No prebuilt release for this platform");
  const cached = ready(spec);
  if (cached) return cached;
  if (offline()) throw Error("Downloads disabled and no cached release");
  const parent = path.dirname(spec.dir),
    lock = spec.dir + ".lock";
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const until = Date.now() + 315000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== "EEXIST" || Date.now() > until) throw e;
      const stat = fs.statSync(lock, { throwIfNoEntry: false });
      if (stat && Date.now() - stat.mtimeMs > 310000) {
        try {
          fs.rmdirSync(lock);
        } catch {}
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    }
  }
  // If the other client just failed, both must fall back together.
  const failed = spec.dir + ".failed";
  let tmp;
  try {
    const existing = ready(spec);
    if (existing) return existing;
    const last = fs.statSync(failed, { throwIfNoEntry: false });
    if (last && Date.now() - last.mtimeMs < 30000)
      throw Error("Download failed recently. Retry in 30 seconds.");
    tmp = fs.mkdtempSync(path.join(parent, ".stage-"));
    const archive = path.join(tmp, path.basename(spec.url)),
      dest = path.join(tmp, "out");
    fs.mkdirSync(dest);
    run("curl", [
      "-q",
      "--proto",
      "=https",
      "-fsSL",
      "--max-time",
      "140",
      "-o",
      archive,
      spec.url,
    ]);
    verify(archive, spec.hash);
    run("tar", ["-xf", archive, "-C", dest]);
    if (!ready(spec, dest)) throw Error("Incomplete Blood archive");
    if (fs.existsSync(spec.dir))
      fs.renameSync(spec.dir, path.join(tmp, "incomplete"));
    fs.renameSync(dest, spec.dir);
    fs.rmSync(failed, { force: true });
    return path.join(spec.dir, spec.binary);
  } catch (error) {
    if (tmp) fs.writeFileSync(failed, "");
    throw error;
  } finally {
    fs.rmdirSync(lock);
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}
module.exports = { release, install, ready, offline, verify, compilerVersion };
