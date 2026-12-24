#!/usr/bin/env bash
# Run in a new, empty build directory on Linux x86_64.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$PWD
export BLOOD_JOBS=${BLOOD_JOBS:-4} BLOOD_CALLS=off
fetch() {
  curl -q --proto '=https' -fsSL --retry 3 "$1" -o "$2"
  echo "$3  $2" | sha256sum -c -
}
release=https://github.com/anomalyco/blood/releases/download/v0.0.21
fetch "$release/blood-0.0.21-linux-x86_64.tar.gz" seed.tgz d04da5052614a835d88a8b8f8e6a49d1a0351bdb8d20b0428f71d397247ab53c
fetch "$release/blood-0.0.21-windows-x86_64.zip" seed.zip 14a9f40f751ad9c623b910f37febeb1b6077b25432b237b0650890751e27f664
fetch https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-ubuntu-22.04-x86_64.tar.xz llvm.tar.xz 7f4e94c4c3a22644d55d161c15c3c0cb4aae2373a83af87e460bb8c0af7058be
mkdir host llvm
tar -xzf seed.tgz -C host
unzip -q seed.zip -d seed
tar -xJf llvm.tar.xz --strip-components=1 -C llvm
git clone --branch v0.1.2 --depth=1 https://github.com/sharifhsn/blood-analyzer.git src
test "$(git -C src rev-parse HEAD)" = 37b9de5069ade83b196ebab8598d2e1ffe668f99
src/scripts/server prepare --dir "$work/compiler"
test "$(git -C compiler write-tree)" = f101683e03882abc800d1de3c3d16ef1466bf446
git -C compiler diff --exit-code HEAD -- std
export PATH="$work/llvm/bin:$PATH"
(cd compiler && "$work/host/blood" build --emit-ir --target x86_64-pc-windows-msvc blood.drive.main -o "$work/ir")
(cd ir && python3 "$here/compile.py")
store=$(wine64 winepath -w "$work/out" | tr -d '\r')
(cd compiler && BLOOD_STD_STORE=0 wine64 ../out/blood-analyzer.exe build --std-store "$store\std-store")
bash "$here/package.sh"
