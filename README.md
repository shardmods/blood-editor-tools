# Blood Editor Tools

A companion language server for [Zed](https://github.com/shardmods/zed-blood), [JetBrains](https://github.com/shardmods/jetbrains-blood), and [Sublime Text](https://github.com/shardmods/sublime-blood). Each extension ships a generated copy. No package installation or server download is needed.

Run it alongside `blood lsp`. Blood owns live compiler diagnostics, hover, definitions, symbols and folding. Editor Tools handles the features below. It uses full document synchronization and UTF-16 offsets.

## Optional compiler-backed editing in 0.6

The default is the official Blood compiler. To try [sharifhsn’s fork](https://github.com/sharifhsn/blood/tree/eb51787992f2a3802b2a2dc2713df56bf545bb61), set **BLOOD_SHARIFHSN_LSP** to the absolute path of a trusted local fork executable in the environment that starts the editor. Fully quit and reopen the editor. Leave `BLOOD_EXECUTABLE` pointing to the regular compiler. Unset `BLOOD_SHARIFHSN_LSP` and restart to switch back.

Only the language server uses the fork. Builds, tests, debugging and toolchain commands keep their normal compiler. Nothing downloads the fork or changes project pins. An absent, relative or missing path leaves the default selection in place.

On startup, Editor Tools briefly launches the selected server without opening a project to check its capabilities. The tested fork takes over completion, signature help, type hints, rename, references, highlighting, semantic tokens and live lint. Its completion list replaces the companion’s suggestions and snippets. Formatting, call hierarchy, type and implementation navigation, custom rewrites and tasks stay available. Compiler-backed rename can refuse edits while the workspace has errors. If the executable fails to start, unset the variable and restart.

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

## Workspace editing in 0.5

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
