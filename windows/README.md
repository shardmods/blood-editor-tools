# Blood Analyzer for Windows x64

Community build of [Blood Analyzer 0.1.2](https://github.com/sharifhsn/blood-analyzer/tree/37b9de5069ade83b196ebab8598d2e1ffe668f99) for the editor integrations. The upstream project publishes macOS and Linux packages. This build uses its unmodified compiler overlay, a Windows standard-library cache generated from [Blood 0.0.21](https://github.com/anomalyco/blood/releases/tag/v0.0.21) and LLVM-MinGW with UCRT. The native executable reports the Blood compiler version.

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

The build pins the release archives and checks the combined source tree. It emits Windows LLVM IR and links a PE32+ console executable with the generated Windows resources. Build the standard library with the packaged executable under Wine. Blood checks the compiler image against the cache manifest, so the official Windows cache cannot be substituted. No compiler bootstrap is needed on users' machines.

The test uses Wine's default Z: mapping and upstream's actual pinned workspace, ownership and protocol checks. To exercise the editor launcher on a Windows machine, install Node and Python, put official Blood on PATH, run `python build.py` from the repository root and then `python compare_servers.py`. The latter opts in to the managed Analyzer download for the second half of the test.

For manual use, extract the complete ZIP and launch `blood-analyzer.exe lsp`. Keep the adjacent `std-store` directory. The editor setting `BLOOD_SHARIFHSN_LSP` can also point to this executable. Use the official compiler for project builds and tests.
