# Config Write Tools over stdio (`{app}_config_write_file` and its three siblings)

> **Feature Area**: CLI - MCP (stdio transport, write surface)
> **Command**: `MCP_CONFIG_WRITE=1 sovrium mcp --project <dir>`
> **Source**: `src/cli/commands/mcp.ts`, `src/application/use-cases/config/config-mcp-tools.ts`
> **E2E Specs**: `specs/cli/commands/mcp-config-write.spec.ts`
> **Companion Story**: [`sovrium mcp`](./mcp.md) (`US-CLI-COMMANDS-MCP`) — the four READ tools this surface sits beside · [where a write may go](./mcp-config-write-places.md) (`US-CLI-COMMANDS-MCP-CONFIG-WRITE-PLACES`, CLI-MCP-WRITE-051 and -052)
> **Authorisation**: [ADR-022 amendment A8](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md), **surface 10** · **Product decision**: [ADR-036](../../../../architecture/decisions/036-desktop-app-local-development-environment.md)

---

## US-CLI-COMMANDS-MCP-CONFIG-WRITE: `sovrium mcp` Lets a Local AI Edit the Config File, Under Eight Bounds

**As a** person running Sovrium on my own machine who is not going to learn YAML,
**I want to** ask my own AI client to change my app and have it edit the config file safely — never breaking the app, never dropping my data, and always leaving me a way back,
**so that** the edit loop ADR-036 promises works without a terminal, while the file on disk stays the file I own and `git` still sees every change.

### Eight bounds, each a condition

A write tool can change what the instance runs. The tools are therefore stdio-only, default-off and jailed to one folder, and every one of the eight bounds below is a **condition of the authorisation** (ADR-022 A8). Each bound is an acceptance criterion.

### The three tools

Named `{app.name}_config_list_files`, `{app.name}_config_read_file` and
`{app.name}_config_write_file` — the `{appName}_…` prefix every compiled tool carries. A8 writes them bare (`config_list_files`) in its surface-10 list; the prefix is the convention.

| Tool                 | Arguments                                              | Result                                                                                  |
| -------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `_config_list_files` | none                                                   | `{ files: [{ path, sha256, bytes }] }` — the config graph, each path project-relative   |
| `_config_read_file`  | `{ path }`                                             | `{ path, content, sha256 }`                                                             |
| `_config_write_file` | `{ path, content, expectedSha, acknowledgeDataLoss? }` | `{ path, sha256, graphHash, snapshot, reloadHint, notices, placement? }` — or a refusal |

Annotations are the honest ones rather than the flattering ones: the two reads carry
`readOnlyHint: true`, and **the writer carries `destructiveHint: true`**, because overwriting a file
is a destructive update of that file whatever the tool then refuses to do to a table. A client that
asks the human before running a destructive tool is behaving correctly here.

`notices` on an accepted write is the list of warnings `sovrium validate` prints for the config as
written, the same list `_config_validate` returns, and `[]` when there are none
(CLI-MCP-WRITE-027). A warning names something the config still accepts, so it never refuses a write;
it tells the assistant what to fix next without a second call. A refusal is unchanged.

`placement` comes with a write that brings a new part in a file it does not belong in, such as a second
table inside `app.yaml`: `{ note, parts: [{ part, file }] }` names the file each belongs in
(CLI-LAYOUT-008). The file stands as it was sent.

### Why whole-file content, and not a patch

The tools move **whole file
bytes**, so the author's comments, key order, anchors and blank lines survive an edit untouched —
which a serialiser round-trip would silently destroy. The cost is that the caller must read before
it writes, and `expectedSha` is what makes that cost load-bearing rather than advisory.

### The eight bounds, as a pipeline

Every write runs the same ordered gauntlet, and each step's refusal names what it refused and why.
The order matters: the cheap structural refusals come before the ones that open a database.

1. **The path jail.** `path` is resolved against the project directory and must land inside it, both
   compared at their real path, so a symlinked `/var` → `/private/var` temp root is not mistaken for
   an escape. Every bound judges **the file the write really opens**, not the spelling the caller
   chose: a path in other letter case on a volume that ignores it, or through a folder link inside the
   project, is the file it reaches, for the protected locations (CLI-MCP-WRITE-047) and for the
   overlay of bound 3 (CLI-MCP-WRITE-046). Then: `.yaml` / `.yml` / `.json`
   only; no symlink; and never `.git/`, `.claude/`, `.env*`, the data directory, or
   `.sovrium-template.json`. A tool that can write `.env` is a credential-writing tool; a tool that
   can write `.git/` rewrites history. The data directory is the one the app itself would use: the
   one the server's environment names, else the one the project's own `.env` names, else
   `./.sovrium`, wherever the server was started from (CLI-MCP-WRITE-050). An app has one root
   config file: a write that would put another default root name (`app.yaml`, `app.yml`) beside the
   current one is refused and names the current one, while a partial of that name in a subfolder is
   written like any other ([where a write may go](./mcp-config-write-places.md), CLI-MCP-WRITE-051).
2. **`expectedSha`.** The caller states the sha256 of the bytes it based its edit on. A mismatch is
   refused and says to re-read — so the operator's own editor, saving in another window, cannot be
   silently overwritten. This is the bound that makes concurrent human editing safe rather than
   lucky.
3. **Decode before write.** The candidate bytes are overlaid **in memory** onto the resolved `$ref`
   graph and the whole graph is decoded through the real `AppSchema`. An invalid config never
   reaches the disk; the `findings` come back instead, in `sovrium validate --json`'s vocabulary.
   The overlay is what makes editing a **partial** safe: `config/tables/visits.yaml` is judged as
   part of the app it belongs to, not as a standalone document that happens to parse.
4. **No new `$ref` out of the jail.** A candidate that introduces a `$ref` resolving outside the
   project directory is refused. Otherwise bound 1 would guard the file being written while the
   file being _read_ walked out of the folder. The same holds for a `$ref` to a protected location
   of bound 1: it is refused by its place, before the file is read, so no answer quotes what the file
   holds (CLI-MCP-WRITE-048). A folder listed under `sharedFolders` follows the same rule: its
   `.claude/`, `.git/` and `.sovrium/` are protected, its ordinary files are not ([where a write may go](./mcp-config-write-places.md), CLI-MCP-WRITE-052).
5. **Migration pre-flight, where a server runs.** When a lock file is present and its database is
   reachable, `planConfigTableChanges` is run against the candidate and any `refusals` it reports
   are the write's refusal — in plain words, naming the table or column and the data at risk. A
   change the live database would refuse is refused **before the file changes**, rather than after
   the server has already stopped.
6. **Destructive changes are the operator's, never the AI's.** `acknowledgeDataLoss: true` is
   REQUIRED when the candidate **introduces** `allowDestructive: true` on any table, and whenever it
   **removes a field** (by `id`) from a table that carries the flag in the candidate, however long
   ago the flag was set (DEC-1880). Consent attaches to the loss, not to the moment the flag first
   appeared: the refusal names the table and each field leaving it and says their values are
   deleted for good. An edit that removes nothing (adding a field, renaming one while keeping its
   `id`, changing a label) is never asked about, even on such a table. The tool **never sets
   `allowDestructive` itself** — not as a convenience, not on request. An AI must not be able to delete a person's
   data by being agreeable about it. A write that adds a choice and leaves out one that records hold
   is refused with or without `acknowledgeDataLoss`: adding a choice is no reason to empty a record,
   so taking one out is a write of its own (DEC-2173 A8, CLI-MCP-WRITE-060).
7. **Implicit field ids.** A write that inserts a field mid-array into a table whose fields carry no
   explicit `id` is refused, citing `field-id-implicit`: ids are positional there, so an insert
   silently renumbers every field after it and re-points the data. The same insert into a table
   whose fields all carry explicit ids is accepted, because nothing moves.
8. **Atomic write, then a snapshot.** The bytes land via temp-file + rename, which the config watcher treats as a change, and the pre-write state is recorded in `<dataDir>/history/` so
   `sovrium history restore` has a version to put back.

### Who takes the snapshot

**`_config_write_file` snapshots the PRE-write state, and the watcher snapshots the accepted post-reload state** (`snapshotConfigGraph`, `src/cli/commands/config-snapshot-history.ts`). The write tool's snapshot is a **no-op when the newest existing snapshot already holds byte-identical files**, so the two never double up:

- **A `--watch` server is running.** It snapshotted the config it is currently serving, which IS the pre-write state, so the write tool finds it identical and skips. After the write the watcher snapshots the newly accepted config. History: `[pre, post]`.
- **Nothing is running.** Nobody else snapshots, so the write tool records the pre-write state. History: `[pre]`, with the post-write bytes only on disk.

In both shapes `pre` is in the history, which is what going back needs.

### Default off, and off in two different ways

`MCP_CONFIG_WRITE=1` is the opt-in, and it is an **environment variable rather than a config key** —
deliberately, per bound 1 of A8: a config key would let a config authorise its own editing.

It is honoured only when **both** hold:

- `MCP_CONFIG_WRITE=1`, and
- the project directory was named **explicitly**, by `--project <dir>` or an inherited
  `SOVRIUM_PROJECT_DIR`.

**Who sets it.** A developer types it once. The desktop app writes it into every entry it makes for a connected AI tool, and offers no switch to leave it out ([DEC-1895](../../../decisions.md) point 7): a person connects their tool to change their apps, and the six edit operations this variable also enables are bounded (closed shapes, no data loss without a counted consent, every version kept in History). Without it, a hand-written entry still serves the read tools only.

The second condition is not decoration. `sovrium mcp` falls back to `process.cwd()` when neither is
given, and `mcp.ts` says why that is the wrong root to confine against: _"the client chose the cwd,
not the operator"_. A write surface needs a root somebody chose on purpose.

The condition is captured from the explicit source, before `anchorProjectDir()` writes the resolved directory back into the environment. `CLI-MCP-WRITE-003` holds it, and its control is the same session WITH `--project`, which must list the write tools.

### On HTTP the variable is inert — and said so, not swallowed

A8 bound 2 is about **tool registration**, not about booting: _"an HTTP-served instance does not
register them, so there is no endpoint to reach"_. An HTTP instance with `MCP_CONFIG_WRITE=1`
therefore **boots normally and serves normally**; it simply compiles no write tool.
`APP-AI-MCP-CONFIG-007` holds that absence.

The variable is not **silently** ignored either, since an operator who set it on a deployed server may believe they enabled config writes over the network. `CLI-MCP-WRITE-004` asserts the boot says so, naming `MCP_CONFIG_WRITE` and pointing at
`sovrium mcp`.

### What this story does NOT cover

- **Any HTTP write path.** D2 stands literal and complete on HTTP, and A8 names a request for one as
  "a new decision and not an extension of this one".
- **Batch or multi-file transactions.** One file per call. A half-applied multi-file write is a
  broken app with no single sha to go back to.
- **`.mcpb` bundling**, the desktop shell, and anything at `/_admin`.
- **A YAML writer, a patch format, or a diff tool.** Whole bytes only.

### Configuration Example

```bash
# The desktop shell sets both; a developer types them once.
SOVRIUM_PROJECT_DIR=/Users/me/my-app
MCP_CONFIG_WRITE=1
```

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/my-app"],
      "env": { "MCP_CONFIG_WRITE": "1" }
    }
  }
}
```

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](../shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). The jail is the project directory plus the folders its root config on disk lists: a candidate's `$ref` into a listed folder is accepted, while CLI-MCP-WRITE-012 keeps refusing one outside them (`CLI-MCP-WRITE-029`). A listed folder is read-only to the tools (`CLI-MCP-WRITE-028`), and a candidate that changes `sharedFolders` is refused, so a client never widens the jail it works in (`CLI-MCP-WRITE-029`).

### Answers that fit

The 4,096-byte ceiling of [`sovrium mcp`](./mcp.md#every-answer-fits-a-small-model) binds these
tools too (DEC-1900). `_config_list_files` and `_config_read_file` answer in windows marked
`partial`, each with `total` and the arguments of the `next` one; a file window ends at a line end
and never inside a character, and carries the `sha256` of the whole file, so the parts put
together are the file's exact bytes and the digest a write needs. `_config_write_file` still takes
the whole file. A write refused with more findings than fit carries the first ones and how many
there are in all. Asked for a write tool without `MCP_CONFIG_WRITE`, the server answers a tool
error `not-allowed-here` naming the tools it does serve, and nothing is written.

### No undo tool

An AI tool that got a change wrong writes the right one: there is no undo tool (DEC-2174). A removal the owner agreed to drops a detail and its values, and another write does not
bring them back; the question that asks them says so. What was kept is reached by the person: in the
desktop app's History, or with `sovrium history restore`. The copy of the values an agreed write drops is taken before the drop, for that going back.

### The list a model sees: the operations first, within 4,096 bytes

The person's model chooses among the tools it is shown, and the weakest model the product is
designed for reads at most 4,096 bytes of tools. So with writes on, every form shows by default the
edit operations and the orientation tools (`where_is`, `config_status`), within
4,096 bytes: an operation takes at most 400 bytes, its description at most 150, and an argument is
explained by pointing to the manual or a skill, never restated in the list. The whole-file tools
(`config_read`, `config_read_file`, `config_write_file`, `config_list_files`, `config_schema`,
`config_validate`) are what a developer's own agent wants on a large app; they appear only when the
operator sets `MCP_CONFIG_WRITE=files`, in a list of at most 8,192 bytes, and never in the
desktop's forms (`--apps`, `--apps --app`). In every form, the one-app form included, an operation
is listed compactly (its name, its description, its argument names and which are required); its
whole input schema stays reachable in `sovrium op --list`, and every call is checked against it.
The read-only list, with writes off, is the four read tools.

The default changes by deprecation first: `MCP_CONFIG_WRITE=1` lists the whole-file tools, and the server says on its error stream that they leave the default list in the next release, naming `MCP_CONFIG_WRITE=files`.

### When the graph does not load

A config whose `$ref` graph fails to load (a partial missing or renamed) is the state an AI is most
often asked to repair, so the tools keep the names it was given: they take the app's `name` from
the root file alone, as for a config that loads but does not decode (DEC-1964, DEC-1969). Every
tool answers as before, the read and validate tools naming the file that could not be loaded, and a
root rewritten without the broken reference is accepted (`CLI-MCP-WRITE-043`). A root named inside the
project that lands outside it is never read for its name: the tools keep `sovrium_config_*`
(`CLI-MCP-WRITE-044`).

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                                              | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-MCP-WRITE-001        | With `MCP_CONFIG_WRITE` unset, no write tool is listed, while the four read tools in the same list prove it matchable                                                                                                                                                                                                                  | ✅     |
| CLI-MCP-WRITE-002        | With the flag and an explicit project, all three write tools are listed, the writer annotated `readOnlyHint: false`, and no undo tool is                                                                                                                                                                                               | ✅     |
| CLI-MCP-WRITE-003        | With the flag but no explicit project directory, no write tool is listed; the same run with `--project` lists all three                                                                                                                                                                                                                | ✅     |
| CLI-MCP-WRITE-004        | An HTTP instance booted with the flag says the variable is ignored, naming `MCP_CONFIG_WRITE` and `sovrium mcp`                                                                                                                                                                                                                        | ✅     |
| CLI-MCP-WRITE-005        | `_config_list_files` returns the whole `$ref` graph, project-relative, each `sha256` matching the file's real digest                                                                                                                                                                                                                   | ✅     |
| CLI-MCP-WRITE-006        | `_config_read_file` returns the bytes and the same `sha256` `_config_list_files` published for that path                                                                                                                                                                                                                               | ✅     |
| CLI-MCP-WRITE-007        | A write whose path escapes the project directory is refused and the file outside it is left byte-unchanged                                                                                                                                                                                                                             | ✅     |
| CLI-MCP-WRITE-008        | A write to `.env`, `.git/`, `.claude/` or the data directory is refused, each naming the location it refused                                                                                                                                                                                                                           | ✅     |
| CLI-MCP-WRITE-009        | A write to a non-config extension is refused, and a write through a symlink is refused                                                                                                                                                                                                                                                 | ✅     |
| CLI-MCP-WRITE-010        | A write carrying a stale `expectedSha` is refused, tells the caller to re-read, and leaves the file byte-unchanged                                                                                                                                                                                                                     | ✅     |
| CLI-MCP-WRITE-011        | A candidate that fails to decode is refused with `findings`, and the partial it targeted is byte-unchanged on disk                                                                                                                                                                                                                     | ✅     |
| CLI-MCP-WRITE-012        | A candidate introducing a `$ref` that resolves outside the project directory and every folder its root lists under `sharedFolders` is refused, naming the offending reference                                                                                                                                                          | ✅     |
| CLI-MCP-WRITE-013        | With a server running, a change the live database would refuse is refused before the file changes, naming the table, a field that holds values removed beside a changed formula included; a field renamed under its id beside a changed formula is written, and its values are there under the new name                                | ✅     |
| CLI-MCP-WRITE-014        | A candidate introducing `allowDestructive: true` on a table is refused without `acknowledgeDataLoss`, accepted with it; the tool never sets the flag itself                                                                                                                                                                            | ✅     |
| CLI-MCP-WRITE-015        | Inserting a field mid-array is refused citing `field-id-implicit`; the same insert with explicit ids is accepted                                                                                                                                                                                                                       | ✅     |
| CLI-MCP-WRITE-016        | An accepted write lands the candidate bytes, returns `sha256` + `reloadHint`, and records the PRE-write state in the history                                                                                                                                                                                                           | ✅     |
| CLI-MCP-WRITE-018        | The loop closes under `--watch`: a valid write is served, `_config_status` reports the reload, and a second write that takes the added detail away again, holding no value, is served in its turn                                                                                                                                      | ✅     |
| CLI-MCP-WRITE-019        | A write to `.claude/agents/sovrium-config-editor.md`, the agent file the person's own AI runs under, is refused naming `.claude/` as a protected location, and the file is byte-unchanged                                                                                                                                              | ✅     |
| CLI-MCP-WRITE-020        | A write through a directory that is a symlink pointing out of the project is refused, and the file it reaches is untouched                                                                                                                                                                                                             | ✅     |
| CLI-MCP-WRITE-021        | A `$currentUser` value the engine does not resolve (another letter case, an unknown property) is reported by the validate tool and refused by the write tool with a finding naming it, as `sovrium validate` refuses it, and the file is left unchanged                                                                                | ✅     |
| CLI-MCP-WRITE-027        | An accepted write returns `notices`: every warning `sovrium validate` prints for the written config, or an empty list; a warning never refuses the write                                                                                                                                                                               | ✅     |
| CLI-MCP-WRITE-028        | The config MCP lists a listed folder's files as read-only and refuses a write into that folder, naming it, the file unchanged                                                                                                                                                                                                          | ✅     |
| CLI-MCP-WRITE-029        | The config MCP refuses a candidate that changes `sharedFolders`, and accepts one that adds a `$ref` into a folder already listed                                                                                                                                                                                                       | ✅     |
| CLI-MCP-WRITE-030        | A candidate removing a field from a table that already carries `allowDestructive: true` is refused without `acknowledgeDataLoss`, naming the table and field; an edit removing nothing is accepted unasked                                                                                                                             | ✅     |
| CLI-MCP-WRITE-031        | With a server running, on SQLite and PostgreSQL, that refused removal leaves the column and its values in the database; the acknowledged one removes them                                                                                                                                                                              | ✅     |
| CLI-MCP-WRITE-060        | With a server running, on SQLite and PostgreSQL, a write that adds a choice and leaves out one records hold is refused, acknowledged or not, and every value stays; a write of its own that takes the choice out asks, then clears it                                                                                                  | ✅     |
| CLI-MCP-WRITE-061        | A write answers `graphHash`, the version of the files it left; the running app's `lastReload.graphHash` is that value once a reload has read the write, and `reloadHint` says to compare the two                                                                                                                                       | ✅     |
| CLI-MCP-WRITE-032        | `_config_list_files` for a graph too long for one answer answers it in parts of at most 4,096 bytes, each saying how many files in all; together they hold every file once                                                                                                                                                             | ✅     |
| CLI-MCP-WRITE-033        | `_config_read_file` of a file over 4,096 bytes answers it in parts that never split a line or a character, each with the whole file's `sha256`; put together they are the file's exact bytes; a small file answers whole                                                                                                               | ✅     |
| CLI-MCP-WRITE-034        | A write refused with more findings than fit answers within 4,096 bytes, with the first findings and how many there are in all, and the file keeps its bytes                                                                                                                                                                            | ✅     |
| CLI-MCP-WRITE-035        | Without `MCP_CONFIG_WRITE`, a call to the whole-file write tool is answered as a tool error `not-allowed-here` naming tools the server does serve, and the file keeps its bytes                                                                                                                                                        | ✅     |
| CLI-MCP-WRITE-036        | A write of a file over 4,096 bytes that this session read only in part is refused, naming the parts left and saying to join them, and the file keeps its bytes; once every part was read and joined, the whole file is written                                                                                                         | ✅     |
| CLI-MCP-WRITE-043        | When a file the config's `$ref` graph names is missing, the tools keep the app's name from the root file: `_config_validate` names the missing file, and a root rewritten without that reference is accepted and validates                                                                                                             | ✅     |
| CLI-MCP-WRITE-044        | When the graph does not load and the project's root file lands outside the project directory, the tools keep the `sovrium_config_` names and the name that root holds is never served                                                                                                                                                  | ✅     |
| CLI-MCP-WRITE-046        | A write is judged as the file it replaces, however the call or the config spells its path (another letter case where the volume ignores it, a folder link inside the project): a candidate that does not decode is refused with its finding, one that drops a field asks for `acknowledgeDataLoss`, and a valid one lands in that file | ✅     |
| CLI-MCP-WRITE-047        | A protected location is refused, for a write and for a read, however the path to it is spelled: another letter case where the volume ignores it, or a folder link inside the project; the refusal names the location and the file keeps its bytes                                                                                      | ✅     |
| CLI-MCP-WRITE-048        | A config that points at a protected location with a `$ref`, in the root or in a partial, is refused for a write; the refusal names the location, and the answer repeats nothing the file there holds                                                                                                                                   | ✅     |
| CLI-MCP-WRITE-050        | The data directory the project's own `.env` names is protected wherever the server was started from, in the one-app form and in the several-apps form                                                                                                                                                                                  | ✅     |
| CLI-MCP-WRITE-REGRESSION | One stdio session: list, read, every refusal, an accepted write, then the live reload loop end to end                                                                                                                                                                                                                                  | ✅     |
| CLI-MCP-WRITE-037        | With writes on, a desktop window's form (`--apps --app`) lists its operations within 4,096 bytes, each within 400 and each description within 150, and no whole-file tool                                                                                                                                                              | ✅     |
| CLI-MCP-WRITE-038        | With writes on, the several-apps form (`--apps`) lists its operations within 4,096 bytes, each within 400 and each description within 150, and no whole-file tool                                                                                                                                                                      | ✅     |
| CLI-MCP-WRITE-039        | With `MCP_CONFIG_WRITE=files`, the one-app form lists the whole-file tools beside the operations, each operation compact within 400 bytes, and the orientation tools, within 8,192 bytes                                                                                                                                               | ✅     |
| CLI-MCP-WRITE-040        | With `MCP_CONFIG_WRITE=1`, in the release that announces the change, the whole-file tools are still listed and the server says on its error stream that they leave the default list in the next release, naming `MCP_CONFIG_WRITE=files`                                                                                               | ✅     |
| CLI-MCP-WRITE-045        | GIVEN the studio's bookings and an AI tool connected to the app, WHEN the tool writes a whole file adding an automation, or asks to email each new booking to an outside address, THEN each is held, and the answer says the person can allow it in Sovrium's desktop app, never by editing the file or in a terminal                  | ✅     |
| —                        | In the release after the announcement, with `MCP_CONFIG_WRITE=1`, the one-app form lists the operations, `where_is` and `config_status` within 4,096 bytes and no whole-file tool (its spec is written with the flip)                                                                                                                  | [ ]    |

Withdrawn, since the AI editor has no undo ([DEC-2174](../../../decisions.md)): `CLI-MCP-WRITE-017`, `-022` to `-026`, `-041`, `-049`. The ids are not used again.

### Implementation References

- **Env var**: `src/domain/models/process-env/mcp.ts` — `MCP_CONFIG_WRITE`, off by default. It is not part of `validateMcpEnv`'s refusal rules: those
  all fail the boot, and this variable must not (see the HTTP section above).
- **The boot notice**: beside the other warnings `sovrium start` prints about an env var it is ignoring.
- **Tool definitions + dispatch**: `src/application/use-cases/config/config-mcp-tools.ts` —
  `compileConfigTools` compiles the write tools behind a flag, and `ConfigToolsProvider` names their operations. **No I/O here**: the
  jail check, the overlay decode, the pre-flight, the write and the snapshot all arrive injected
  from `src/cli/commands/mcp.ts`.
- **Refusals**: `{ kind: 'refused', code, message }` with an optional `data`, so `findings` ride along.
- **The jail predicate**: `findProjectJailEscape` / `parseProjectDirJail`
  (`src/domain/models/process-env/desktop.ts`).
- **Overlay decode**: `loadSchemaGraphForReload` (`src/cli/runtime/schema-loader.ts`) takes a `readFile` override so the candidate bytes stand in for one file of the graph; `decodeAppConfigObject` then runs.
- **Migration pre-flight**: `planConfigTableChanges`
  (`src/infrastructure/database/schema/schema-dry-run.ts`) and its `TableChange.refusals`.
- **Field ids**: `src/domain/models/app/tables/implicit-field-id-validation.ts` (`field-id-implicit`).
- **History**: `snapshotConfigGraph` + `historyDir` (`src/cli/commands/config-snapshot-history.ts`).
- **E2E spec**: `specs/cli/commands/mcp-config-write.spec.ts`
- **Stdio harness**: `runMcpStdioSession` (`specs/fixtures/cli.ts`)
