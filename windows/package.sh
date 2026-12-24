#!/usr/bin/env bash
set -euo pipefail
test -f out/blood-analyzer.exe
# The manifest is tied to this exact executable, even when std sources match.
test -f out/std-store/sysroot.k2
cp src/{LICENSE,THIRD-PARTY-NOTICES.md,UNICODE-LICENSE.txt} out/
cp seed/THIRD-PARTY-NOTICES.md out/BLOOD-NOTICES.md
cp llvm/LICENSE.TXT out/LLVM-LICENSE.txt
cp llvm/x86_64-w64-mingw32/share/mingw32/COPYING.MinGW-w64*.txt out/
cat >out/README.txt <<'INFO'
Community build by shardmods for Windows x64, based on Blood Analyzer 0.1.3
https://github.com/sharifhsn/blood-analyzer/tree/22e56796c091d07e4aee04ffdbd144d7858b01ed
Blood compiler and standard library 0.0.22
https://github.com/anomalyco/blood/tree/0d07ddcf89721ce27cff19f8a346029fc0f28937

Includes Blood LSP fixes #3642 and #3757. See windows/lsp.patch in the build sources.
Extract the entire ZIP. Keep std-store next to blood-analyzer.exe.
Start with "blood-analyzer.exe lsp" over stdio. Use official Blood for builds.
Source and issues: https://github.com/shardmods/blood-editor-tools
INFO
python3 - <<'PY'
from pathlib import Path
import struct
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
root = Path("out")
exe = (root / "blood-analyzer.exe").read_bytes()
offset = struct.unpack_from("<I", exe, 60)[0]
assert exe[:2] == b"MZ" and exe[offset:offset+6] == b"PE\0\0\x64\x86"
assert struct.unpack_from("<H", exe, offset + 24)[0] == 0x20b
assert (root / "std-store/sysroot.k2").is_file()
with ZipFile("blood-analyzer-win32-x64.zip", "w") as archive:
    for file in sorted(root.rglob("*")):
        if file.is_file():
            info = ZipInfo(file.relative_to(root).as_posix(), (2026, 1, 1, 0, 0, 0))
            info.external_attr = (0o100755 if file.suffix == ".exe" else 0o100644) << 16
            archive.writestr(info, file.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=5)
PY
sha256sum blood-analyzer-win32-x64.zip | tee SHA256SUMS
