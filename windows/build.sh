#!/usr/bin/env bash
# Run in a new, empty build directory on Linux x86_64.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$PWD
case ${1:-windows} in
  windows|linux) ;;
  *) echo "Usage: bash build.sh [windows|linux]" >&2; exit 2 ;;
esac
export BLOOD_JOBS=${BLOOD_JOBS:-4} BLOOD_CALLS=off
fetch() {
  curl -q --proto '=https' -fsSL --retry 3 "$1" -o "$2"
  echo "$3  $2" | sha256sum -c -
}
release=https://github.com/anomalyco/blood/releases/download/v0.0.22
fetch "$release/blood-0.0.22-linux-x86_64.tar.gz" seed.tgz f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b
mkdir host
tar -xzf seed.tgz -C host
if [[ ${1:-windows} == windows ]]; then
  fetch "$release/blood-0.0.22-windows-x86_64.zip" seed.zip 52292dd17861f8f33edab7b8f395e52487d184c5da01c6e2392d2cb2132cfbff
  fetch https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-ubuntu-22.04-x86_64.tar.xz llvm.tar.xz 7f4e94c4c3a22644d55d161c15c3c0cb4aae2373a83af87e460bb8c0af7058be
  mkdir llvm
  unzip -q seed.zip -d seed
  tar -xJf llvm.tar.xz --strip-components=1 -C llvm
fi
git clone --branch v0.1.3 --depth=1 https://github.com/sharifhsn/blood-analyzer.git src
test "$(git -C src rev-parse HEAD)" = 22e56796c091d07e4aee04ffdbd144d7858b01ed
src/scripts/server prepare --dir "$work/compiler"
test "$(git -C compiler write-tree)" = d205932adcada6eb1b8d93cef7502483aa97281c
git -C compiler apply --index "$here/lsp.patch"
test "$(git -C compiler write-tree)" = a32cd1726fe579b1f9f32f74827c22532f69cdf2
git -C compiler diff --exit-code HEAD -- std
if [[ ${1:-windows} == linux ]]; then
  out="$work/src/release/linux-x64"
  mkdir -p "$out"
  (cd compiler && "$work/host/blood" build --release --opt 2 --lto off blood.drive.main -o "$out/blood")
  (cd compiler && BLOOD_STD_STORE=0 "$out/blood" build --std-store "$out/std-store")
  python3 src/scripts/package.py linux-x64
  exit
fi
export PATH="$work/llvm/bin:$PATH"
(cd compiler && "$work/host/blood" build --emit-ir --target x86_64-pc-windows-msvc blood.drive.main -o "$work/ir")
(cd ir && python3 "$here/compile.py")
store=$(wine64 winepath -w "$work/out" | tr -d '\r')
(cd compiler && BLOOD_STD_STORE=0 wine64 ../out/blood-analyzer.exe build --std-store "$store\std-store")
bash "$here/package.sh"
