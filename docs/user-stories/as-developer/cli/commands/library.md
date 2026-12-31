# `sovrium library` — Browse and Install Ready-Made Blocks, Connections and Recipes

> **Feature Area**: CLI - Library
> **Commands**:
>
> - `sovrium library list [--kind block|connection|recipe] [--category <c>] [--format md|json]`
> - `sovrium library search <query> [--format md|json]`
> - `sovrium library show <id> [--format md|json]`
> - `sovrium library add <id>… [--set key=value]… [--as <name>] [--into <config>] [--dry-run] [--no-wire]`
>   **Source**: `src/cli/commands/library.ts`, the catalogue in `src/library/`
>   **E2E Specs**: `specs/cli/commands/library.spec.ts`
>   **Companion Stories**: [`library-catalogue.md`](../library-catalogue.md) (`US-CLI-LIBRARY-CATALOGUE`) — what every shipped entry must satisfy · [`docs-command.md`](../docs-command.md) (`US-CLI-DOCS-COMMAND`) — where each entry is documented
>   **Decisions**: `docs/user-stories/decisions.md` DEC-156 (install model) · DEC-157 (catalogue invariants)

---

## Why this exists

A Sovrium app is a config file. The fastest way to write a good one is to start from a piece someone already wrote well: a hero section, a pricing table, a Qonto connection with the right auth header, a "new form submission → Brevo contact" automation.

`sovrium library` ships a curated catalogue **inside the binary** — the same binary whose schema the entries were verified against — and copies an entry into the operator's project on request. It is the shadcn model applied to configuration: **the installed fragment belongs to the operator**. There is no runtime dependency on the library, no registry to reach, no update that changes an app behind its owner's back. Once installed, a fragment is ordinary config the operator edits like any other.

Three kinds ship:

| Kind         | Installs into | Example id             |
| ------------ | ------------- | ---------------------- |
| `block`      | `components`  | `block/hero-centered`  |
| `connection` | `connections` | `connection/qonto`     |
| `recipe`     | `automations` | `recipe/form-to-brevo` |

A recipe may **require** a connection (`recipe/form-to-brevo` requires `connection/brevo`); installing it installs the requirement too, unless the requirement is already present.

This is config-code-only work, the same class as `sovrium init`: a local command writing the operator's own files. It never mutates configuration over HTTP, never runs from the admin console, and exposes no MCP tool.

---

## US-CLI-COMMANDS-LIBRARY: Browse and Install Library Entries Into My Config

**As a** developer or AI agent building a Sovrium app,
**I want to** find a ready-made block, connection or automation recipe in the catalogue that ships with the binary and install it into my config with one command,
**so that** I start from a piece already verified against this version of Sovrium instead of writing it from scratch — and the installed fragment stays mine to edit.

### Browsing

- `library list` prints every entry: its id, kind, category and one-line title. `--kind` and `--category` narrow the list. `--format json` prints an array of `{ id, kind, category, title, tags, requires, env, provider }` for tooling.
- `library search <query>` ranks entries whose id, title, tags, category or provider name match the query, best match first, capped at 20.
- `library show <id>` prints one entry in full: what it installs and where, its parameters with their defaults, the environment variables it reads, what it requires, the provider documentation link and the date the entry was last verified against that provider (`verifiedOn`), and the `sovrium docs library/<kind>-<slug>` address of its manual article.

### Installing

`library add <id>` resolves the config the same way `sovrium start` does — the `app.ts`, `app.yaml` or `app.yml` in the working directory, or the file named by `--into`. Then:

1. **Parameters.** `--set key=value` fills an entry's declared parameters. An unknown key, or a required parameter left unset, is refused by name, listing the accepted keys. Nothing is written.
2. **The fragment.** One file per installed entry, beside the config: `library/<kind>/<slug>.yaml` for a YAML config, `library/<kind>/<slug>.ts` for a TypeScript one. Its first line is a provenance header, `# sovrium-library: <id>@<engine version>` (`// sovrium-library: …` in TypeScript), so a reader knows where the fragment came from and which binary produced it.
3. **Wiring a YAML config.** Sovrium appends exactly one line, `- $ref: ./library/<kind>/<slug>.yaml`, to the target key's block sequence (`components`, `connections` or `automations`), creating the key at the end of the file when it is absent. Every other byte of the config — comments, ordering, quoting — is left as it was.
   - The candidate config is **decoded before it is written**. If the config did not decode before the change, the command writes nothing at all and reports the existing problem the way `validate` does: the operator fixes their config first. If it would not decode after the change, the command writes nothing to the config, prints the line to add by hand, and exits 1.
   - A target key written as an empty inline list (`components: []`, the shape a new project starts with) holds nothing to lose: the `[]` is dropped, a trailing comment is kept, and the line goes below it as under a bare `components:`.
   - If the target key is any other value that is not a plain block sequence — a non-empty inline list (`components: [a, b]`), a `$ref` to another file, an anchor or an alias — Sovrium does not guess. It writes the fragment, leaves the config untouched, prints the exact line to add and where, and exits 0.
   - The write is guarded by the SHA-256 of the bytes it read: a config that changed on disk between the read and the write is not overwritten; the line is printed instead.
4. **Wiring a TypeScript config.** Sovrium never edits `app.ts`. It writes the fragment, prints the `import` line and the array entry to paste, and exits 0.
5. **Secrets.** An entry that reads environment variables adds their **names** — never a value — to `.env.example` beside the config, creating the file if absent and skipping names already listed. `.env` is never read or written. The command then prints the post-install steps: which variables to set, and for an OAuth2 connection the redirect URI to register with the provider (`<BASE_URL>/api/connections/<name>/callback`) and the app the operator must create on the provider's side.
6. **Collisions.** If the config already defines a component, connection or automation with the entry's name, the install is refused by name and suggests `--as <name>`, which installs the entry under another name (fragment path included). If the fragment file already exists with different bytes, it was edited by the operator: it is never overwritten unless `--update` is given (item 9), and the refusal prints that command.
7. **Re-installing is a no-op.** Adding an entry whose fragment is byte-identical and already wired changes nothing and exits 0, saying so.

8. **Tables the entry reads.** A data-bound block (a list of posts, a KPI over orders) or a recipe triggered by new records reads a table it never creates: the table belongs to the operator. Such an entry declares the table it expects, named by a parameter with a default (`table`, default `tasks`), and each field it reads (`title`, text) — a field may be renamed through its own parameter too. `library show` and the entry's manual article list them with the `--set` that rebinds each one. `add` refuses, before anything is written, when the config lacks the table or one of those fields, naming the table, each missing field with its type, and the `--set` that points the entry at the operator's own table. It never creates a table: deciding what a table holds is the operator's call, not a side effect of installing a block.

9. **Replacing an installed fragment (`--update`).** `add <id> --update` re-installs the fragment in place with what the running binary writes, edited or not, and its provenance line then names the running version. The parameters are the ones the fragment's `sovrium-library-params:` line records, each `--set` given with the flag overriding its own; a fragment that records none takes the entry's defaults. The command states what it replaced — `Replaced library/<kind>/<slug>.yaml — <id>@<old version>, edited since it was installed, with <id>@<version>` — so the operator knows an edit was discarded. The config is not wired a second time when the line is already there. Under `--dry-run` it prints `Would replace …` and writes nothing. Without `--update`, an edit is still never overwritten.

`--dry-run` prints exactly what `add` would do — the files it would write, the line it would add, the variable names it would append — and writes nothing. `--no-wire` writes the fragment and `.env.example` and prints the line instead of editing the config.

`--into <config>` must name a config inside the working directory. A path that resolves outside it — `..`, an absolute path elsewhere, a symlink out — is refused before anything is read, which is the same containment the config graph's own `$ref` resolution applies.

### Refusals

Every refusal exits 1, names what was wrong, and names what would have been accepted:

- an unknown entry id — and suggests `sovrium library search`;
- an unknown `--kind`, listing `block`, `connection`, `recipe`;
- an unknown `--format`, listing `md` and `json`;
- no config found in the working directory and no `--into` — naming `sovrium init`.

Each refusal spec carries a **positive control**, because an unknown subcommand also exits non-zero: a spec asserting only "exits 1" passes against a binary that has no `library` command at all.

### What the library never does

- It is never loaded by `sovrium start`, `build` or `validate`. The catalogue is imported lazily by the `library` and `docs` verbs only, and the boot-isolation unit test that pins better-auth's absence from a no-auth boot pins the library's absence too.
- It never executes an entry. An entry is data: a typed config fragment, its parameters and its prose.
- It never fetches anything. The catalogue is the one compiled into the binary.

### Example Invocations

```bash
$ sovrium library search qonto
connection/qonto   connection  finance   Business banking with Qonto (API key)
recipe/qonto-daily-transactions  recipe  finance  Import yesterday's Qonto transactions every morning

$ sovrium library add connection/qonto
Wrote library/connection/qonto.yaml
Wired connections in app.yaml (+1 line)
Added to .env.example: QONTO_LOGIN, QONTO_SECRET_KEY
Next: set QONTO_LOGIN and QONTO_SECRET_KEY, then read `sovrium docs library/connection-qonto`

$ sovrium library add block/hero-centered --set headline="Pilotez votre trésorerie" --as hero-home --dry-run
Would write library/block/hero-home.yaml
Would add to app.yaml under components:  - $ref: ./library/block/hero-home.yaml
Nothing written (--dry-run)
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                               | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LIBRARY-001          | `library list` prints every entry id with its kind and title, and `--kind` narrows the list to one kind                                                                                                 | ✅     |
| CLI-LIBRARY-002          | `library list --format json` prints a parseable array carrying each entry's id, kind, requires and environment variable names                                                                           | ✅     |
| CLI-LIBRARY-003          | `library search <query>` returns the matching entry first                                                                                                                                               | ✅     |
| CLI-LIBRARY-004          | `library show <id>` prints the secret names, verification date, install command and manual address of one entry                                                                                         | ✅     |
| CLI-LIBRARY-005          | `add --dry-run` prints the planned fragment and wiring line and writes nothing                                                                                                                          | ✅     |
| CLI-LIBRARY-006          | `add` into a YAML config writes the fragment and adds exactly one `$ref` line, leaving every other byte in place, and the config validates                                                              | ✅     |
| CLI-LIBRARY-007          | `--set` fills a declared parameter into the fragment                                                                                                                                                    | ✅     |
| CLI-LIBRARY-008          | Refuses an unknown `--set` key or a missing required parameter by name, writing nothing                                                                                                                 | ✅     |
| CLI-LIBRARY-009          | Refuses an entry whose name is already defined in the config, and `--as` installs it under another name                                                                                                 | ✅     |
| CLI-LIBRARY-010          | Re-adding an installed, unedited entry changes nothing and exits 0                                                                                                                                      | ✅     |
| CLI-LIBRARY-011          | Never overwrites an installed fragment the operator edited                                                                                                                                              | ✅     |
| CLI-LIBRARY-012          | A connection's environment variable names are appended to `.env.example` once each, with no value, and `.env` is never touched                                                                          | ✅     |
| CLI-LIBRARY-013          | A recipe installs the connection it requires, and both are wired                                                                                                                                        | ✅     |
| CLI-LIBRARY-014          | Into a TypeScript config, `add` writes the fragment, prints the import to paste and leaves `app.ts` unchanged                                                                                           | ✅     |
| CLI-LIBRARY-015          | `--no-wire` writes the fragment and prints the line without editing the config                                                                                                                          | ✅     |
| CLI-LIBRARY-016          | Does not wire a target key that is not a plain block sequence (a non-empty inline list, a `$ref`, an anchor): the config is left unchanged and the line is printed                                      | ✅     |
| CLI-LIBRARY-017          | Refuses to install into a config that does not validate before the change, leaving it byte-identical                                                                                                    | ✅     |
| CLI-LIBRARY-018          | Refuses an unknown entry id by name and points to `library search`                                                                                                                                      | ✅     |
| CLI-LIBRARY-019          | Refuses an unknown `--kind` or `--format` by name, listing the accepted values                                                                                                                          | ✅     |
| CLI-LIBRARY-020          | Refuses an `--into` path outside the working directory before writing anything                                                                                                                          | ✅     |
| CLI-LIBRARY-021          | Refuses to install when no config is found, naming `sovrium init`                                                                                                                                       | ✅     |
| CLI-LIBRARY-022          | Lists the tables an entry reads in `library show`, with the parameter that rebinds each one                                                                                                             | ✅     |
| CLI-LIBRARY-023          | Refuses to install an entry whose table the config does not define, naming the table and its fields and writing nothing                                                                                 | ✅     |
| CLI-LIBRARY-024          | Refuses an entry reading a field its table lacks, naming the field, and rebinding the field installs it                                                                                                 | ✅     |
| CLI-LIBRARY-025          | Refuses to install an entry reading a variable the config does not declare, printing the `env` lines to add and writing nothing                                                                         | ✅     |
| CLI-LIBRARY-026          | A block that adds a record installs the form it places with `formRef` beside it, wiring both under `components` and `forms`; installing it again changes nothing                                        | ✅     |
| CLI-LIBRARY-027          | Wires into a target key written as an empty inline list (`components: []`), turning it into a block list that holds the one line and keeping its comment                                                | ✅     |
| CLI-LIBRARY-REGRESSION   | A developer can find, preview and install a block, a connection and a recipe into one app, which still validates                                                                                        | ✅     |
| CLI-LIBRARY-028          | Re-adding an installed, unedited fragment with other parameters rewrites it, names each parameter that changed, and records the new ones in its header                                                  | ✅     |
| CLI-LIBRARY-029          | Re-adding a fragment edited after it was installed is refused as an edit, whatever the parameters, and the file is kept byte for byte                                                                   | ✅     |
| CLI-LIBRARY-REGRESSION-2 | A developer re-adds an installed block with new parameters and gets the new file                                                                                                                        | ✅     |
| CLI-LIBRARY-030          | `add --update` replaces an edited fragment in place with exactly what the running version writes, names the file, the version it replaced and that it was edited, and leaves the wired config as it was | ✅     |
| CLI-LIBRARY-031          | The refusal to overwrite an edited fragment prints the `--update` command that replaces it, and the file is kept byte for byte                                                                          | ✅     |
| CLI-LIBRARY-032          | `add --update` keeps the parameters the fragment records, and a `--set` given with it overrides that parameter and is the one recorded                                                                  | ✅     |
| CLI-LIBRARY-033          | `add --update --dry-run` names the fragment it would replace and the version it carries, and writes nothing                                                                                             | ✅     |
| CLI-LIBRARY-034          | An installed Brevo operation is addressed under `https://api.brevo.com/v3`, the versioned API root the connection declares, so `brevo/get-account` reaches `/v3/account`                                | ✅     |

### Re-adding with other parameters (CLI-LIBRARY-028 / -029)

Per [DEC-522](../../../decisions.md), the header records the parameters a fragment was written with (`sovrium-library-params:`), and a file that still matches a render with those parameters is rewritten with the new ones; only a file matching neither render is an edit, which is never overwritten.

### Replacing an installed fragment (CLI-LIBRARY-030 … -033)

A block copy installed by an earlier release has to follow the block when it changes, keeping the parameters it was written with. Per [DEC-551](../../../decisions.md), `--update` is the explicit, per-command consent to discard what is on disk; an edit is never overwritten without it.

### E2E Spec File

- `specs/cli/commands/library.spec.ts`

### Implementation References

```text
src/cli/commands/library.ts             # the verb; dispatched from src/cli/runtime/dispatch.ts, with a COMMAND_HELP entry opening with `Usage:`
src/library/manifest/define.ts          # defineLibraryEntry — the entry manifest shape
src/library/manifest/catalogue.ts       # the catalogue the verb and the manual import lazily
src/library/{block,connection,recipe}/<slug>.ts        # one entry per file
src/library/{block,connection,recipe}/<slug>.docs.md   # its manual article, when the entry needs prose beyond its manifest
```

- **Entries**: each built with `defineLibraryEntry({ id, kind, title, category, tags, description, params, env, requires, provider, fragment, example, stories })`. The `fragment` is a typed partial of the encoded app config, so an entry that stops matching the schema fails `tsc` before it fails a user.
- **Config resolution**: the same discovery `sovrium start` uses; the containment check is the project-directory jail the `$ref` resolver already applies.
- **Validate-before-write**: decode the candidate graph through the `ConfigGraphOverlay` of `src/infrastructure/config/ref-resolver.ts` — the path the config MCP's write tool takes — so the fragment and the edited root are judged together before either reaches the disk.
- **YAML output**: `Bun.YAML.stringify` for the new fragment file only. The root config is never re-serialised; it gains one inserted line.
- **Lazy load**: the catalogue is imported inside the `library` and `docs` handlers only. `src/infrastructure/layers/app-layer.test.ts`'s child-process probe asserts that no library module is loaded by a boot.
- **Out of scope**: editing `app.ts` (paste-only), `library diff` / `library upgrade`, third-party registries, MCP tools.

---

## Coverage Summary

| User Story              | Title                                             | Spec Count | Status   |
| ----------------------- | ------------------------------------------------- | ---------- | -------- |
| US-CLI-COMMANDS-LIBRARY | Browse and Install Library Entries Into My Config | 34         | Complete |
| **Total**               |                                                   | **34**     |          |
