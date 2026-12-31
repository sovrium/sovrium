# `sovrium add` — Install an Optional Resource

> **Feature Area**: CLI - Project tooling
> **Command**: `sovrium add [<resource>] [--list] [--json] [--dry-run]`
> **Source**: `src/cli/commands/add.ts`
> **Decision**: DEC-1877 (the catalogue and the verb), DEC-1876 (what `init` stops writing), DEC-1856 ruling 10
> **E2E Specs**: `specs/cli/commands/add.spec.ts`

---

## US-CLI-COMMANDS-ADD: `sovrium add` Command Surface

**As a** person building an app with an AI, or the AI working for them,
**I want to** see the optional tools that would help this project and install the one I accept with `sovrium add <resource>`,
**so that** a design critic, a copy editor or a browser the AI can drive is one command away, and none of them is forced on a project that does not need it.

### Behavior

#### The catalogue

The binary ships a catalogue of optional resources (DEC-1877). Each row has an `id`, a `name`, a
`kind` (`skill` or `mcp`), a one-sentence `reason` saying when it helps, a `licence` (SPDX), a
`homepage`, a `publisher`, what it `requires` on the machine, and how to `install` it: for an
`mcp` row, `install.server`, the `.mcp.json` server entry with its package pinned to an exact
version; for a `skill` row, `install.url` (an `https` archive pinned to one release),
`install.sha256` and `install.folder` (the skill folder name).

| id                | kind  | licence    | helps when                                                          |
| ----------------- | ----- | ---------- | ------------------------------------------------------------------- |
| `impeccable`      | skill | Apache-2.0 | the person wants the app's pages critiqued and polished             |
| `humanizer`       | skill | MIT        | the app's copy reads machine-written and should read like a person  |
| `playwright`      | mcp   | Apache-2.0 | the AI should open the app in a browser and check a change works    |
| `chrome-devtools` | mcp   | Apache-2.0 | the AI should read the console, the network and the speed in Chrome |

#### Reading it

- `sovrium add --list` prints the rows for a person: id, name, reason, licence. It writes nothing.
- `sovrium add --list --json` prints them as a JSON array for the desktop app, the skills and any
  AI. This output, not the data file's place in the binary, is the contract.
- `sovrium add` with no name prints the same list and exits 0.

#### Installing one

`sovrium add <id>` installs into the current project, found as `sovrium start` finds its config.

- **An `mcp` resource** is merged into `.mcp.json`, created when absent; every other server and key
  is kept. Adding it again exits 0 and says it is already there. A server of the same name whose
  entry differs is the person's: it is kept byte for byte and the command exits 1 naming it.
- **A `skill` resource** is downloaded from its pinned address, checked against its `sha256`, and
  written add-only into `.agents/skills/<name>/` and `.claude/skills/<name>/`. A checksum mismatch
  or no network writes nothing and says so in plain words.
- Every install prints the resource's licence. `sovrium add impeccable` ends by naming the command
  that writes the records Impeccable reads, `sovrium design-system <config> --format design-md
--output DESIGN.md`; it never runs a config itself.
- `--dry-run` prints what would be written, where, from which address and under which licence, and
  writes nothing.

#### Refusals

- An unknown name exits 1, says Sovrium knows no optional resource by that name, offers the
  closest id and `sovrium add --list`, and writes nothing.
- The name of a library entry (a block, a connection or a recipe) is answered with the one
  command that installs it, written with the entry's full library id (`brevo` is answered with
  `sovrium library add connection/brevo`), exit 1, nothing written: `add` installs tooling beside
  the app, the library installs into its config. A short name the library itself refuses is never
  offered.
- Outside a Sovrium project the command exits 1, says to run `sovrium init` first, and writes
  nothing.

### Example Invocations

```bash
sovrium add --list
sovrium add playwright
sovrium add impeccable --dry-run
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                             | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-ADD-001        | `sovrium add --list` names `impeccable`, `humanizer`, `playwright` and `chrome-devtools`, each with its reason and licence, and writes nothing; `sovrium add` with no name prints the same list and exits 0                                                                           | ✅     |
| CLI-COMMANDS-ADD-002        | `sovrium add --list --json` prints one row per resource with `id`, `name`, `kind`, `reason`, `licence`, `homepage`, `publisher`, `requires` and `install`; an `mcp` row pins an exact package version and a `skill` row an `https` address with a 64-hex `sha256`; the ids are unique | ✅     |
| CLI-COMMANDS-ADD-003        | In a project, `sovrium add playwright` adds the catalogue's `playwright` server to `.mcp.json` beside `sovrium` and prints its licence; running it again exits 0 saying it is already there, the file unchanged                                                                       | ✅     |
| CLI-COMMANDS-ADD-004        | A `.mcp.json` server named `playwright` with another entry is kept byte for byte, and `sovrium add playwright` exits 1 naming it                                                                                                                                                      | ✅     |
| CLI-COMMANDS-ADD-005        | An unknown name exits 1, says Sovrium knows no optional resource by that name, offers the closest id and `sovrium add --list`, and writes nothing; a library entry's name is answered with `sovrium library add`, exit 1, nothing written                                             | ✅     |
| CLI-COMMANDS-ADD-006        | `sovrium add impeccable --dry-run` names the `https` address, the `sha256`, the `.agents/skills/` and `.claude/skills/` destinations, the licence `Apache-2.0` and the `sovrium design-system … --format design-md --output DESIGN.md` next step, and writes nothing                  | ✅     |
| CLI-COMMANDS-ADD-007        | Outside a Sovrium project, `sovrium add playwright` exits 1 saying to run `sovrium init` first, and writes nothing                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-ADD-008        | A library entry asked for by its short name is answered with the one command that installs it, written with its full library id (`sovrium library add connection/brevo` for `brevo`), never a short-name command the library refuses                                                  | ✅     |
| CLI-COMMANDS-ADD-REGRESSION | The `sovrium add` workflow: list, install an MCP resource, refuse an unknown name                                                                                                                                                                                                     | ✅     |

The download of a `skill` resource and its checksum refusal are not asserted end to end: the
E2E run has no network to the publishers. They are unit-tested against an injected fetch beside
the implementation.

### Implementation References

- Command handler: `src/cli/commands/add.ts`; the catalogue: `src/cli/commands/add-catalogue.ts`
  (DEC-1877 point 3)
- Library verb it must not overlap: `src/cli/commands/library.ts` (`sovrium library add`)
- Project config resolution: as `sovrium start` and `sovrium mcp` resolve it
- The `.mcp.json` that `init` writes: DEC-1876 point 3

## Coverage Summary

| User Story          | Title                         | Spec Count | Status |
| ------------------- | ----------------------------- | ---------- | ------ |
| US-CLI-COMMANDS-ADD | `sovrium add` Command Surface | 9          | ✅     |
| **Total**           |                               | **9**      |        |
