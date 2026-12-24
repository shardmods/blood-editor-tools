# Blood Editor Tools

A companion language server for [Zed](https://github.com/shardmods/zed-blood), [JetBrains](https://github.com/shardmods/jetbrains-blood), and [Sublime Text](https://github.com/shardmods/sublime-blood). Each extension ships a generated copy. No package installation or server download is needed.

Run it alongside `blood lsp`. Blood owns live compiler diagnostics, hover, definitions, symbols and folding. Editor Tools handles the features below. It uses full document synchronization and UTF-16 offsets.

## Optional Blood Analyzer in 0.7

Official Blood remains the default. Set `BLOOD_ANALYZER=1` for both Node processes or launch both with `--analyzer`. Run `python3 compare_servers.py` with official Blood on PATH to exercise both modes, including live ownership hints.

On Linux x64, Apple Silicon and Windows x64, the first launch downloads [Blood Analyzer 0.1.2](https://github.com/sharifhsn/blood-analyzer/releases/tag/v0.1.2) with its matching standard library using curl and tar. The launcher checks the pinned SHA-256 before extraction. All three editors reuse the same versioned cache. Updates install automatically when an extension ships a newer pin. Offline mode (`BLOOD_OFFLINE=1`) and `BLOOD_AUTO_DOWNLOAD=0` allow cached copies only. Unsupported platforms and failed downloads fall back to official Blood. After a failed download, wait 30 seconds before restarting the servers to retry.

- Hover over a function to inspect possible reads, mutations and returned borrows. Analyzer also adds inline summaries for up to 24 functions per inlay request. Set `BLOOD_OWNERSHIP_HINTS=0` to keep just the native hints. Missing data does not imply a function is pure.
- Analyzer targets Blood 0.0.21. Editor Tools warns if the root manifest pins another version. Builds, tests and debugging still use official Blood. No project pins are changed.
- Both modes defer workspace indexing until needed. Workspace symbol search adds fuzzy matches such as `mard` for `mark_all_read`. Open buffers take precedence over disk.
- Windows x64 uses the [shardmods community build](https://github.com/shardmods/blood-editor-tools/releases/tag/analyzer-0.1.2-win.1) of Analyzer and its own standard library. The [build instructions](https://github.com/shardmods/blood-editor-tools/tree/main/windows) include source revisions and Wine tests. The official compiler stays separate. Windows needs system curl and tar. Linux and macOS continue to download upstream builds.

For a local server, set `BLOOD_SHARIFHSN_LSP` to an absolute executable path. It overrides the toggle. Unset it and restart to resume normal selection. Leave `BLOOD_EXECUTABLE` pointing to official Blood.

On startup, Editor Tools briefly launches the selected server without opening a project to check its capabilities. The tested fork takes over completion, signature help, type hints, rename, references, highlighting, semantic tokens and live lint. Its completion list replaces the companion’s suggestions and snippets. Formatting, call hierarchy, type and implementation navigation, custom rewrites and tasks stay available. Compiler-backed rename can refuse edits while the workspace has errors. If a custom executable fails to start, unset its override and restart.

### Build the tested fork

With official Blood 0.0.19 on PATH, use a separate checkout. On Linux, run these commands from a new parent directory.

```sh
git clone https://github.com/sharifhsn/blood.git blood-fork-src
cd blood-fork-src
git checkout --detach eb51787992f2a3802b2a2dc2713df56bf545bb61
blood build --dev blood.drive.main -o "$PWD/blood-fork"
export BLOOD_SHARIFHSN_LSP="$PWD/blood-fork"
```

Keep the checkout and launch the editor from that environment. To compare the two modes from the Blood Editor Tools checkout, run `python3 build.py` followed by `python3 compare_servers.py "$BLOOD_SHARIFHSN_LSP"`.

## Workspace editing

Rename supports simple locals and direct references to named top-level functions, constants, structs, enums, traits and aliases. It refreshes closed files and checks for name conflicts, shadowing and interpolation before returning edits. Review the diff before saving. This is a source index and cannot prove that every use resolves to the same declaration.

The scan covers the first workspace root, skips hidden, generated and vendored directories, and declines projects exceeding 1,500 directories, 2,000 files, 512 KiB per closed file or 16 MiB of closed source. Entry points, ambiguous names, indirect calls and complex patterns can be refused.

- Try `@der`, `@derive(Copy, `, or `needs {` to see suggestions for the current context. Type positions, failures, providers, struct fields and typed enum values have dedicated suggestions.
- Open code actions on a path like `std::sys::Stdio` to replace both separators. Other fixes cover obsolete `let mut`, duplicate derives, redundant `Clone` and missing parentheses on known length methods.
- Select an expression to wrap it in `provide { std.sys.Host }`. Generate a test from a function to get a deliberately failing placeholder. Replace the assertion before committing.
- Run and Build select the nearest package for the active file.

## Editing and navigation

- Complete workspace and standard library names, view declaration comments, and see call signatures, parameter labels and simple return-type hints.
- Find references and highlight occurrences. Show incoming and outgoing direct calls with separate ranges for repeated calls in one function.
- Jump to named types and explicit trait implementations. Rename a simple local with a fresh name. The server declines parameters, nested blocks, shadowing and interpolation.
- Format the document or selected lines while preserving statement boundaries. Apply a quick fix for obsolete `let mut` syntax.
- On save, `blood --json lint` reports findings mapped to known declarations. Editing clears old warnings. Set `BLOOD_LINT_ON_SAVE=0` to disable this.
- On Linux, use **Blood: Debug to cursor (GDB)** on an executable line in a saved file. Confirm to build the nearest package with symbols and run it under GDB. Choose Step over, Step into, Step out, Continue or Stop in the stack prompt. Standard input is closed. Each GDB command times out after 60 seconds. Use a simple workspace-relative path without spaces.

Open a trusted workspace root. File watching covers existing scanned folders. The initial scan skips hidden and generated directories, stops after 2,000 files, and ignores files over 512 KiB. Restart after adding new directories or changing toolchains. Open buffers win over disk updates. The index recognizes common source patterns. Generic dispatch, aliases, complex scopes, method calls and string interpolation can produce missing or approximate results. Exhaustive references and type-safe refactoring still need compiler support.

## Development

Use Node 22 and Python 3. Build the standalone server with `python3 build.py`, run `node --test tests/*.cjs`, and launch with `node tools.cjs` over stdio. To test against Blood 0.0.19 on Linux, put Blood and GDB on PATH and run `python3 integration.py tools.cjs --debug`.

With the editor repositories checked out as siblings, run `python3 build.py zed jetbrains sublime` to regenerate the bundled servers and tests. Zed embeds the server and provides its own tasks. JetBrains and Sublime use the included task adapter. Commit the generated changes in each extension.

The [installer](install.sh) comes from [Blood 0.0.19](https://github.com/anomalyco/blood/blob/v0.0.19/tools/install/install.sh). Distributed under the [MIT license](LICENSE).
