"""Compile the pinned Blood Windows IR with LLVM-MinGW's x64 UCRT toolchain."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess

cc = "x86_64-w64-mingw32-clang"
objects = Path("../obj")
objects.mkdir(exist_ok=True)
manifest = Path("MANIFEST.txt").read_text().splitlines()
assert "target: x86_64-pc-windows-msvc" in manifest
assert not any(row.startswith("native-src:") for row in manifest)
units = [line.split()[0] for line in manifest if line.split() and line.split()[0].endswith(".ll")]
assert units and set(units) == {p.name for p in Path.cwd().glob("*.ll")}


def compile_file(name):
    obj = objects / (name + ".obj")
    subprocess.run([cc, "-c", "-O1", "-Wno-override-module", name, "-o", obj], check=True)
    return str(obj)


with ThreadPoolExecutor(int(os.environ.get("BLOOD_JOBS", "4"))) as pool:
    inputs = list(pool.map(compile_file, units))

Path("../out").mkdir(exist_ok=True)
(objects / "objects.rsp").write_text("\n".join(inputs) + "\n")
subprocess.run([
    cc, "@../obj/objects.rsp", "blood0.res", "-Wl,--stack,8388608",
    "-Wl,--gc-sections", "-Wl,--no-insert-timestamp",
    "-lbcrypt", "-lsynchronization", "-lws2_32",
    "-o", "../out/blood-analyzer.exe",
], check=True)
