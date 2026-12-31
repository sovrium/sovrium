# Help & Version Commands

> **Feature Area**: CLI - Help & Version Commands
> **Schema**: `src/cli/index.ts`
> **E2E Specs**: `specs/cli/help-command.spec.ts`

---

## Overview

Sovrium provides CLI help and version commands. Help is accessible via `sovrium --help`, `sovrium -h`, or `sovrium help`. Version is accessible via `sovrium --version`, `sovrium -v`, or `sovrium version`. The help output displays all available commands, options, supported config formats, and usage examples.

---

## US-CLI-HELP-COMMAND: Display Help & Version Information

**As a** developer,
**I want to** run `sovrium --help` / `--version` (or their short / subcommand forms) to inspect the CLI surface — and then `sovrium start` — on a machine where I have configured nothing at all,
**so that** I can discover available commands, verify which version of Sovrium is installed, and get a running app without reading external documentation — and without first having to know which secrets Sovrium wants.

### CLI Usage

```bash
# Show help (flag, short flag, subcommand)
sovrium --help
sovrium -h
sovrium help

# Show version (flag, short flag, subcommand)
sovrium --version
sovrium -v
sovrium version

# Run the app with a genuinely empty environment
env -i PATH=$PATH HOME=$HOME sovrium start app.yaml
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                           | Status |
| ----------------------------- | ----------------------------------------------------------------------------------- | ------ |
| CLI-HELP-001                  | `sovrium --help` shows help and exits 0                                             | ✅     |
| CLI-HELP-002                  | `sovrium -h` shows help and exits 0                                                 | ✅     |
| CLI-HELP-003                  | `sovrium help` shows help and exits 0                                               | ✅     |
| CLI-HELP-004                  | Help lists all commands (start, build, schema, validate, --version)                 | ✅     |
| CLI-HELP-005                  | Help lists all options (--help, --version, --watch, --output)                       | ✅     |
| CLI-HELP-006                  | Help includes usage examples                                                        | ✅     |
| CLI-HELP-007                  | Help documents the essential environment variables                                  | ✅     |
| CLI-VERSION-001               | `sovrium --version` prints version and exits 0                                      | ✅     |
| CLI-VERSION-002               | `sovrium -v` prints version and exits 0                                             | ✅     |
| CLI-VERSION-003               | `sovrium version` prints version and exits 0                                        | ✅     |
| CLI-VERSION-004               | Version output matches package.json version                                         | ✅     |
| CLI-ZEROCONF-001              | `sovrium --help` succeeds with no encryption key configured                         | ✅     |
| CLI-ZEROCONF-002              | `sovrium --version` succeeds with no encryption key configured                      | ✅     |
| CLI-ZEROCONF-003              | `sovrium schema` succeeds with no encryption key configured                         | ✅     |
| CLI-ZEROCONF-004              | `sovrium init --help` succeeds with no encryption key configured                    | ✅     |
| CLI-ZEROCONF-005              | `sovrium start` boots with a completely empty environment                           | ✅     |
| CLI-ZEROCONF-006              | First boot writes `<dataDir>/encryption-key` at mode 0600 and the banner reports it | ✅     |
| CLI-ZEROCONF-007              | A second boot reuses the persisted key, with no regeneration                        | ✅     |
| CLI-ZEROCONF-008              | An explicit `SOVRIUM_ENCRYPTION_KEY` still wins over the key file                   | ✅     |
| CLI-ZEROCONF-009              | An unwritable data directory fails loud with an actionable message                  | ✅     |
| CLI-HELP-COMMAND-REGRESSION   | Full help & version command workflow                                                | ✅     |
| CLI-HELP-COMMAND-REGRESSION-2 | CLI entry point loads with no secrets configured                                    | [ ]    |
| CLI-HELP-COMMAND-REGRESSION-3 | A keyless install boots and provisions its own root secret                          | [ ]    |

### Zero-Config Entry Point

Sovrium's headline promise is that it runs zero-config. `sovrium --help` is the
first command a new user types, so it is also the first place that promise is
tested — and it must hold before the user has set a single environment variable.

The invariant is stronger than "help works": **loading the CLI entry point must
not require any secret.** `src/cli/index.ts` imports every command handler
eagerly, so the entry point's static import graph is shared by all commands. Any
module-level code in that graph which reads the environment and throws takes
down the _entire_ CLI, not just the command that pulled it in.

The key is resolved and memoized on FIRST USE (`src/infrastructure/crypto/token-encrypt.ts`), so importing the module reads no secret.

CLI-ZEROCONF-001..004 pin the invariant at the entry point rather than at any one
command. `schema` and `init --help` are included precisely because they are not
help: if only `--help` were guarded, the guard would pass while the entry point was fragile.

### The Root Secret (CLI-ZEROCONF-005..009)

`sovrium start` boots without `SOVRIUM_ENCRYPTION_KEY`, so an install needs no secret declared beforehand.

`SOVRIUM_ENCRYPTION_KEY` is the **root secret**, and it is provisioned
rather than demanded. Resolution order:

1. `SOVRIUM_ENCRYPTION_KEY` is set → use it (CLI-ZEROCONF-008).
2. `<dataDir>/encryption-key` exists → read it (CLI-ZEROCONF-007).
3. Otherwise → generate 32 random bytes, persist at mode `0600`, use it
   (CLI-ZEROCONF-005/006).
4. The data directory cannot be written → **fail loud** (CLI-ZEROCONF-009).

There is either a real per-install secret or an error, never a third thing: no built-in constant and no in-memory key.

The key lands in `.sovrium/` **beside the SQLite database it protects**, so on an
ephemeral filesystem the two die together and no orphaned ciphertext survives a
key it can no longer be read with.

#### Banner vocabulary

An operator must be able to tell a generated secret from a supplied one without
reading the filesystem, so the startup summary names the SOURCE. The specs assert
this vocabulary, and it is the contract:

| Situation                    | Startup line                                             |
| ---------------------------- | -------------------------------------------------------- |
| Env var supplied             | `✓ Encryption key: from SOVRIUM_ENCRYPTION_KEY`          |
| Key file read                | `✓ Encryption key: from .sovrium/encryption-key`         |
| Key file generated this boot | `✓ Encryption key: generated at .sovrium/encryption-key` |

The distinction between the second and third rows is what CLI-ZEROCONF-007 turns
into an assertion: a regenerated key makes every stored connection token
permanently undecryptable, and that failure is otherwise silent.

#### Testing notes

The specs for `start` build the child environment from an explicit allowlist (rather than spreading `process.env` and blanking entries) and run in a throwaway working directory: a spawned server inherits the worker's `process.env` and writes to `./.sovrium/` relative to its working directory, so the suite must never write a key file into the checkout. CLI-ZEROCONF-009 blocks the data directory with a regular file in the parent path rather than with `chmod`: a job running as root would walk straight through a permission bit and the spec would pass while asserting nothing.

A spec for the keyless commands clears `SOVRIUM_ENCRYPTION_KEY` and `SOVRIUM_ALLOW_INSECURE` _explicitly_: the test harness sets a key for every spawn, and a spec that merely omits these variables inherits it and passes while catching nothing.

### Implementation References

- CLI entry point: `src/cli/index.ts`
- Root-secret resolution + persistence: `src/infrastructure/crypto/root-secret.ts` (CLI-ZEROCONF-005..009)
- Data-directory layout: `src/domain/models/process-env/data-dir.ts` (`parseDataDir`; `encryption-key` sits beside `database.db`, `lock` and `storage/`)
- Security posture: `src/infrastructure/process/security-posture.ts`
- E2E specs: `specs/cli/help-command.spec.ts`

---

## Coverage Summary

| User Story          | Title                              | Spec Count             | Status  |
| ------------------- | ---------------------------------- | ---------------------- | ------- |
| US-CLI-HELP-COMMAND | Display Help & Version Information | 20 + 3 regressions     | Partial |
| **Total**           |                                    | **20 + 3 regressions** |         |
