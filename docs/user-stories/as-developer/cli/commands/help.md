# `sovrium --help` — Display Help Text

> **Feature Area**: CLI - Help Surface
> **Aliases**: `sovrium --help`, `sovrium -h`, `sovrium help`
> **Source**: `src/cli/index.ts` (`HELP_TEXT` + `showHelp()`)
> **E2E Specs**: `specs/cli/help-command.spec.ts` (CLI-HELP-001..006)
> **Canonical Story**: [Help Command](../help-command.md) (`US-CLI-HELP-COMMAND`)

---

## US-CLI-COMMANDS-HELP: `sovrium --help` Command Surface

**As a** developer using the Sovrium CLI for the first time,
**I want to** run `sovrium --help` (or `-h`, or `help`) to see the list of available commands and flags,
**so that** I can discover the surface area without leaving the terminal or opening a docs site.

### Behavior

#### Aliases

All three forms behave identically and exit with code 0:

```bash
sovrium --help
sovrium -h
sovrium help
```

#### Output content

The help text includes:

- **Commands section**: every implemented command with a one-line description
- **Options section**: shared flags (`--help`, `--version`, `--watch`, `--output`)
- **Supported formats**: list of recognized config extensions
- **Examples**: runnable command lines
- **Docs link**: `https://sovrium.com/docs/cli`

The full text lives in the `HELP_TEXT` constant in `src/cli/index.ts` so it can be kept in lockstep with the actual command surface.

#### Unknown command fallback

When an unrecognized `--<flag>` argument is passed, Sovrium prints an error and then renders the help text before exiting with code 1. This guarantees the user always sees the available commands when they typo a flag.

### Example Invocations

```bash
# Long flag
$ sovrium --help
Sovrium CLI — configuration-driven application platform

Usage:
  sovrium <command> [config] [options]
  sovrium [config]              Implicit `start` when the first argument is a config

Run:
  sovrium start [config]        Start the server (default command)
  sovrium stop                  Stop the running server
  sovrium restart [config]      Restart the running server
  sovrium reload                Hot-reload config without downtime
  sovrium build [config]        Build static site files

Project:
  sovrium init [dir]            Scaffold a new project (in [dir], or cwd)
  sovrium schema                Print JSON Schema to stdout
  sovrium validate <config>     Validate a config file against AppSchema
  sovrium seed [config]         Load seed/<table>.yaml data into the tables

Operate:
  sovrium admin create <email>  Create an admin user
  sovrium secret generate       Print fresh secrets as .env lines
  sovrium update                Update to the latest version

Options:
  --help, -h                    Show this help message
  --version, -v                 Show version number
  ...
$ echo $?
0

# Short flag
$ sovrium -h
... (same output)
$ echo $?
0

# Subcommand form
$ sovrium help
... (same output)

# Typo'd flag falls back to help and exits 1
$ sovrium --not-a-flag
Error: unknown flag --not-a-flag
... (help text follows)
$ echo $?
1
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for the `--help` surface specifically (stream choice, exit-stream behavior, unknown-flag fallback). Output-content coverage (which commands are listed, examples present) lives under `US-CLI-HELP-COMMAND` in [help-command.md](../help-command.md) (`CLI-HELP-001..006`).

| Spec ID                        | Criterion                                                                                              | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ | ------ |
| CLI-COMMANDS-HELP-001          | `sovrium --help`, `sovrium -h`, and `sovrium help` all print identical output and all exit 0           | ✅     |
| CLI-COMMANDS-HELP-002          | Help output goes to stdout (not stderr) when invoked explicitly via `--help`/`-h`/`help`               | ✅     |
| CLI-COMMANDS-HELP-003          | `sovrium --not-a-real-flag` (unknown long flag) prints an error and the help text, then exits non-zero | ✅     |
| CLI-COMMANDS-HELP-004          | Unknown-flag error message names the offending flag in stderr                                          | ✅     |
| CLI-COMMANDS-HELP-005          | `sovrium` invoked with no arguments at all does not crash with an unhandled exception                  | ✅     |
| CLI-COMMANDS-HELP-REGRESSION   | Full `sovrium --help` invocation-contract workflow                                                     | ✅     |
| CLI-COMMANDS-HELP-006          | Every dispatchable command honours `--help` instead of running                                         | ✅     |
| CLI-COMMANDS-HELP-007          | `sovrium init --help` prints help and scaffolds nothing                                                | ✅     |
| CLI-COMMANDS-HELP-REGRESSION-2 | `--help` is answered by every command and never runs it                                                | ✅     |

### Notes

**`--help` never runs the command (CLI-COMMANDS-HELP-006/007).** `init --help` scaffolds nothing and `stop --help` stops nothing: a flag whose entire purpose is "tell me what this does before I run it" must never be the thing that runs it.

**Answered once, centrally, not per command.** `runCommand()` in `src/cli/index.ts` short-circuits on `parsed.helpRequested` ahead of
BOTH the `exitCommands` and `persistentCommands` tables, looking the text up in
`src/cli/runtime/command-help.ts`. A new command inherits `--help` by appearing in that map rather than by
remembering to thread a flag. CLI-COMMANDS-HELP-006 asserts the contract across the whole surface
for exactly this reason: a per-command spec would let the next command ship without it.

**What `<command> --help` prints.** A per-command usage block, not the global help — every entry
opens with `Usage: sovrium <command> …` and lists that command's own arguments, options, and
environment variables. `sovrium --help`, `-h`, and `sovrium help` print the global command index. `help` and `version` are deliberately absent from the per-command map: they
have no options of their own, so `sovrium help --help` falls through to the global help.

### Implementation References

- Help text constant: `src/cli/index.ts` (`HELP_TEXT`)
- Render function: `src/cli/index.ts` (`showHelp()`)
- Dispatch wiring: `src/cli/index.ts` (`exitCommands` table, unknown-command branch)
- Central `--help` short-circuit: `src/cli/index.ts` (`runCommand()`)
- Per-command usage texts: `src/cli/runtime/command-help.ts` (`COMMAND_HELP`, `getCommandHelp`)
- E2E spec: `specs/cli/commands/help.spec.ts`
- Adjacent docs: [Help Command](../help-command.md)
