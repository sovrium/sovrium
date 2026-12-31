# `sovrium --version` — Print Version Number

> **Feature Area**: CLI - Version Reporting
> **Aliases**: `sovrium --version`, `sovrium -v`, `sovrium version`
> **Source**: `src/cli/index.ts` (`showVersion`) + `src/cli/commands/update.ts` (`getCurrentVersion`)
> **E2E Specs**: `specs/cli/help-command.spec.ts` (CLI-VERSION-001..004)
> **Canonical Story**: [Help Command](../help-command.md) (`US-CLI-HELP-COMMAND`) — shares the spec file with `--help`

---

## US-CLI-COMMANDS-VERSION: `sovrium --version` Command Surface

**As a** developer or CI script that needs to verify which `sovrium` binary is installed,
**I want to** run `sovrium --version` (or `-v`, or `version`) to print the current version and exit 0,
**so that** I can gate workflow steps, troubleshoot bug reports, or confirm a `sovrium update` actually replaced the binary.

### Behavior

#### Aliases

All three forms print the same value and exit 0:

```bash
sovrium --version
sovrium -v
sovrium version
```

#### Source of the version string

`getCurrentVersion()` in `src/cli/commands/update.ts` reads the bundled `package.json` version field. This is the same string that the version-check probe in `sovrium update` compares against the latest GitHub Release tag, so `sovrium --version` and "version reported by `sovrium update`" stay in lockstep by construction.

#### Output format

A single line, no leading "v", no banner. Suitable for shell composition:

```bash
$ sovrium --version
0.4.8
```

### Example Invocations

```bash
# Long flag
$ sovrium --version
0.4.8
$ echo $?
0

# Short flag
$ sovrium -v
0.4.8

# Subcommand form
$ sovrium version
0.4.8

# Shell composition / CI gating
$ test "$(sovrium --version)" = "0.4.8" && echo OK
OK

# Combined with grep for major-version pinning
$ sovrium --version | grep -q '^0\.4\.' || exit 1
```

### Acceptance Criteria

The criteria below cover the **invocation contract** of the `--version` surface that the canonical `CLI-VERSION-001..004` specs in `specs/cli/help-command.spec.ts` do _not_ exercise: stream choice (stdout vs stderr), interaction with unrelated flags, and the "no network request" guarantee. Output-content coverage (semver format, package.json alignment, alias parity) lives under `US-CLI-HELP-COMMAND` in [help-command.md](../help-command.md).

| Spec ID                         | Criterion                                                                                                  | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-VERSION-001        | `sovrium --version` writes the version string to stdout (not stderr) for shell composition                 | ✅     |
| CLI-COMMANDS-VERSION-002        | `sovrium --version`, `sovrium -v`, and `sovrium version` produce byte-identical stdout                     | ✅     |
| CLI-COMMANDS-VERSION-003        | `sovrium --version` exits 0 even when unrelated flags (`--watch`, `--output`) are passed alongside         | ✅     |
| CLI-COMMANDS-VERSION-004        | `sovrium --version` does not perform any network request (verified by running with the GitHub API blocked) | ✅     |
| CLI-COMMANDS-VERSION-REGRESSION | Full `sovrium --version` invocation-contract workflow                                                      | ✅     |

### Implementation References

- Render function: `src/cli/index.ts` (`showVersion`)
- Version reader: `src/cli/commands/update.ts` (`getCurrentVersion`)
- Dispatch wiring: `src/cli/index.ts` (`exitCommands` table)
- E2E spec: `specs/cli/commands/version.spec.ts`
