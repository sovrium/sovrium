# `sovrium licenses` — Third-Party Notices Read from the Binary

> **Feature Area**: CLI - Third-party attribution
> **Command**: `sovrium licenses [--format md|json] [--output <path>]`
> **Source**: `src/cli/commands/licenses.ts`
> **E2E Specs**: `specs/cli/commands/licenses.spec.ts`
> **Companion Stories**: [changelog.md](./changelog.md) (`US-CLI-COMMANDS-CHANGELOG` — the other verb that prints a document the binary carries, with the same `--format` / `--output` contract)

---

## US-CLI-COMMANDS-LICENSES: `sovrium licenses` Prints Every Third-Party Notice the Binary Carries

**As a** person who runs or redistributes a Sovrium binary,
**I want to** print the license notice of every third-party component compiled into it, offline,
**so that** I can honour those licenses — and keep a copy beside my own image or installer — without hunting for files a single binary has nowhere to keep.

### What the verb prints

A standalone binary has no folder beside it, so it carries the notices itself. The document has
two parts:

- **Components with a notice of their own** — those whose license asks for its full text and a
  pointer to the source: the two Mozilla Public License 2.0 packages (`@resvg/resvg-wasm`,
  `lightningcss`), `argparse` under the Python Software Foundation License, the two embedded
  fonts under the SIL Open Font License 1.1, the Bun runtime the binary is compiled with, and
  the four vendor API descriptions the library's operation sets are generated from (Stripe,
  Brevo and WhatsApp under MIT, Lucca under Apache 2.0).
  Each gets its name, version, license, source and full text.
- **Other open-source components** — every other production package, grouped by license text.
  Each distinct text is printed once, after the list of packages it covers; each package keeps
  its own version and copyright lines.

Nothing is fetched, and nothing in the working directory is read: no config, no database.

### Machine output

`--format json` prints one document marked `"format": "sovrium-licenses"` with three arrays:
`notices` (name, version, license, source, file, text), `components` (name, version, license,
copyright, `textId`) and `texts` (`id`, `text`). Every component's `textId` names an entry of
`texts`, so a tool can rebuild the grouped view without guessing.

`--output <path>` writes what would have gone to stdout into a file instead, creating missing
parent directories — the same single-destination rule as `sovrium changelog --output`.

### Refusals

An unknown `--format` exits 1, naming the value that was asked and the accepted ones, and prints
no notices. Falling back to markdown silently would let a build step that asked for the wrong
format write the wrong file and exit 0.

### Out of scope

Filtering by license or package, an SPDX or CycloneDX export, and the desktop shell's own Rust
crates (attributed by a file the desktop app bundles, not by this verb).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                         | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-LICENSES-001        | `sovrium licenses`, run in an empty directory, prints both Mozilla Public License 2.0 components under the notices part, each with its version, its source and the full license text, and exits 0 | ✅     |
| CLI-COMMANDS-LICENSES-002        | The markdown also prints the Python Software Foundation, SIL Open Font License and Bun runtime notices, then every other package grouped under its license text                                   | ✅     |
| CLI-COMMANDS-LICENSES-003        | `--format json` prints one parseable `sovrium-licenses` document whose notices include both MPL-2.0 components, and every component's `textId` names an existing text                             | ✅     |
| CLI-COMMANDS-LICENSES-004        | `--output <path>` writes exactly the bytes the same invocation prints to stdout, creating missing parent directories, and prints none of the notices to stdout                                    | ✅     |
| CLI-COMMANDS-LICENSES-005        | An unknown `--format` exits 1 with nothing on stdout, and the message names the value asked and the accepted `md` and `json`                                                                      | ✅     |
| CLI-COMMANDS-LICENSES-006        | `sovrium licenses --help` prints its usage naming `--format` and `--output` and exits 0, and `sovrium --help` lists `licenses`                                                                    | ✅     |
| CLI-COMMANDS-LICENSES-REGRESSION | Printing the notices as markdown and as JSON, writing them to a file, and refusing an unknown format                                                                                              | ✅     |

The criteria name only components whose presence follows from the platform's own choices (the
CSS compiler, the image renderer, the runtime, the fonts). Versions are read from the output, never
written into a spec, so a dependency bump does not redden the suite.

### Implementation References

```text
src/cli/commands/licenses.ts                         command handler
src/cli/commands/document-output.ts                  shared --format / --output contract
src/cli/index.ts, src/cli/runtime/command-help.ts    registration, HELP_TEXT, COMMAND_HELP
src/cli/commands/licenses.docs.md                    manual fragment
specs/cli/commands/licenses.spec.ts                  E2E spec
```
