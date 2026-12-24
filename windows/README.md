# Blood Analyzer for Windows x64 and Linux x64

Community build of [Blood Analyzer 0.1.3](https://github.com/sharifhsn/blood-analyzer/tree/22e56796c091d07e4aee04ffdbd144d7858b01ed) for the editor integrations. The upstream project publishes macOS and Linux packages. Each community build applies [two upstream changes](lsp.patch) to the Analyzer overlay and generates its own standard-library cache from [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22) using the resulting binary. Windows uses LLVM-MinGW with UCRT. The native executable reports the Blood compiler version.

The backports come from Anomaly's [edited-span lookup fix](https://github.com/anomalyco/blood/commit/7ecb4ac13aef3e7196768c75312f44265ae29075) and [POSIX filename fix](https://github.com/anomalyco/blood/commit/810f13bcf4d69c1e460159e48921c3184ee9063c). The URI test is appended after Analyzer's own tests. The build verifies the Git tree before and after applying the patch. Apple Silicon downloads the unmodified upstream Analyzer release.

## Build and verify

Run on a Linux x64 build host with Git, Bash, curl, tar, xz, unzip, sha256sum, Python 3 and Wine x64. Start from the root of this repository.

```sh
scripts="$PWD/windows"
work=$(mktemp -d)
cd "$work"
bash "$scripts/build.sh"
wine64 out/blood-analyzer.exe --version
python3 "$scripts/test-wine.py"
sha256sum -c SHA256SUMS
```

To build Linux x64, use a separate empty directory and a working Blood native toolchain. From the repository root, run

```sh
scripts="$PWD/windows"
work=$(mktemp -d)
cd "$work"
bash "$scripts/build.sh" linux
export BLOOD_SEED="$PWD/host/blood" BLOOD_LSP="$PWD/src/release/linux-x64/blood"
python3 src/scripts/test-pinned.py "$PWD/src/release/linux-x64/blood-analyzer"
python3 src/scripts/ownership.py "$BLOOD_LSP"
python3 src/scripts/test-hover.py --server "$BLOOD_LSP"
python3 src/scripts/protocol.py
sha256sum src/release/blood-analyzer-linux-x64.tar.gz
```

On either build, run the backport regressions with `(cd compiler && ../host/blood test -k 'lookup_mapped' -k 'preserves literal backslashes' compiler/lsp/index_tests.blood compiler/lsp/lsp_tests.blood)`.

The Windows build pins the release archives and checks the combined source tree. It emits Windows LLVM IR and links a PE32+ console executable with the generated Windows resources. Build the standard library with the packaged executable under Wine. Blood checks the compiler image against the cache manifest, so the official Windows cache cannot be substituted. No compiler bootstrap is needed on users' machines.

The test uses Wine's default Z: mapping and upstream's actual pinned workspace, ownership and protocol checks. To exercise the editor launcher on a Windows machine, install Node and Python, put official Blood on PATH, run `python build.py` from the repository root and then `python compare_servers.py`. The latter opts in to the managed Analyzer download for the second half of the test.

For manual use, extract the complete ZIP and launch `blood-analyzer.exe lsp`. Keep the adjacent `std-store` directory. The editor setting `BLOOD_SHARIFHSN_LSP` can also point to this executable. Use the official compiler for project builds and tests.
