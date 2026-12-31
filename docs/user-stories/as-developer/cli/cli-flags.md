# CLI Configuration Flags

> **Feature Area**: CLI - Configuration Flags
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/runtime/flag-schema.ts` (how each kind of flag is read) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/cli-flags.spec.ts`

---

## Overview

Sovrium CLI supports configuration flags that override environment variables and default values. Flags follow a strict priority order: CLI flag > environment variable > default value. This allows developers to quickly adjust server behavior without modifying config files or environment.

---

## US-CLI-CLI-FLAGS: CLI Configuration Flags

**As a** developer,
**I want to** configure server behavior through CLI flags (port, hostname, public directory, and combinations),
**so that** I can quickly adjust runtime settings from the command line without modifying config files or environment variables.

### CLI Usage

```bash
# Override default port
sovrium start app.yaml --port 8080

# Short flag
sovrium start app.yaml -p 8080

# Bind to all interfaces
sovrium start app.yaml --hostname 0.0.0.0

# Bind to localhost only (default)
sovrium start app.yaml --hostname 127.0.0.1

# Custom output directory for build
sovrium build app.yaml --publicDir ./public

# Default is ./dist
sovrium build app.yaml

# Serve a static-assets directory in server mode (parity with build)
sovrium start app.yaml --publicDir ./public

# Same via env var (used when no --publicDir flag is given)
SOVRIUM_PUBLIC_DIR=./public sovrium start app.yaml

# CLI flag wins over env var
PORT=3000 sovrium start app.yaml --port 8080
# Server starts on 8080

# --publicDir flag wins over SOVRIUM_PUBLIC_DIR env var
SOVRIUM_PUBLIC_DIR=./env-public sovrium start app.yaml --publicDir ./flag-public
# Serves from ./flag-public

# Multiple flags combined
sovrium start app.yaml --port 8080 --hostname 0.0.0.0 --watch
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                         | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-FLAGS-001        | `--port` flag overrides default port (3000)                                                                                                                                                                                       | ✅     |
| CLI-FLAGS-002        | `-p` short flag works as alias for `--port`                                                                                                                                                                                       | ✅     |
| CLI-FLAGS-003        | Invalid port value returns clear error                                                                                                                                                                                            | ✅     |
| CLI-FLAGS-004        | `--hostname` flag overrides default hostname                                                                                                                                                                                      | ✅     |
| CLI-FLAGS-005        | Server binds to specified interface                                                                                                                                                                                               | ✅     |
| CLI-FLAGS-006        | `--publicDir` flag sets output directory for build                                                                                                                                                                                | ✅     |
| CLI-FLAGS-007        | Defaults to `./dist` if `--publicDir` not provided                                                                                                                                                                                | ✅     |
| CLI-FLAGS-008        | CLI flag overrides environment variable                                                                                                                                                                                           | ✅     |
| CLI-FLAGS-009        | Environment variable overrides default value                                                                                                                                                                                      | ✅     |
| CLI-FLAGS-010        | Default value used when no flag or env var set                                                                                                                                                                                    | ✅     |
| CLI-FLAGS-011        | Multiple flags are applied simultaneously                                                                                                                                                                                         | ✅     |
| CLI-FLAGS-012        | Conflicting flags report clear error                                                                                                                                                                                              | ✅     |
| CLI-FLAGS-013        | A value on `--check` or `--dry-run` is not read: in any spelling the flag is given and the command only reports, on every command that takes it, `sovrium update --check=true` and `--check=false` included                       | ✅     |
| CLI-FLAGS-014        | `--help` and `--version` given a value print the same answer as the bare flag, and the command does not run                                                                                                                       | ✅     |
| CLI-FLAGS-015        | A flag that lets a command do more, such as `--force`, counts only when given bare: `--force=true` and `--force=false` do not grant it                                                                                            | ✅     |
| CLI-FLAGS-016        | An unknown flag stops the command and is named by its name alone, `Unknown flag "--tabel"` for `--tabel=contacts`, never with the rest of what was typed                                                                          | ✅     |
| CLI-FLAGS-017        | A flag that takes a value reads it after a space or an equals sign, on every command and for a repeatable flag too: `init <dir> --template=inventory` opens the template `--template inventory` opens, before or after the folder | ✅     |
| CLI-FLAGS-018        | `init` given a `--template` with no name, in either spelling, is refused before anything is written, saying so and naming the command that lists the templates                                                                    | ✅     |
| CLI-FLAGS-019        | `init` given `--from`, `--from-url`, `--from-bundle` or `--expect-sha256` with no value, in either spelling, is refused before anything is fetched or written, `--inspect` included, naming the flag and what it takes            | ✅     |
| CLI-FLAGS-020        | A flag whose value is optional reads it after a space too: `design-system --prototype app` writes what `--prototype=app` writes, a config path after the flag is still the config, and a word the flag does not take is refused   | ✅     |
| CLI-FLAGS-REGRESSION | Complete workflow passes regression test                                                                                                                                                                                          | ✅     |

#### A flag given a value it does not read (CLI-FLAGS-013 to -016)

- **A flag that asks for an answer counts in any spelling** (`--check`, `--dry-run`, `--help`, `--version`). Whoever
  names one is told something, and nothing is changed. `--dry-run=false` is a dry run too: to act, leave the flag out.
- **A flag that lets a command do more counts only bare** (`--force`, `--write`, `--apply`, `--allow-destructive`).
- **An unknown flag is named by its name alone**: after two dashes, the letters, digits, dashes and underscores that
  follow; after one dash, the first letter, with `…` when more was typed.
- The criteria that read the database or the files back are in the story of each command: `CLI-MIGRATE-050`,
  `CLI-COMMANDS-SEED-020`, `CLI-HISTORY-040`, `CLI-COMMANDS-SKILLS-048`, `CLI-COMMANDS-CLIENT-016`. The other commands
  that take `--check` or `--dry-run` share the one reader, which a unit test holds for every command's declared flags.
- Decision: DEC-2034.

#### A flag that takes a value (CLI-FLAGS-017 to -020)

- **Both spellings, one reader**: `--name acme` and `--name=acme` are the same, on every command. The value is what
  follows the first equals sign, so `--set=stage=won` gives `stage=won`, and it may start with a dash.
- **`--name=` is `--name` with nothing after it.** Each command keeps its own rule for that; `init --template` refuses it.
- A unit test holds the rule for every flag a command declares; `-017` drives one of each kind.
- **A starting point given no value is refused** (`-019`): a blank app is not what `--from "$SOURCE"` asked for. `--name`
  and `--language` given nothing keep their default.
- **An optional value** (`-020`): the word after the flag is its value when it is one the flag takes, else it keeps its place.
- Decisions: DEC-2132, DEC-2137.

> **Note**: `--publicDir` / `SOVRIUM_PUBLIC_DIR` also serve static assets in
> `sovrium start` (server mode). That behavior is specified separately under
> [Serving Static Assets](./serving-static-assets.md) (`US-CLI-SERVING-STATIC-ASSETS-*`).

### Implementation References

- Flag parsing: `src/cli/runtime/dispatch.ts` (`--publicDir` parsed into `parsed.publicDir`)
- Server-mode static assets: `src/cli/commands/start.ts` (`parseStartOptions` reads `SOVRIUM_PUBLIC_DIR`; `--publicDir` flag overrides it) and `src/cli/index.ts` (threads `parsed.publicDir` into `start`)
- Full server-mode coverage: [Serving Static Assets](./serving-static-assets.md) (`US-CLI-SERVING-STATIC-ASSETS-*`)

---

## Coverage Summary

| User Story       | Title                   | Spec Count | Status   |
| ---------------- | ----------------------- | ---------- | -------- |
| US-CLI-CLI-FLAGS | CLI Configuration Flags | 20         | Complete |
| **Total**        |                         | **20**     |          |
