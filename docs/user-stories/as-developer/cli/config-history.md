# Config History

> **Feature Area**: CLI — every config a server applies kept with its date, listed, compared and restored from the command line
> **Schema**: none (no config key; one operator environment variable, `SOVRIUM_CONFIG_HISTORY_LIMIT`)
> **E2E Specs**: `specs/cli/config-history.spec.ts`
> **Decision**: DEC-1549

---

## Overview

Every edit to a config is a change someone may want to take back, and the person who made it may have no git, no remote and no reason to learn either. So Sovrium keeps its own history of the configs it accepts, on every server: one started with `--watch`, one started with `sovrium start`, in Docker or on a host.

One writer and one verb over what it keeps:

- **Every CLI server records what it applies.** The config a server boots, and every config a reload accepts (a save under `--watch`, or `sovrium reload` on any server), is copied whole into `<dataDir>/history/`, with its date, its hash, where it came from and, for a reload, the `--message` the operator gave. A refused config is never recorded.
- **`sovrium history`** lists the versions kept, newest first.
- **`sovrium history diff`** compares two of them, key by key, with every secret value masked.
- **`sovrium history restore`** writes one back into the project's files, after checking it still validates and after recording the files it replaces, so a restore can be undone.

### Inside the product's limits

A restore is a file written by the operator's own command on the host. The running server learns of it through the file, as it learns of any edit: the `--watch` watcher reloads, and any other server reloads on `sovrium reload`. There is no HTTP route, console page or MCP tool for it; the console's own record of applied versions is its Changelog, the boot ledger, which has no revert. Both sides of a diff are versions the history kept, so both are configs that ran.

A version restore puts a whole config state back. It never lists the objects a later version removed and never brings one of them back alone: that would be a trash, which Sovrium does not keep for configuration.

### Where it lives

```text
.sovrium/history/
  2026-11-15T09-10-51-411Z-942914531bb5/
    app.yaml
    config/pages.yaml
  2026-11-15T09-10-51-411Z-942914531bb5.json
  2026-11-15T10-42-07-301Z-9d950eca6a36/
    app.yaml
    config/pages.yaml
  2026-11-15T10-42-07-301Z-9d950eca6a36.json
```

Each directory is one version: the root config and every `$ref` partial or imported module, at the paths they occupy in the project. The file beside it records the root's name, the source (`boot`, `reload`, `before-write` for the config MCP's write tool, `before-restore`) and the reload message. A version written by an older Sovrium has no such file and lists with the source `unknown`.

Twenty versions are kept, the oldest dropped first. `SOVRIUM_CONFIG_HISTORY_LIMIT` sets the count from `0` (record nothing) to `500`.

---

## US-CLI-CONFIG-HISTORY: Keep, compare and restore every config a server applied

**As a** developer or an operator running a Sovrium app, with or without `--watch`,
**I want to** see every config my server applied with its date, compare two of them, and put an earlier one back,
**so that** I can undo a change that made the app worse without git, and see exactly what changed between two versions without reading two files side by side.

**Status**: `[x]` Complete

### Configuration

```bash
# Every version kept, newest first
sovrium history

# The same list for a script
sovrium history --json

# Say why a version exists when you apply it
sovrium reload --message "Add the invoices table"

# What changed between version 3 and the newest
sovrium history diff 3

# What changed between two named versions
sovrium history diff 942914531bb5 9d950eca6a36

# See what a restore would write, then do it
sovrium history restore 3 app.yaml --dry-run
sovrium history restore 3 app.yaml

# Keep more versions
SOVRIUM_CONFIG_HISTORY_LIMIT=100 sovrium start app.yaml
```

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](./shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). A version records the listed folders' config files the app reads, `history diff` compares them under the same masking (`CLI-HISTORY-038`), and `history restore` writes the app's own files only, naming each shared file it leaves as it is (`CLI-HISTORY-039`). CLI-HISTORY-031 and -037 keep applying to a file outside the app and every listed folder.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                       | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-HISTORY-001        | A server started without `--watch` records the config it booted, without the `.env` file or its values, in a private directory, and lists it as the current version             | ✅     |
| CLI-HISTORY-002        | `sovrium reload --message` records the applied config with its message as the newest version, and restarting an unchanged config adds none                                      | ✅     |
| CLI-HISTORY-003        | `--json` prints one document with the `sovrium-config-history` envelope and the typed keys of every version, newest first, an older entry listed with source `unknown`          | ✅     |
| CLI-HISTORY-004        | An empty history says that no version is kept yet and exits 0                                                                                                                   | ✅     |
| CLI-HISTORY-005        | `history diff` prints the changes between two kept versions under one heading per top-level key, the older version on the removed side, and compares with the newest by default | ✅     |
| CLI-HISTORY-006        | The diff never prints a secret value: a changed secret is reported without its value, and an environment reference is shown as written                                          | ✅     |
| CLI-HISTORY-007        | `history restore` writes the version's files back, records the files it replaced first, and restoring that record puts the project back                                         | ✅     |
| CLI-HISTORY-008        | `history restore --dry-run` names the files it would write and writes nothing                                                                                                   | ✅     |
| CLI-HISTORY-009        | A version that no longer validates is refused with exit 1 and nothing is written                                                                                                | ✅     |
| CLI-HISTORY-010        | An unknown version name is refused with exit 1, and an ambiguous one lists the versions it matches                                                                              | ✅     |
| CLI-HISTORY-011        | `SOVRIUM_CONFIG_HISTORY_LIMIT` sets how many versions servers keep, the oldest dropped first                                                                                    | ✅     |
| CLI-HISTORY-012        | `history --help` opens with `Usage:` and names the list, diff and restore forms, and `sovrium --help` lists the verb                                                            | ✅     |
| CLI-HISTORY-013        | A restore that would write through a link in the project is refused, and the file the link points at is untouched                                                               | ✅     |
| CLI-HISTORY-014        | A restore is refused when the version holds no root config, or when no config file names where to restore it                                                                    | ✅     |
| CLI-HISTORY-015        | `history diff --json` prints one `sovrium-config-history-diff` document, the older version always the `from` side                                                               | ✅     |
| CLI-HISTORY-016        | A reload message is kept only by the reload it came with: a refused reload drops it, and the next reload records none                                                           | ✅     |
| CLI-HISTORY-017        | A restore records every file it is about to overwrite, even when the newest version already matches the files it holds                                                          | ✅     |
| CLI-HISTORY-018        | With `SOVRIUM_CONFIG_HISTORY_LIMIT` at 0 a restore still records what it replaces, keeps it, and says so                                                                        | ✅     |
| CLI-HISTORY-019        | A restore records what it replaces even when the project is larger than the 5 MiB ceiling                                                                                       | ✅     |
| CLI-HISTORY-020        | A restore whose record of the replaced files cannot be written is refused and writes nothing                                                                                    | ✅     |
| CLI-HISTORY-021        | `history diff` and `restore --dry-run` never run a TypeScript version, and its lines are not printed                                                                            | ✅     |
| CLI-HISTORY-022        | A version record naming a root outside the version is not believed, and `diff` refuses a version holding a link                                                                 | ✅     |
| CLI-HISTORY-023        | A restore that would replace something other than a plain file is refused before anything is written or recorded                                                                | ✅     |
| CLI-HISTORY-024        | A restore that fails part way says which files it wrote and which it did not, and names the version that undoes it                                                              | ✅     |
| CLI-HISTORY-025        | Two versions of a split config whose root file is unchanged carry different hashes, and each hash restores its own version                                                      | ✅     |
| CLI-HISTORY-026        | Control characters read from the history are printed escaped, in a message and in a directory name                                                                              | ✅     |
| CLI-HISTORY-027        | A folder in the history that is not a version is never listed, counted, compared against or deleted                                                                             | ✅     |
| CLI-HISTORY-028        | A boot records the bytes it read, even when a file changed while the server was starting                                                                                        | ✅     |
| CLI-HISTORY-029        | `SOVRIUM_CONFIG_HISTORY_LIMIT` accepts only a whole number written in digits                                                                                                    | ✅     |
| CLI-HISTORY-030        | Restoring the oldest version of a full history keeps it, keeps the record of what it replaced, and says which version was dropped                                               | ✅     |
| CLI-HISTORY-031        | `diff` refuses a version whose `$ref` leaves the version, relative or absolute, and a restore of it says the outside file stays as it is                                        | ✅     |
| CLI-HISTORY-032        | A restore keeps the permissions of every file it replaces                                                                                                                       | ✅     |
| CLI-HISTORY-033        | A differing file under a linked folder refuses the whole restore by name, and no other file is written                                                                          | ✅     |
| CLI-HISTORY-034        | `--json` never prints a C1 control or an invisible format character raw, and the value it carries is unchanged                                                                  | ✅     |
| CLI-HISTORY-035        | The text list prints an invisible format character escaped, as `\u` and four hex digits                                                                                         | ✅     |
| CLI-HISTORY-036        | A restore removes only leftover temporary files, never a folder named like one, and finishes                                                                                    | ✅     |
| CLI-HISTORY-037        | A version that no longer validates is refused without echoing any value read from a file outside the project                                                                    | ✅     |
| CLI-HISTORY-038        | A version records the shared config files the app reads, and `history diff` shows a change made in a shared file without printing a secret value                                | ✅     |
| CLI-HISTORY-039        | `history restore` writes the app's own files only, and names the shared file it leaves as it is                                                                                 | ✅     |
| CLI-HISTORY-040        | `history restore` with `--dry-run` given a value still names the files it would write, and writes nothing                                                                       | ✅     |
| CLI-HISTORY-REGRESSION | A developer can record, list, compare and restore config versions, and undo the restore                                                                                         | ✅     |

### Implementation Notes

- **Writers** (`src/cli/commands/start-watch.ts`, `watch-reload-outcome.ts`): the session's `history` flag is true for every CLI server; both the boot and the reload call the "skip when the newest entry holds the same bytes" writer (`snapshotConfigGraphIfChanged`), with the source and, for a reload, the message. The reload message travels from `sovrium reload` to the server beside the signal (a small request file in the lock directory, removed once read); the server never trusts it for anything but this label.
- **Reading a version for a diff** goes through the loader `validate` uses (`loadSchemaGraphFromFile`), with no environment resolution, then the boot ledger's redactor and `diffSnapshots` (`src/application/use-cases/admin/boot-ledger-diff.ts`). The `~` line compares the unredacted leaves of the two sides, and only reports a path; it never prints either value.
- **Restore validates** through the same pipeline as `sovrium validate` and writes through `restoreSnapshot`, which writes only the files that differ and never deletes one.
- **Pruning** removes an entry's `<name>.json` with its directory.
- **No route, no MCP tool, no audit action**: nothing is served over HTTP.

### Unit contracts

Each is a deterministic count or outcome, with no clock bound:

| Function                                    | Input                                                                                                                        | Outcome                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `resolveHistoryLimit(env)`                  | unset · `"0"` · `"500"` · `"501"` · `"-1"` · `"2.5"` · `"abc"` · `""`                                                        | 20 · 0 · 500 · 20 + warning · 20 + warning · 20 + warning · 20 + warning · 20                                                   |
| `normaliseReloadMessage(s)`                 | `"  a\nb  "` · 250 × `x` · `""`                                                                                              | `"a b"` · 199 × `x` + `…` (200 characters) · `null`                                                                             |
| `resolveVersionRef(ref, v)`                 | `"1"` · `"3"` of 2 · a 12-hex hash borne by entries 2 and 5 · a 4-character prefix of two · a full name · `"abc"` · `"../x"` | newest · unknown · entry 2 (the newer) · ambiguous with both · that entry · unknown (prefix under four) · unknown, never a path |
| `pruneToLimit(dir, n)`                      | 25 entries, 25 siblings, `n = 20`                                                                                            | the 5 oldest directories and their 5 siblings removed, 20 + 20 remain                                                           |
| `pruneToLimit(dir, 0)`                      | any                                                                                                                          | the writer records nothing and removes nothing                                                                                  |
| `exceedsSizeCeiling(files)`                 | files totalling 5 MiB · 5 MiB + 1 byte                                                                                       | false · true                                                                                                                    |
| `currentVersion(v, disk)`                   | the newest and the third entry both equal the files on disk                                                                  | the newest is `current`, the third is not                                                                                       |
| `secretChanges(a, b)`                       | a connection secret literal changed, nothing else                                                                            | one `~` path, zero `-`/`+` lines                                                                                                |
| restore of an entry holding a symbolic link | any                                                                                                                          | refused, no file written, no before-restore entry                                                                               |

### Implementation References

- **Command**: `src/cli/commands/history.ts` (list, `diff`, `restore`), dispatched from `src/cli/index.ts`, with its help text in `src/cli/runtime/reference-help.ts`; it reads and writes through `config-snapshot-history.ts`.
- **Writers**: `src/cli/commands/start-watch.ts` (the boot) and `src/cli/commands/watch-reload-outcome.ts` (every accepted reload); `src/cli/commands/reload.ts` carries `--message` to the server.
- **Diff**: `src/application/use-cases/admin/boot-ledger-diff.ts` (`diffSnapshots`) and the boot ledger's redactor, reused as they are.
- **Environment**: `SOVRIUM_CONFIG_HISTORY_LIMIT`, parsed beside `parseDataDir` in `src/domain/models/process-env/`.
- **Manual**: `src/cli/commands/config-snapshot-history.docs.md` and `src/cli/commands/cli-lifecycle.docs.md`.
- **Decision**: DEC-1549.

### Unit contracts: processes, leftovers and links (DEC-1549 A4)

| Function                                  | Input                                                                                           | Outcome                                                                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `isProcessRunning(pid)`                   | `kill(pid, 0)` succeeds · throws `ESRCH` · throws `EPERM`                                       | true · false · true                                                                               |
| `sweepRestoreLeftovers(dest, alive)`      | a matching folder · a matching link to a file outside · a matching FIFO · an `EACCES` on remove | kept · the link removed, its target kept · kept · ignored, the restore goes on                    |
| `writeVersion(dir, name, files, record)`  | no version of that name · a version of that name with its record already present                | folder and record in place · the existing folder and record untouched, the existing name answered |
| `writeConfigFileInPlace(dest)` on `EXDEV` | the destination became a link, or a file of another owner, between the check and the write      | refused with the write tool's link or owner sentence; nothing written                             |
| `reportFinding(finding, projectDir)`      | a finding whose value came from `../shared/pages.yaml` · from `config/pages.yaml`               | the "read from … outside the project (not shown)" form · the value shown                          |

### Unit contracts: pruning, permissions and printing (DEC-1549 A3)

| Function                               | Input                                                                                      | Outcome                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `pruneAfterRestore(v, limit, keep)`    | 3 versions, limit 2, `keep` = the oldest and the record · limit 1, `keep` = two            | the middle one dropped · nothing dropped                                                     |
| `pruneToLimit(v, n)` with a record     | limit 1, newest is a reload, the one before a `before-restore`                             | both kept; a later `before-restore` releases the earlier one                                 |
| `writeVersion(dir, files)`             | the second file's copy fails                                                               | no folder named like a version exists; the `.incoming-` folder is gone                       |
| `sweepIncoming(dir, now)`              | `.incoming-` folders 30 min and 2 h old · `notes/`                                         | the 2 h one removed; the 30 min one and `notes/` kept                                        |
| `sweepRestoreLeftovers(dest, alive)`   | `app.yaml.4242.1731.restore` with pid 4242 dead · the same with pid alive · `app.yaml.bak` | removed · kept · kept                                                                        |
| `writeOne(dest)` on rename failure     | `EXDEV` · `EBUSY` · `EACCES`                                                               | in-place write after the re-check, mode kept · same · part-way stop                          |
| `writeOne(dest)` modes                 | destination 0600 · 0640 · new file under umask 022                                         | 0600 · 0640 · 0644                                                                           |
| `checkDestination` ownership           | owned by the running uid · by another uid                                                  | ok · refused with the "belongs to another account" sentence                                  |
| `printable(s)`                         | `"​"` · `"‮"` · `" "` · `"­"` · `"\u0085"` · `"é"`                                         | `"\\u200b"` · `"\\u202e"` · `"\\u2028"` · `"\\u00ad"` · `"\\x85"` · `"é"`                    |
| `jsonOut(v)`                           | a string holding U+0085, U+202E, U+2029                                                    | output holds `\u0085`, `‮`, ` ` escapes and none of the raw characters; it parses back equal |
| `normaliseReloadMessage(s)`            | `"a​b‮c"`                                                                                  | `"abc"`                                                                                      |
| `textLineCounts(a, b)` steps           | two 30,000-line files differing in 10 lines                                                | exact counts; comparison steps at most (n + m) × (D + 1)                                     |
| `textLineCounts(a, b)` fallback        | two files differing in 10,001 lines                                                        | multiset counts and the `about … (counted without aligning lines)` wording                   |
| `graphHash(files)`                     | `{a: "x\0b\0y"}` · `{a: "x", b: "y"}`                                                      | different hashes                                                                             |
| `captureGraphBytes(files)`             | sizes summing to 5 MiB + 1 byte                                                            | no file read; capture empty; the warning                                                     |
| boot capture lifetime                  | a `--watch` boot after its version is written                                              | the captured-bytes reference is cleared                                                      |
| `resolveVersionRef(path)` in a version | `./pages.yaml` · `../shared/x.yaml` · `/abs/x.yaml`                                        | inside · outside · outside                                                                   |

### Unit contracts: what a snapshot and a restore hold (DEC-1549 A2)

| Function                         | Input                                                                                         | Outcome                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `isVersionName(name)`            | `2026-11-01T09-00-00-000Z-a1b2c3d4e5f6` · `notes` · `0-scratch` · the same name plus `.json`  | true · false · false · false                                               |
| `graphHash(files)`               | the same paths and bytes in two orders · one byte changed in a `$ref` file · a path renamed   | equal · different · different                                              |
| `resolveHistoryLimit(env)`       | `0x10` · `1e2` · `+3` · `500.0` · `" 5"` · `-0` · `007`                                       | 20 + warning for the first six · 7                                         |
| `normaliseReloadMessage(s)`      | `"a\u001b[31mb"` · `"a\u0085b"` · `"a\tb"`                                                    | `"a[31mb"` · `"ab"` · `"a b"` (a tab is a space)                           |
| `printable(s)`                   | `"\u001b[0m"` · `"\u0000"` · `"\u009b"` · `"é"`                                               | `"\\x1b[0m"` · `"\\x00"` · `"\\x9b"` · `"é"`                               |
| `trustedRoot(record, files)`     | `app.yaml` held · `../x.yaml` · `/etc/x.yaml` · `app.ts` not held · `a/../app.yaml`           | `app.yaml` · fallback · fallback · fallback · fallback                     |
| `checkDestination(dir, path)`    | absent · regular file · regular file with two hard links · directory · FIFO · link on the way | ok · ok · refused · refused · refused · refused                            |
| `needsRecord(versions, set)`     | an older version holds every file of the set byte-equal · the newest holds all but one        | false · true                                                               |
| `writeSequentially(files)`       | three files, the second's rename fails                                                        | first written, second and third not, reported in path order                |
| `textLineCounts(a, b)`           | 3 lines vs the same 3 · one line changed · one line added at the end                          | 0/0 · 1 removed, 1 added · 0 removed, 1 added                              |
| `bytesEqual(a, b)`               | two buffers decoding to the same replacement character but different bytes                    | false                                                                      |
| `readReloadNote(note, pid, now)` | own pid, 10 s old · other pid · own pid, 121 s old · unparseable                              | the message · null · null · null (all four remove the file)                |
| `projectNote(record, dir)`       | record project equals `dir` · differs · absent                                                | none · `Version <ref> was recorded for <a>; restoring it into <b>.` · none |
