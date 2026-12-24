"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const base = path.join(require("node:os").homedir(), ".cache", "blood-editors");

// Update the server, its matching store and the trusted release hashes together.
const analyzerVersion = "0.1.3";
const compilerVersion = "0.0.22";
const community = `https://github.com/shardmods/blood-editor-tools/releases/download/analyzer-${analyzerVersion}-1`;
const hashes = {
  "linux-x64":
    "7acd13d805d9529f405efb500dd96134362711606e500fbe353e618bab53b092",
  "darwin-arm64":
    "bca7352688d8a68ed227aba09963451ade3356544113f7fca957f6e8d8097b58",
};
function release(platform, official = false) {
  if (!official && platform === "win32-x64")
    return {
      url: `${community}/blood-analyzer-win32-x64.zip`,
      hash: "d81071901ba6873f6d6109889b024bab5ba13ee29da0a8898cbb07a2945d446d",
      dir: path.join(base, "analyzer", `win64-${analyzerVersion}-1`),
      binary: "blood-analyzer.exe",
      store: "std-store/sysroot.k2",
    };
  if (official && platform === "win32-x64")
    return {
      url: `https://github.com/anomalyco/blood/releases/download/v${compilerVersion}/blood-${compilerVersion}-windows-x86_64.zip`,
      hash: "52292dd17861f8f33edab7b8f395e52487d184c5da01c6e2392d2cb2132cfbff",
      dir: path.join(base, "windows", compilerVersion),
      binary: "bin/blood.exe",
      store: "share/blood/std-store/sysroot.k2",
    };
  if (official) {
    const asset = {
      "linux-x64": [
        "linux-x86_64",
        "f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b",
      ],
      "linux-arm64": [
        "linux-arm64",
        "2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468",
      ],
      "darwin-arm64": [
        "macos-arm64",
        "c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4",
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
  if (!Object.hasOwn(hashes, platform)) return null;
  const patched = platform === "linux-x64";
  return {
    url: patched
      ? `${community}/blood-analyzer-linux-x64.tar.gz`
      : `https://github.com/sharifhsn/blood-analyzer/releases/download/v${analyzerVersion}/blood-analyzer-${platform}.tar.gz`,
    hash: hashes[platform],
    dir: path.join(base, "analyzer", platform, patched ? analyzerVersion + "-1" : analyzerVersion),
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
