# Starting Server

> **Feature Area**: CLI - Development Server
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/starting-server/`

---

## Overview

Sovrium provides a CLI command `sovrium start` to start a development server from a configuration file. The command supports multiple configuration formats (YAML, JSON), automatic format detection, environment variable configuration, and watch mode for live reloading during development.

---

## US-CLI-STARTING-SERVER-CONFIG-SOURCES: Configuration Sources

**As a** developer,
**I want to** load my Sovrium application configuration from YAML, JSON, or auto-detected formats,
**so that** I can use the right configuration source for my workflow without specifying the format manually.

### Configuration Examples

```yaml
# app.yaml - Human-readable with comments
name: My Application
version: 1.0.0

tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        required: true
        unique: true

pages:
  - id: home
    name: home
    path: /
    meta:
      title: Welcome

theme:
  colors:
    primary: '#3b82f6'
```

```json
{
  "name": "My Application",
  "version": "1.0.0",
  "tables": [
    {
      "id": 1,
      "name": "users",
      "fields": [
        { "id": 1, "name": "email", "type": "email", "required": true, "unique": true },
        { "id": 2, "name": "name", "type": "text", "required": true }
      ]
    }
  ],
  "pages": [{ "id": 1, "name": "home", "path": "/", "meta": { "title": "Welcome" } }]
}
```

### CLI Usage

```bash
# Format auto-detected from extension
sovrium start app.json      # Detects JSON
sovrium start app.yaml      # Detects YAML
sovrium start app.yml       # Detects YAML
sovrium start config.JSON   # Case-insensitive detection
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-YAML-001   | Server starts with valid YAML config file                                                                                                                | ✅     |
| CLI-START-YAML-002   | Supports .yml file extension                                                                                                                             | ✅     |
| CLI-START-YAML-003   | Invalid YAML syntax returns clear error message                                                                                                          | ✅     |
| CLI-START-YAML-004   | Schema validation errors are reported                                                                                                                    | ✅     |
| CLI-START-YAML-005   | YAML-specific features work (comments, anchors)                                                                                                          | ✅     |
| CLI-START-YAML-006   | Comprehensive YAML config with all features works                                                                                                        | ✅     |
| CLI-START-YAML-007   | File not found error is reported for YAML config                                                                                                         | ✅     |
| CLI-START-JSON-001   | Server starts with valid JSON config file                                                                                                                | ✅     |
| CLI-START-JSON-002   | Invalid JSON syntax returns clear error message                                                                                                          | ✅     |
| CLI-START-JSON-003   | Schema validation errors are reported                                                                                                                    | ✅     |
| CLI-START-JSON-004   | File not found error is reported with helpful message                                                                                                    | ✅     |
| CLI-START-JSON-005   | JSON config with all app schema features works                                                                                                           | ✅     |
| CLI-START-JSON-006   | Environment variable overrides work with JSON                                                                                                            | ✅     |
| CLI-START-JSON-007   | A config naming an unknown field type is refused when the server starts on it, with the sentence `sovrium validate` prints, before any table is migrated | ✅     |
| CLI-START-FORMAT-001 | Auto-detects JSON format from .json extension                                                                                                            | ✅     |
| CLI-START-FORMAT-002 | Auto-detects YAML format from .yaml extension                                                                                                            | ✅     |
| CLI-START-FORMAT-003 | Auto-detects YAML format from .yml extension                                                                                                             | ✅     |
| CLI-START-FORMAT-004 | Reports error for unsupported file extensions                                                                                                            | ✅     |
| CLI-START-FORMAT-005 | Handles mixed case extensions correctly                                                                                                                  | ✅     |

### Implementation References

- **Source choice**: `src/cli/runtime/schema-loader.ts`, `src/infrastructure/config/config-discovery.ts`
- **Format detection**: `src/domain/kernel/config-parsing/format-detection.ts`
- **Local files and `$ref`**: `src/infrastructure/config/file-loader.ts`, `src/infrastructure/config/ref-resolver.ts`

---

## US-CLI-STARTING-SERVER-RUNTIME-MODES: Runtime Modes

**As a** developer,
**I want to** run my Sovrium server in different runtime modes (environment-variable configuration, watch-mode hot reload, production pre-compiled CSS),
**so that** I can deploy across environments, develop with live reloading, and run optimized production servers.

### CLI Usage

```bash
# Environment variable configuration
export APP_SCHEMA='{"name": "My App", "tables": []}'
sovrium start

export APP_SCHEMA='https://config.example.com/app.yaml'
sovrium start

# Watch mode (development)
sovrium start app.yaml --watch
sovrium start app.yaml -w

# Production mode (pre-compiled CSS)
NODE_ENV=production sovrium start app.yaml
SOVRIUM_CSS_FILE=custom/path.css NODE_ENV=production sovrium start app.yaml

# Development: compiles CSS at runtime (default behavior)
sovrium start app.yaml
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                      | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-ENV-001                              | Loads inline JSON from APP_SCHEMA environment variable                                                                                                                                         | ✅     |
| CLI-START-ENV-002                              | Loads inline YAML from APP_SCHEMA environment variable                                                                                                                                         | ✅     |
| CLI-START-ENV-003                              | Loads schema from remote JSON URL                                                                                                                                                              | ✅     |
| CLI-START-ENV-004                              | Loads schema from remote YAML URL                                                                                                                                                              | ✅     |
| CLI-START-ENV-005                              | File path argument takes priority over environment variable                                                                                                                                    | ✅     |
| CLI-START-ENV-006                              | Invalid JSON in environment variable returns clear error                                                                                                                                       | ✅     |
| CLI-START-ENV-007                              | Invalid YAML in environment variable returns clear error                                                                                                                                       | ✅     |
| CLI-START-ENV-008                              | Unreachable URL returns clear error message                                                                                                                                                    | ✅     |
| CLI-START-ENV-009                              | URL returning non-schema content returns clear error                                                                                                                                           | ✅     |
| CLI-START-ENV-010                              | Auto-detects JSON format from Content-Type header                                                                                                                                              | ✅     |
| CLI-START-ENV-011                              | Auto-detects YAML format from file extension in URL                                                                                                                                            | ✅     |
| CLI-START-ENV-012                              | The query string of an `APP_SCHEMA` URL never decides the format: `/config.yaml?download=config.json` served as `binary/octet-stream` boots as YAML                                            | ✅     |
| CLI-START-PRODUCTION-001                       | Production serves a pre-compiled stylesheet whose first line records the engine version and design that built it, byte for byte                                                                | ✅     |
| CLI-START-PRODUCTION-002                       | Missing pre-compiled file falls back to runtime CSS with warning                                                                                                                               | ✅     |
| CLI-START-PRODUCTION-003                       | Development ignores pre-compiled CSS, compiles at runtime                                                                                                                                      | ✅     |
| CLI-START-PRODUCTION-004                       | Startup log shows "CSS loaded from file" in production                                                                                                                                         | ✅     |
| CLI-START-PRODUCTION-005                       | Startup log shows "CSS compiled" in development                                                                                                                                                | ✅     |
| CLI-START-PRODUCTION-006                       | `SOVRIUM_CSS_FILE` env var overrides path in production                                                                                                                                        | ✅     |
| CLI-START-PRODUCTION-007                       | Production serves CSS with correct Content-Type header                                                                                                                                         | ✅     |
| CLI-START-PRODUCTION-008                       | A pre-compiled stylesheet with no such first line is ignored, with one warning naming the file, and the stylesheet is compiled afresh                                                          | ✅     |
| CLI-START-PRODUCTION-009                       | A pre-compiled stylesheet whose first line names another engine version is ignored, with one warning, and compiled afresh                                                                      | ✅     |
| CLI-START-PRODUCTION-010                       | A pre-compiled stylesheet built for a design the config no longer declares is ignored, with one warning, and compiled afresh                                                                   | ✅     |
| CLI-START-PRODUCTION-011                       | In development, a stale file named by `SOVRIUM_CSS_FILE` is ignored the same way, with one warning                                                                                             | ✅     |
| CLI-START-PRODUCTION-012                       | An app that declares a `design` is served from the pre-compiled stylesheet built for it, byte for byte; the operator console beside it compiles its own stylesheet, with no stale-file warning | ✅     |
| CLI-START-PRODUCTION-013                       | The pre-compiled stylesheet lives in the data directory: `sovrium build` writes `<SOVRIUM_DATA_DIR>/output.css` and production serves it from there                                            | ✅     |
| CLI-START-PRODUCTION-014                       | The operator console is never served the app's pre-compiled stylesheet, even one carrying the generic stamp, and no warning is printed for it                                                  | ✅     |
| CLI-START-WATCH-001                            | Activates watch mode with --watch flag                                                                                                                                                         | ✅     |
| CLI-START-WATCH-002                            | Activates watch mode with -w short flag                                                                                                                                                        | ✅     |
| CLI-START-WATCH-003                            | Reloads server when JSON config file changes                                                                                                                                                   | ✅     |
| CLI-START-WATCH-004                            | Reloads server when YAML config file changes                                                                                                                                                   | ✅     |
| CLI-START-WATCH-005                            | Keeps old server running when new config is invalid                                                                                                                                            | ✅     |
| CLI-START-WATCH-006                            | Displays watch status messages in correct sequence                                                                                                                                             | ✅     |
| CLI-START-WATCH-007                            | Watch mode is not activated without --watch or -w flag                                                                                                                                         | ✅     |
| CLI-START-WATCH-008                            | A metadata edit swaps in place with a one-line summary and no boot banner                                                                                                                      | ✅     |
| CLI-START-WATCH-009                            | A config whose CSS fails to compile keeps the port serving                                                                                                                                     | ✅     |
| CLI-START-WATCH-010                            | Keeps serving on the same port when a table change is refused by the migration                                                                                                                 | ✅     |
| CLI-START-WATCH-011                            | Reloads when a failed save is undone by restoring the previous bytes                                                                                                                           | ✅     |
| CLI-START-WATCH-012                            | Recovers the port and reports the true outcome when a reload fails after the stop                                                                                                              | ✅     |
| CLI-START-WATCH-013                            | Refuses a restart-class reload BEFORE the stop when the migration pre-flight cannot read the database, publishing `phase: "preflight"` with the cause                                          | ✅     |
| CLI-START-WATCH-014                            | A save made while the boot is still reading the config is served, at boot or by a reload, without a further save                                                                               | ✅     |
| CLI-START-WATCH-015                            | A save made to a linked TypeScript module while the boot is still reading the config is served, at boot or by a reload, without a further save                                                 | ✅     |
| CLI-START-WATCH-016                            | A watched save naming an unknown field type is refused when the config is read, with the sentence `sovrium validate` prints, and the previous configuration keeps serving                      | ✅     |
| CLI-STARTING-SERVER-RUNTIME-MODES-REGRESSION-2 | An unanswerable pre-flight refuses instead of costing the operator their port                                                                                                                  | [ ]    |

### Implementation Notes

#### A query string never picks the parser (CLI-START-ENV-012)

A remote `APP_SCHEMA` document is parsed by its `Content-Type` when that names YAML or JSON (CLI-START-ENV-010), then by the extension of the URL's path, then by trying JSON and falling back to YAML. A query string is never read for this, the rule `sovrium init --from-url` follows ([CLI-INIT-REMOTE-017..020](init-command.md)). A decisive `Content-Type` wins here, where `init` lets the path win because the path also names the file it writes.

#### A config refused by validate is refused by a start and a reload (CLI-START-JSON-007, CLI-START-WATCH-016)

DEC-1542. The start, the reload and `sovrium validate` share one set of read checks, so a table field of an unknown type is refused with the sentence validate gives, before any table is migrated. A refused reload publishes `phase: load` and keeps the previous configuration serving.

#### A save during the boot is not lost (CLI-START-WATCH-014, -015)

The watcher compares what is on disk once it is up with what the boot read, so a save landing between the boot's read of the config and the start of the watch is reloaded. This covers the root file's text, and every file of the graph modified after the boot began reading. Nothing extra is reloaded when no file changed. The specs make the window deterministic with a TypeScript config whose evaluation signals that its source was read and then holds the boot for two seconds.

#### A stale pre-compiled stylesheet is ignored, not served (CLI-START-PRODUCTION-001, -008..-014)

`sovrium build` writes the app's stylesheet to `output.css` in the data directory — `.sovrium/output.css` by default, `<SOVRIUM_DATA_DIR>/output.css` when the data directory is moved, or the exact path in `SOVRIUM_CSS_FILE` (`-013`, `-006`) — so a production `sovrium start` can serve it instead of compiling.

The first line of the file records what built it: `/*! sovrium-css <hash> */`, where the hash covers the engine version, its default stylesheet and the design. On boot the server reads that line before anything else. A match means the file was built by this engine for this config, and it is served byte for byte, stamp line included (`-001`), whatever the config declares (`-012`). Anything else — no such line (`-008`), another engine's hash (`-009`), a hash for a design the config does not declare (`-010`) — means the file is stale. The server then ignores it, prints ONE warning naming the path and the remedy (re-run `sovrium build`), compiles the stylesheet itself, and says in its startup CSS line that a stale pre-compiled file was ignored. The file on disk is never rewritten except by the next `sovrium build`. Development applies the same check whenever `SOVRIUM_CSS_FILE` names a file (`-011`); the default development path never reads one (`-003`).

There is no strict mode and no environment variable for it: a stale file is a fact to warn about once and work around, not a reason to refuse a boot.

The operator console is the one surface that reads nothing from the file. Its stylesheet carries a scoped copy of the operator's design system that no app stylesheet holds, so the file can never be its stylesheet (`-014`, `-012`). The console compiles its own, and no warning is printed: the file is right for the app it is served to.

#### A pre-flight that cannot ask refuses (CLI-START-WATCH-013)

A restart-class save is checked against the database before the listener stops. When the database cannot be read, the save is refused: whatever stopped the pre-flight would also stop the previous app booting against that database, so going ahead could cost the operator the port. If the obstruction is transient the operator still has a serving port and saves again; if it is not, they get a message naming the cause. The verdict is published as `phase: "preflight"` with `outcome: "kept"`, so a supervisor can tell "fix your config" from "fix your database", and the cause travels with it as a finding.

#### A bad save never costs the running server (CLI-START-WATCH-005, -009)

`reloadServer` decodes the new configuration before it stops anything, so a typo or a property `AppSchema` does not declare is refused while the listener is up (`-005`). A render-only save never stops the listener, so a stylesheet that fails to compile cannot unbind the port (`-009`). That criterion asserts the port, not the log: whether such a save is reported as a failure depends on whether CSS is compiled at swap time, which is an implementation choice.

**The shape of every `[watch]` line is owned elsewhere.** These criteria assert what the watch loop _does_. What its lines _look like_ is `US-CLI-SERVER-LOGGING-JOURNAL` in [`cli/server-logging.md`](./server-logging.md): flush-left `HH:MM:SS [watch] Sentence`, no blank line between entries, `formatDuration` for the reload time (`CLI-LOG-JOURNAL-001`, `-002`, `-003`, `-004`, `-007`). `CLI-START-WATCH-006` ("watch status messages in correct sequence") is therefore about ORDER, never about margin, clock or spacing. `[server] listening on …` and `[server] stopped` are structured runtime lines that land in the same journal: they follow its grammar in development (`CLI-LOG-JOURNAL-005`, `-009`) and the `[<ISO>] [<LEVEL>] <message>` shape in production (`-006`).

#### Reload never lies, never stays down (`-010`, `-011`, `-012`)

**The order of a restart-class reload**: decode → pre-flight (the migration plan against the live database) → stop and start → and, if something still fails after the stop, re-boot the retained last-good app on the same port. Only if THAT fails too is the server down.

**Three outcomes, three sentences.** The wording is part of the contract, and each sentence is printed only when it is true of the listener:

| outcome       | sentence                                  | true when                                                  |
| ------------- | ----------------------------------------- | ---------------------------------------------------------- |
| `kept`        | `the previous server is still serving`    | nothing was stopped — the pre-flight refused it            |
| `rolled-back` | `the previous configuration was restored` | it was stopped, the new boot failed, the old one came back |
| `down`        | `the server is DOWN` (plus what to do)    | the rollback failed too                                    |

`CLI-START-WATCH-010` — a table change the migration refuses. A `tables` save can never be hot-swapped, and a drop of a column records hold values in, without `allowDestructive: true`, is decidable read-only against the live database beforehand (`planConfigTableChanges`, `src/infrastructure/database/schema/schema-dry-run.ts`), so it is refused before the stop. A column no record fills drops without asking. The refusal reaches the operator carrying the word `allowDestructive`.

`CLI-START-WATCH-011` — undoing a bad save must reload. **A save is treated as a no-op rewrite only when the last attempt SUCCEEDED and its fingerprint is unchanged.** After a failed attempt, the next save always reloads, the restoring of the previous bytes included: the undo is the operator's first move.

`CLI-START-WATCH-012` — a failure the pre-flight does not catch, asserted with a required `env` variable that nothing sets. The criterion does not dictate which answer is taken: refusing before the stop and rolling back both leave the operator a working port. What it fixes is that the printed sentence agrees with what happened to the listener.

The files a failed save brought into the graph stay watched: see `CLI-START-WATCH-GRAPH-007` under [Watch Config Graph](#us-cli-starting-server-watch-config-graph-watch-config-graph).

### Implementation References

- **`APP_SCHEMA`**: `src/domain/models/process-env/app-schema.ts`, `src/infrastructure/config/remote-loader.ts`
- **Watch mode**: `src/cli/commands/start-watch.ts`, `src/cli/commands/reload-server.ts`, `src/cli/commands/reload-preflight.ts`
- **Stylesheet**: `src/infrastructure/css/compiler.ts` (`acceptsPrecompiledStamp`)

---

## US-CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE: Watch Dev Experience

**As a** developer,
**I want to** have `sovrium start --watch` recompile CSS and re-render HTML on every config edit, keep the same port across reloads, and inject a live-reload bridge,
**so that** my browser reflects schema changes immediately without a manual restart or a stale stylesheet.

### CLI Usage

```bash
# Start in watch mode; edit the config and the browser auto-refreshes.
sovrium start app.json --watch

# Bypass the CSS cache entirely during a focused styling session.
SOVRIUM_DEV_NO_CACHE=1 sovrium start app.json --watch

# Pin a fixed port so the browser tab survives reloads.
PORT=39517 sovrium start app.json --watch
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                              | Status |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-WATCH-DEV-001                               | A className edit is reflected in `/assets/output.css` after reload                                                                                                                                                                                                     | ✅     |
| CLI-START-WATCH-DEV-002                               | A content edit is reflected in the served HTML after reload                                                                                                                                                                                                            | ✅     |
| CLI-START-WATCH-DEV-003                               | `SOVRIUM_DEV_NO_CACHE=1` bypasses the CSS cache on reload                                                                                                                                                                                                              | ✅     |
| CLI-START-WATCH-DEV-004                               | A `--watch` reload keeps the same fixed port (no port-0 fallback)                                                                                                                                                                                                      | ✅     |
| CLI-START-WATCH-DEV-005                               | Dev reload SSE endpoint `/__sovrium_dev/reload` exists in dev, 404 in production                                                                                                                                                                                       | ✅     |
| CLI-START-WATCH-DEV-006                               | Dev live-reload script `/assets/dev-reload.js` is in dev HTML, absent in production                                                                                                                                                                                    | ✅     |
| CLI-START-WATCH-DEV-007                               | The dev reload SSE preamble sets a `retry:` delay of at most 500 ms                                                                                                                                                                                                    | ✅     |
| CLI-START-WATCH-DEV-008                               | Two writes 400 ms apart reload the server exactly once                                                                                                                                                                                                                 | ✅     |
| CLI-START-WATCH-DEV-009                               | A saved edit is served within the 400 ms reload budget                                                                                                                                                                                                                 | ✅     |
| CLI-START-WATCH-DEV-010                               | A render-only edit swaps in place: the open SSE stream survives and receives a pushed `reload` message, and the reload logs no `[server] stopped`                                                                                                                      | ✅     |
| CLI-START-WATCH-DEV-011                               | Adding a table takes the full-restart path and announces `Config changed (tables) — full restart…`, on the same port                                                                                                                                                   | ✅     |
| CLI-START-WATCH-DEV-012                               | `X-Sovrium-Config` is still emitted after a hot swap, carrying the new hash                                                                                                                                                                                            | ✅     |
| CLI-START-WATCH-DEV-013                               | A reload rebuilds the page-search index, so a newly added page becomes findable                                                                                                                                                                                        | ✅     |
| CLI-START-WATCH-DEV-014                               | A refused save pushes `{"type":"error","findings":[…]}` down the open SSE stream, each finding carrying its `path`, `message` and `accepted`                                                                                                                           | ✅     |
| CLI-START-WATCH-DEV-015                               | An open browser page shows an error overlay naming the path, the message and an accepted value while the last-good page keeps rendering behind it, and the next accepted save clears it                                                                                | ✅     |
| CLI-START-WATCH-DEV-016                               | The pushed findings name the offending key and the expected type but never the rejected VALUE, while the terminal still echoes it                                                                                                                                      | ✅     |
| CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE-REGRESSION-2 | A refusal is pushed without the config value that caused it                                                                                                                                                                                                            | [ ]    |
| CLI-START-WATCH-DEV-017                               | A field added to a table that already holds a formula column applies on reload, without a duplicate-column error, and the formula keeps computing                                                                                                                      | ✅     |
| CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE-REGRESSION-3 | A developer keeps editing a table after giving it a formula                                                                                                                                                                                                            | [ ]    |
| CLI-START-WATCH-DEV-018                               | A form edit reaches the cached page that embeds it by `formRef`: the next read is a render-cache miss carrying the form's new label and message                                                                                                                        | ✅     |
| CLI-START-WATCH-DEV-019                               | A page whose `requires` the config does not meet still answers 404 after a hot reload, exactly as on a cold start                                                                                                                                                      | ✅     |
| CLI-START-WATCH-DEV-020                               | A hot reload is held to the operator's switches as a start is: with API keys off the key endpoints still answer 404, a row rule's exempt roles still read their rows, and a save adding a file question with file questions off is refused and nothing of it is served | ✅     |

#### Unit-level contract (DEC-1426, covered by a unit test, not E2E)

- The settings a running configuration is held to (the operator's switches, the row rules' exempt roles, every check against the environment) are derived once, inside the reload builder that both the library-level `reload` and the `--watch` hot path use, and the boot-environment checks run on both.
- A save a boot gate refuses (a required variable unset, an invalid operator timezone, a refused CORS or framing list, an undersized database plan, or any other check a start runs) keeps the running server, on the in-place swap as on a full restart, and is reported as a refused configuration carrying the gate's own message, the same report a start refusing it prints, never as an unexpected failure (DEC-1438).

### Implementation Notes

#### A form edit reaches the page that embeds it (CLI-START-WATCH-DEV-018)

A page placing a top-level form by `formRef` draws the form's labels, help texts, options and `onError`/`onSuccess` texts into its HTML, so `forms` belongs in the render checksum beside `pages`, `components`, `design`, `languages` and `analytics`. The spec reads the page twice (the second read is a `hit`, the control that the page is cached at all), saves a change to the form's label and error message only, and expects a `miss` carrying the new texts and none of the old.

#### A table with a formula column keeps evolving (CLI-START-WATCH-DEV-017)

A migration of a table that holds a formula column sees that column among the table's existing ones and never adds it again. The spec drives the sequence through `--watch` on a zero-config SQLite data directory: one deal worth 1200; a save adding `value_with_tax = value * 1.2` (the control — it applies and serves 1440); a save adding a `notes` column, which must reload, serve the new column on a created deal and keep the formula computing (600 on a deal worth 500).

#### The pushed findings carry no config value (CLI-START-WATCH-DEV-016)

A finding pushed on `/__sovrium_dev/reload` keeps the path, the complaint and the expected shape, and drops the rejected value. The terminal still echoes it: the operator reading it is the person who wrote the file.

The overlay in `CLI-START-WATCH-DEV-015` names the rejected component **type**, by the same rule read off `accepted`: a component type is checked against a closed set of writable literals the finding publishes in full, which makes it a failed member name rather than data. The full rule and the three positions it decides live with [`CLI-VALIDATE-045..047`](config-validation.md).

#### Hot swap vs full restart

Which path a `--watch` reload takes is decided by comparing the two DECODED `App` values, never by which file changed: a split config puts `tables` in `config/tables.ts` on one project and inline in `app.json` on the next, and a filename-based rule would classify the same edit differently in two repositories.

**HOT** — render-only. The request handler is rebuilt and swapped into the live `Bun.serve` listener; the socket never closes, so the browser's open `/__sovrium_dev/reload` stream survives and is told to reload by a pushed message rather than by a reconnect.

> `pages`, `components`, `languages`, `forms`, `design`, `redirects`, `links`

**RESTART** — the boot path installed something that cannot be re-installed in place: the cron scheduler and the AI `LISTEN`/`NOTIFY` clients are not idempotent, Better Auth decides its route table from the plugin set at construction time, and a table means columns and record routes the running server was built without.

> `tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics`, `buckets`

**Restart wins.** A save touching both is a restart, and the announced reason names the key that FORCED it rather than the harmless one that came along.

**The restart set is the closed one; hot is the default.** Everything outside it swaps in place, including the top-level metadata keys `name`, `version`, `description` and `badge`, and the remaining render-adjacent keys `actions`, `llms`, `palette` and `systemSources`. Metadata cannot install anything a boot would have to re-install, so paying a teardown for a one-word `description` edit would be pure cost. A key added to `AppSchema` therefore defaults to hot, and adding it to the restart set is the deliberate act.

`CLI-START-WATCH-008` is asserted with a `description`-only edit, a hot-path save: exactly ONE `[server] listening on` across the run (the boot's), no `[server] stopped` in the reload window, no banner labels — the app-identity row included — and one summary line.

#### Perceived latency

Three criteria target the perceived latency of one save:

- **DEV-007** — the SSE preamble carries a `retry:` field, so a browser that has to reconnect does not wait for its own default (3 s in Chrome). The field is SSE protocol rather than data, so no `EventSource` API exposes it; the spec asserts on the raw stream body.
- **DEV-008** — an editor save followed by format-on-save must not run two full reloads: a re-entrance guard folds events arriving mid-reload into one catch-up reload.
- **DEV-009** — a budget of **400 ms**, of which the 300 ms debounce (`RELOAD_DEBOUNCE_MS`) is spent inside the window. It is a guard, not the evidence that the swap happens in place: DEV-010, DEV-011 and DEV-012 carry that signal.

The remaining criteria are structural rather than timed:

- **DEV-010** — the listener survives a hot swap, so there is no reconnect to carry the news and it has to be PUSHED. A spec asserting only the served HTML would pass against an implementation that swapped correctly and left every open tab stale.
- **DEV-011** — the counterpart, and the reason a classifier exists at all. It deliberately touches a hot key too, so it pins the mixed case.
- **DEV-012** — asserts that `X-Sovrium-Config` is PRESENT as well as changed: a lone "differs" assertion would pass on `null`.
- **DEV-013** — the search index is rebuilt on a reload, so an added page is findable. Without it the failure would be silent: the search box works and returns nothing.

#### The browser learns a save was refused (DEV-014, DEV-015)

After a refused save the page keeps rendering the last-good config, so a page that still works would be indistinguishable from a page that took the edit. The person in front of the desktop app's window ([ADR-036 D1](../../../architecture/decisions/036-desktop-app-local-development-environment.md)) is not reading a terminal, and neither is the AI that made the edit.

So the dev-reload channel carries two messages: `{"type":"reload"}` for a save that was applied, and, on a refusal, `{"type":"error","findings":[{path,message,accepted?,sourceFile?,severity}]}` over the connection every open page already holds (`src/infrastructure/realtime/dev-reload-channel.ts`), in the finding shape `sovrium validate --json` publishes (`CLI-VALIDATE-039..042`). One walk, one vocabulary, three consumers: the terminal, the file and the tab.

**DEV-014** is the channel and **DEV-015** is the overlay, split because they fail for different reasons. DEV-014 reads the raw SSE wire, where an absent message is provably absent rather than merely unrendered.

Three bounds on the overlay:

- **It is dev-only, by construction.** It rides the channel `setupDevReloadRoute` gates on `isLiveReloadEligible()` and is drawn by the script that endpoint serves, so a production build has no route, no script and no overlay (DEV-005, DEV-006).
- **It never hides the running app.** The last-good page is still there underneath, because it is still what the server is serving. DEV-015 asserts the last-good content is rendered while the overlay is up.
- **It says only what the finding says, and it clears itself.** The path, the message, and the accepted values: the three things that let a non-technical person, or their AI, make the next edit correctly. The next ACCEPTED save reloads the page, which removes the overlay; there is no dismiss button, because a dismissable overlay is state the channel would have to reconcile.

The sentence beside those facts saying the previous version is still running is copy, not a criterion: the criterion is that the last-good page is genuinely still being served.

### Implementation References

- **In-place swap**: `src/infrastructure/server/server-reload.ts`
- **Dev-reload channel**: `src/infrastructure/realtime/dev-reload-channel.ts`, `src/presentation/api/server/dev-reload-routes.ts`

---

## US-CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH: Watch Config Graph

**As a** developer,
**I want to** have `sovrium start --watch` reload the app when ANY file my configuration is split into changes — a TypeScript module imported by `app.ts` (at any depth), a YAML file pulled in through `$ref` (at any depth), or the `.ts` root file itself — and not only the root file the command was given,
**so that** a multi-file configuration gets the same live-reload loop as a single-file one, instead of silently serving stale pages until I restart the server by hand.

### CLI Usage

```bash
# app.ts imports ./config/pages.ts, which itself imports ./config/copy/hero.ts.
# Editing ANY of the three files reloads the server and the served HTML changes.
sovrium start app.ts --watch

# app.yaml carries `pages: { $ref: ./pages.yaml }`, and pages.yaml lists
# `- $ref: ./pages/home.yaml`. Editing home.yaml reloads the server.
sovrium start app.yaml --watch
```

### Configuration Examples

```ts
// app.ts — the root the command is given
import pages from './config/pages'

export default {
  name: 'my-app',
  pages,
}
```

```ts
// config/pages.ts — one level below the root
import { heroText } from './copy/hero'

export default [{ name: 'home', path: '/', components: [{ type: 'text', content: heroText }] }]
```

```ts
// config/copy/hero.ts — two levels below the root
export const heroText = 'Welcome to my app'
```

```yaml
# app.yaml — the root the command is given
name: my-app
pages:
  $ref: ./pages.yaml
```

```txt
# pages.yaml — one level below the root; each element is a $ref to its own file
- $ref: ./pages/home.yaml

# pages/home.yaml — two levels below the root
name: home
path: /
components:
  - type: text
    content: Welcome to my app
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                        | Status |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-WATCH-GRAPH-001                           | Editing a TypeScript module imported by the `.ts` root is reflected in the served HTML                                                                           | ✅     |
| CLI-START-WATCH-GRAPH-002                           | Editing a TypeScript module two import levels below the `.ts` root is reflected in the served HTML                                                               | ✅     |
| CLI-START-WATCH-GRAPH-003                           | Editing a single-file `.ts` root is reflected in the served HTML (no stale ESM module)                                                                           | ✅     |
| CLI-START-WATCH-GRAPH-004                           | Editing a YAML file pulled in by a root-level `$ref` is reflected in the served HTML                                                                             | ✅     |
| CLI-START-WATCH-GRAPH-005                           | Editing a YAML file pulled in by a nested `$ref` (a `$ref` inside a `$ref`-ed file) is reflected in the served HTML                                              | ✅     |
| CLI-START-WATCH-GRAPH-006                           | A config replaced by an atomic temp-file-plus-rename save is reflected in the served HTML                                                                        | ✅     |
| CLI-START-WATCH-GRAPH-007                           | A `$ref` file introduced by a failed save becomes watched                                                                                                        | ✅     |
| CLI-START-WATCH-GRAPH-008                           | A `--watch` boot and each accepted reload write a config snapshot under `<dataDir>/history/`                                                                     | ✅     |
| CLI-START-WATCH-GRAPH-009                           | A REFUSED reload writes no snapshot: the history holds only configs that served                                                                                  | ✅     |
| CLI-START-WATCH-GRAPH-010                           | The history is pruned to the 20 most recent snapshots, oldest discarded first                                                                                    | ✅     |
| CLI-START-WATCH-GRAPH-011                           | Restoring a snapshot over the graph reloads the server back to that config, which closes the undo loop                                                           | ✅     |
| CLI-START-WATCH-GRAPH-012                           | A TypeScript project opened through a symbolic link records its boot and each accepted reload in the history, with no history warning                            | ✅     |
| CLI-START-WATCH-GRAPH-013                           | After a save refused because a `$ref` names a file that does not exist yet, creating that file reloads the server and its page is served                         | ✅     |
| CLI-START-WATCH-GRAPH-014                           | Creating the missing leaf of a nested `$ref`, named two levels below the root by a refused save, reloads the server and its page is served                       | ✅     |
| CLI-START-WATCH-GRAPH-015                           | While the named file is still missing, every save is refused again, the refusal says the file reloads once it exists, and the last accepted config keeps serving | ✅     |
| CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH-REGRESSION   | Complete split-config watch workflow (TypeScript import graph and YAML `$ref` graph) reloads on every linked file                                                | ✅     |
| CLI-STARTING-SERVER-WATCH-CONFIG-GRAPH-REGRESSION-2 | Accepted configs are snapshotted, capped, and restorable                                                                                                         | [ ]    |

### Snapshot history — undo that does not require git

A user who asks an AI to change their app and gets a worse app needs to go back, and the
Sovrium desktop app serves people who have no git, no GitHub account and no idea what a
commit is ([ADR-036 D7](../../../architecture/decisions/036-desktop-app-local-development-environment.md)).
"Your change is recoverable" cannot be conditional on knowing that vocabulary, so the
engine keeps the history itself.

**Under `--watch`, every config that is ACCEPTED AND SERVED is snapshotted** into
`<dataDir>/history/<ISO-timestamp>-<configHash>/`. A snapshot holds the whole graph — the
root file and every `$ref` it pulled in — at the relative paths they occupy in the
project, so restoring one is a plain directory copy rather than a merge.

Five clauses fix what that sentence means:

- **The boot counts.** The config that booted is an accepted config, and it is the one an
  undo after the very first edit has to return to. Without a boot snapshot the history
  after one edit holds exactly one entry — the state the user is trying to leave — and
  undo has nowhere to go. This is the difference between the feature working and the
  feature existing.
- **A refused reload writes nothing.** The history is a list of configs that served, not
  a list of configs that were attempted. An entry that never booted would be an undo
  target that breaks the app, which is the one thing an undo may not be.
- **`--watch` only.** A one-shot `sovrium start` has no reloads, and a server deployment
  gains nothing from a directory of copies of a file that has not changed.
- **Twenty entries, oldest discarded.** Twenty is a working day of edits at the pace this
  loop produces them, and a bound is required because the alternative grows without limit
  in a directory the user never looks at. It is a constant in the engine, not a setting:
  a knob nobody asked for is a support surface.
- **It is not a version ledger, and must not become one.** It holds no candidate
  configuration — every entry already booted — and it is reachable from the shell and
  from going back in the desktop app, never from `/_admin`. ADR-022 D1 refuses a runtime ledger and this
  does not become one.

Restoring is the shell copying a snapshot back over the project files. Nothing new
happens on the engine side: the watcher sees the writes and the ordinary reload path
applies them, which is why the loop closes with no restore API at all.

### Implementation Notes

#### A project opened through a symbolic link keeps its history (CLI-START-WATCH-GRAPH-012)

A TypeScript config's import graph is resolved to real paths, while the project folder keeps the spelling it was opened under (on macOS, `/var` is a link to `/private/var`). Both sides are compared as real paths. The spec makes the link explicit, so it holds on Linux too.

#### The watched set

- It is DERIVED from the loaded config, never declared: no AppSchema property, and no recursive watch on the config directory, because the SQLite data dir `.sovrium/` sits beside the config and would retrigger a reload on every write. It is re-derived after every reload, since a reload can add or drop `$ref` files.
- A `.ts` root is re-evaluated as a WHOLE graph on every reload: a plain re-`import()` would hand back nested modules from the module cache.
- Markdown content directories (`contentDir`) need no watcher: they are revalidated per request outside production through a stat signature (`src/infrastructure/markdown/content-dir-enumerator.ts`).
- CLI-START-WATCH-003 (JSON root) and CLI-START-WATCH-004 (YAML root) cover single-file reloads; this story covers the LINKED files.

#### Saves the watched set must survive (`-006`, `-007`, `-013`..`-015`)

`CLI-START-WATCH-GRAPH-006` — an ATOMIC save, a temporary file then a `rename`, which is what editors with atomic save do and what every AI coding tool does. A `rename` leaves a per-file watch on an inode nothing writes to again on Linux, while macOS keeps following the path, so a `rename` is treated as a change and the path is watched again, through a parent-directory watch filtered to the watched names. The criterion drives three saves (atomic, atomic, plain) through one boot: the third distinguishes a watcher that was RE-ESTABLISHED from one that happened to follow a single `rename`. A pass on macOS alone is not evidence for Linux.

`CLI-START-WATCH-GRAPH-007` — a `$ref` file a FAILING save brought into the graph is the one the operator is about to edit, because it is the one that was wrong. The watched set is the union of the last-good and attempted file sets on failure as well as on success.

`CLI-START-WATCH-GRAPH-013..015` — a `$ref` to a file that does NOT exist yet, which is what an editor or an AI tool produces when it writes the parent first. The refusal carries the followed files and the missing path, and the missing path is watched through its nearest existing parent directory (the leaf's own directory may not exist yet either). GRAPH-013 waits six seconds before creating the file so the watcher's post-sync re-check window (5 s) cannot be what finds it.

### Implementation References

#### For `CLI-START-WATCH-GRAPH-008..011` (snapshot history)

- Writer: `src/cli/commands/config-snapshot-history.ts`, called from
  `src/cli/commands/start.ts` at the two points a config is known to be serving —
  after the initial boot under `--watch`, and from `commitReload`, which runs only
  when a save was accepted. Never on the failure branch.
- Cap: twenty entries, oldest pruned. The directory name is an ISO timestamp plus the
  config hash, so lexical order is chronological and "the oldest" needs no `stat`.
- Location: `<dataDir>/history/`, resolved through `parseDataDir()`
  (`src/domain/models/process-env/data-dir.ts`), so the shell's per-project
  `SOVRIUM_DATA_DIR` already keeps two projects' histories apart with no new variable.
- Input: the `files` list `loadSchemaGraphForReload` already returns — the snapshot is a
  copy of exactly the set the watcher follows, which is what makes it complete by
  construction rather than by a second traversal that could disagree.

---

## US-CLI-STARTING-SERVER-STATUS-FILE: Status File

**As a** program supervising a Sovrium instance — the desktop shell, a CI step, or the AI that just edited the config,
**I want to** read the instance's current state, port, config hash and the outcome of its last reload from a small JSON file beside the lock file,
**so that** I can tell whether my edit was accepted without scraping a terminal I am not attached to, and without mistaking "the page still renders" for "the change went in".

### CLI Usage

```bash
# Every run publishes it, watched or not.
sovrium start app.yaml

# Under --watch it additionally records the outcome of each save,
# and `sovrium reload` records the outcome of each reload on any start.
sovrium start app.yaml --watch

# It sits beside the lock file, so SOVRIUM_LOCK_DIR / SOVRIUM_DATA_DIR move both.
cat ./.sovrium/status.json
SOVRIUM_LOCK_DIR=/tmp/run sovrium start app.yaml   # → /tmp/run/status.json
```

### The File

`<lockDir>/status.json`, written **atomically** (temp file in the same
directory, then `rename`) so a reader never observes a half-written document.
`<lockDir>` is exactly the directory `getLockFilePath()` resolves
(`src/infrastructure/server/lock-file.ts`): `SOVRIUM_LOCK_DIR` when set,
otherwise `<SOVRIUM_DATA_DIR>`, default `./.sovrium/`. It is a sidecar of the
lock in the same sense `reload-message` already is.

```jsonc
{
  "seq": 3,
  "state": "serving",
  "pid": 48211,
  "port": 3000,
  "configHash": "9f2c1ab77e04",
  "configPath": "/abs/app.yaml",
  "updatedAt": "2026-09-22T09:41:07.412Z",
  "lastReload": {
    "at": "2026-09-22T09:41:07.401Z",
    "kind": "hot",
    "durationMs": 42,
    "outcome": "success",
    "findings": [],
  },
}
```

| Field        | Meaning                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `seq`        | Monotonic counter, incremented on every write. A poller that has seen `seq` knows whether anything happened since.      |
| `state`      | `serving` \| `rejected` \| `down`. Exactly three: `rolled-back` is a `lastReload.outcome`, never a `state`.             |
| `pid`        | The instance's process id — the same value the lock file carries, so a reader can prove the file is not stale.          |
| `port`       | The bound port. This is how the shell finds the app after a restart-class reload rebinds.                               |
| `configHash` | The hash the instance publishes as `X-Sovrium-Config`. Identical value, identical derivation (`resolveConfigAnchor`).   |
| `configPath` | Absolute path of the config root; `""` for an inline (`APP_SCHEMA=…`) config, which has no file.                        |
| `updatedAt`  | ISO 8601 instant of this write.                                                                                         |
| `lastReload` | Absent until the first save. `kind` is `hot` \| `restart`; `outcome` is `success` \| `kept` \| `rolled-back` \| `down`. |

`state` and `lastReload.outcome` are two different questions and both are
needed. `outcome` says what the last SAVE did; `state` says what the instance is
doing NOW. After a refused save they read `rejected` and `kept`: the save
failed, the server is fine. The three failure outcomes are exactly
`ReloadFailure.serverState` (`src/cli/commands/reload-server.ts`), and `phase` is
exactly `ReloadFailurePhase` — `load` \| `preflight` \| `boot`. That is deliberate: the printed sentence is a function of what actually happened to the listener, and this file publishes the same value rather than deriving a second opinion from it. `findings` carries the same shape
`sovrium validate --json` emits (`CLI-VALIDATE-039..042`), so a caller parses
one vocabulary whether it asked the question or was told the answer.

After a successful reload, `lastReload.summary` says what changed in the app's
own words, at most 500 bytes ("Added the leads"): the line an assistant relays
to a person who does not read configuration, without diffing the file itself.
It names what changed by its label, never a configuration key or a path.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                             | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-STATUS-001                         | A plain `sovrium start` (no `--watch`) publishes `<lockDir>/status.json` with `state: "serving"`, the live `pid`, the bound `port`, and the `configHash` the server emits as `X-Sovrium-Config`                                       | ✅     |
| CLI-START-STATUS-002                         | A hot `--watch` save updates it: `state` is `serving` again, `seq` has increased, `configHash` follows the new bytes, and `lastReload` reads `kind: "hot"`, `outcome: "success"`                                                      | ✅     |
| CLI-START-STATUS-003                         | A restart-class `--watch` save records `lastReload.kind: "restart"` with `outcome: "success"`, and `port` still names a port that answers                                                                                             | ✅     |
| CLI-START-STATUS-004                         | A refused save records `state: "rejected"` with `lastReload.outcome: "kept"`, a `phase`, and findings naming the offending path, while the last-good server keeps serving                                                             | ✅     |
| CLI-START-STATUS-005                         | A clean shutdown removes `status.json`, so it and the lock file never disagree about whether an instance exists                                                                                                                       | ✅     |
| CLI-START-STATUS-006                         | A refused save's published findings name the offending key and the expected type but never the rejected VALUE, while the terminal still echoes it                                                                                     | ✅     |
| CLI-STARTING-SERVER-STATUS-FILE-REGRESSION   | The whole published lifecycle in one run: boot, a hot save, a restart-class save, a refused save, and shutdown                                                                                                                        | ✅     |
| CLI-STARTING-SERVER-STATUS-FILE-REGRESSION-2 | A refused save is published without the config value that caused it                                                                                                                                                                   | [ ]    |
| CLI-START-STATUS-007                         | `sovrium reload` of a restart-class edit on a plain start returns only once `status.json` carries a higher `seq`, `lastReload.kind: "restart"`, `outcome: "success"`, and the `configHash` the server now sends as `X-Sovrium-Config` | ✅     |
| CLI-START-STATUS-008                         | `sovrium reload` of a page-text edit on a plain start returns only once `status.json` records `lastReload.kind: "hot"` with `outcome: "success"` and the new `configHash`                                                             | ✅     |
| CLI-START-STATUS-009                         | A `sovrium reload` the server refuses exits 1, and `status.json` records `state: "rejected"`, `outcome: "kept"` and the offending path, while the previous configuration keeps serving                                                | ✅     |
| CLI-STARTING-SERVER-STATUS-FILE-REGRESSION-3 | A reload command on a plain start is published, applied or refused, before it returns                                                                                                                                                 | ✅     |
| CLI-START-STATUS-010                         | A successful reload that adds the leads publishes `lastReload.summary`, at most 500 bytes, naming the leads and never a configuration key or path                                                                                     | ✅     |
| CLI-START-STATUS-011                         | Every reload, applied or refused, publishes `lastReload.graphHash`, which changes only when the content of the configuration files changes; every field published before it keeps its name, its place and its type                    | ✅     |

### Implementation Notes

**Why a file at all, rather than an endpoint.** The three readers this exists
for cannot all make an HTTP request. The shell needs the port BEFORE it knows
the port. The AI that edited the config may be talking to a `sovrium mcp`
process that starts no server ([ADR-036 D6](../../../architecture/decisions/036-desktop-app-local-development-environment.md)).
And the state that matters most — `down` — is precisely the state in which
nothing answers on a socket. A status channel that is unreachable when the news
is bad is not a status channel.

**Why beside the lock file.** The lock already answers "is there an instance,
and what is its pid and port" and is already relocated as a unit by
`SOVRIUM_LOCK_DIR` for test isolation and by `SOVRIUM_DATA_DIR` per project.
Two files in one directory with one lifetime is one thing to reason about;
a second location would be a second thing to keep in step.

**Why it is REMOVED on shutdown rather than left reading `stopped`
(CLI-START-STATUS-005).** The lock file is unlinked on exit
(`cleanupLockFileSync`). If the status file outlived it, there would be a state
in which the lock says "no instance" and the status says `serving` — and the
reader this whole feature exists for is the one polling the status file, so it
would be told the opposite of the truth by the newer of the two channels. An
absent file is unambiguous and cannot go stale. The case a `"stopped"` record
would buy — telling a clean stop from a crash — is already answered by `pid`
plus a liveness check, which a supervisor performs anyway before trusting a
`port`, and `isProcessRunning` is already exported for exactly that.

**It must not become a second log.** No history, no message list, no rotation.
One document describing the present, plus the outcome of the single most recent
save. Anything more is the version ledger [ADR-022](../../../architecture/decisions/022-admin-dashboard-operational-data-console.md)
D1 refuses, arriving through a side door; the config SNAPSHOT history
[ADR-036 D7](../../../architecture/decisions/036-desktop-app-local-development-environment.md)
describes is a different artifact, in the data dir, and is not this file's job.

**`findings` carries the shape, never the config's own values.** The decode
reports rejected input, so a refusal message ordinarily reads
`Expected array | undefined, got {…}`. The file stays on disk for the lifetime of the instance, so a published finding keeps the path, the complaint and the expected
shape and drops the value; the terminal echoes it. The full rule, the one
position where a value IS still named, and why, live with
[`CLI-VALIDATE-045..047`](config-validation.md) — one rule, because a caller that
ASKED and a caller that was TOLD read the same vocabulary, and a strip applied to
one channel and not the other would end that.

**The write must never be able to take the server down.** A failure to write
the status file is logged and swallowed. A read-only lock directory, a full
disk, or a sandbox that forbids the `rename` must cost the operator a warning
and nothing else — an instance that refused to serve because it could not
describe itself would be a strictly worse product than one with no status file
at all.

### Implementation References

- Lock-file conventions and `getLockFilePath()` / `getReloadMessageFilePath()`: `src/infrastructure/server/lock-file.ts`
- The outcome values this file publishes: `ReloadServerState`, `ReloadFailurePhase`, `ReloadOutcome` in `src/cli/commands/reload-server.ts`
- Where a reload outcome is turned into a printed sentence: `describeReloadFailure` / `reportFailedReload`
- The anchor `configHash` / `configPath` come from: `resolveConfigAnchor` in `src/cli/commands/reload-server.ts`
- Shutdown ordering (the lock is unlinked here too): `installShutdownHandlers` in `src/infrastructure/server/lifecycle.ts`
- Finding shape shared with `validate --json`: `src/domain/models/app/app-excess-property-report.ts`
- E2E spec: `specs/cli/starting-server/status-file.spec.ts`

---

## US-CLI-STARTING-SERVER-STRICT-PORT: Strict Port

**As a** operator running Sovrium under a supervisor — a systemd unit, a container, a fleet agent,
**I want to** see a busy port stop the boot instead of being swapped for a random one,
**so that** the proxy in front of the instance never points at a port nothing listens on while the process reports itself healthy.

### Why a busy port is not always a fallback

On a developer machine, moving to a free port when the default one is busy is a convenience: the banner prints the URL it ended up on. Under a supervisor it would be a silent outage: the unit is `active`, the proxy still targets the port the operator configured, and every request lands on whatever else holds it, or on nothing.

### The rule

| Situation                                                          | A busy port…                      |
| ------------------------------------------------------------------ | --------------------------------- |
| `PORT` set to a non-empty value                                    | refuses the boot                  |
| `PORT` unset or empty, `SOVRIUM_STRICT_PORT=1`                     | refuses the boot                  |
| `PORT` unset or empty, `INVOCATION_ID` non-empty (systemd sets it) | refuses the boot                  |
| `PORT` unset or empty, neither variable                            | falls back to an OS-assigned port |

A refusal exits `1` with one failure naming the port, says that Sovrium changed
nothing, and leaves no lock file and no `status.json` behind: the boot stops
before the instance announces itself. When the operating system can name the
process holding the port, the message names its pid too — best effort, never a
criterion, because a container without `lsof` or `ss` cannot answer.

`PORT=0` is explicit and can never be busy, so it means "any free port". `SOVRIUM_STRICT_PORT` accepts `1` or `true`; anything else is the same as
unset. `INVOCATION_ID` is the variable systemd exports to every unit it starts,
which is what makes a unit file strict without the operator remembering a
Sovrium-specific variable.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                            | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-PORT-001                           | An explicit PORT that another process holds refuses the boot with exit 1, names the port, changes nothing and writes no lock file                    | ✅     |
| CLI-START-PORT-002                           | With PORT unset and SOVRIUM_STRICT_PORT=1, a busy default port refuses the boot the same way                                                         | ✅     |
| CLI-START-PORT-003                           | With PORT unset and a systemd INVOCATION_ID present, a busy default port refuses the boot the same way                                               | ✅     |
| CLI-START-PORT-004                           | With PORT unset and no strict signal, a busy default port still falls back to an OS-assigned port and serves                                         | ✅     |
| CLI-START-PORT-005                           | A port another process holds on 127.0.0.1 refuses a boot that binds `localhost` the same way, even on a machine where `localhost` also reaches `::1` | ✅     |
| CLI-STARTING-SERVER-STRICT-PORT-REGRESSION   | A supervised boot refuses a busy port and a development boot keeps falling back                                                                      | ✅     |
| CLI-STARTING-SERVER-STRICT-PORT-REGRESSION-2 | A strict boot on `localhost` sees a port held on another loopback address                                                                            | ⏳     |

`-004` is a control. It is what keeps `-002` and `-003` from
being satisfied by deleting the fallback outright: a developer running two apps
side by side keeps the convenience.

The three refusals hold the port on `127.0.0.1` with a plain TCP listener in the
spec process and bind the server to the same interface, so the conflict is real
and the same on every runner. `-002`, `-003` and `-004` hold the default port
`3000`; the file runs serially for that reason.

#### A busy port is busy on every address the host name reaches (-005)

DEC-417. On macOS `localhost` reaches both `127.0.0.1` and `::1`, and a socket on one does not collide with a probe on the other, nor with a probe on a specific address when the port is held on the wildcard. So the probe before a strict boot covers every address the host name resolves to, plus the IPv4 and IPv6 wildcards — and, for a wildcard host, the two loopbacks — on both families. `-001`…`-004` bind the holder's own interface on purpose; `-005` binds `localhost`, the default. The unit tests in `src/infrastructure/server/port-availability.test.ts` hold the port with `Bun.listen` on `127.0.0.1`, `::1`, `0.0.0.0` and `::` (the IPv6 cases skip on a host with no IPv6).

### Implementation References

- The fallback and the strict refusal: `startBunServer` in `src/infrastructure/server/bun-listener.ts`
- Where `PORT` is read: `parseStartOptions` in `src/cli/commands/start.ts` and `src/infrastructure/server/server.ts` — the listener learns whether the port was explicit, not only its value
- Env model: `src/domain/models/process-env/server-lifecycle.ts` (`SOVRIUM_STRICT_PORT`, `INVOCATION_ID`)
- Lock-file ordering: the lock is written after the bind in `src/infrastructure/server/server.ts`, which is what `-001`'s "no lock file" rests on
- E2E spec: `specs/cli/starting-server/strict-port.spec.ts`

---

## US-CLI-STARTING-SERVER-BIND-HOST: Bind Host

**As a** operator,
**I want to** set the interface Sovrium binds through a variable that only Sovrium reads,
**so that** a login shell or a container that exports its own machine name as `HOSTNAME` cannot move my server onto an address I never chose.

### Why not `HOSTNAME`

That name is not Sovrium's: bash sets it for every interactive shell, and every Docker container exports it as the container id. The bind host comes from `SOVRIUM_BIND_HOST` alone.

### The rule

| Source, highest first | Effect                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_BIND_HOST`   | binds its value                                                                                                                 |
| nothing               | binds `localhost`                                                                                                               |
| `HOSTNAME`            | is not read. When it holds a value `SOVRIUM_BIND_HOST` accepts, other than `localhost`, one line names `SOVRIUM_BIND_HOST=<it>` |

`SOVRIUM_BIND_HOST` accepts `localhost` or an IP literal — `127.0.0.1`,
`0.0.0.0`, `::1`, `::`. Anything else refuses the boot with exit `1`, naming the
variable and the accepted shapes. A machine name is refused on purpose: the
whole trap is a name standing in for an interface, and an address is what a
bind actually takes.

`HOSTNAME` is not read at all: a machine name
some Linux profiles export, a container id Docker exports, or an address left
from an old unit file never moves the server. The one line it can earn says that `HOSTNAME` is not read and names the `SOVRIUM_BIND_HOST` value to set instead; it prints only for a value the boot would accept, so it
never recommends a value the boot then refuses, and it prints once per boot,
never on a `--watch` reload.

**The desktop app's engine listens on loopback only.** Under the desktop app's
marker (`SOVRIUM_INSTALL_METHOD=desktop`) the engine binds `localhost` when
`SOVRIUM_BIND_HOST` is unset, accepts only a loopback value (`localhost`,
`127.0.0.0/8`, `::1`), and refuses any other value with exit `1`, naming the
variable and saying the desktop app listens on loopback only. It prints no
`HOSTNAME` line at all, since every value that line could name outside loopback
is one this engine refuses.

The bind host also decides the transport posture (secure cookies, CSRF) and the
reachable-bind banner warning, so those read the same resolved value.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                               | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-BIND-001                       | SOVRIUM_BIND_HOST sets the interface the server binds and wins over a HOSTNAME the shell exported                                                                       | ✅     |
| CLI-START-BIND-002                       | HOSTNAME is not read: the server binds localhost and prints one line naming the SOVRIUM_BIND_HOST value to set instead                                                  | ✅     |
| CLI-START-BIND-003                       | SOVRIUM_BIND_HOST=0.0.0.0 binds every interface and prints the reachable-bind warning                                                                                   | ✅     |
| CLI-START-BIND-004                       | An invalid SOVRIUM_BIND_HOST refuses the boot with exit 1, naming the variable                                                                                          | ✅     |
| CLI-START-BIND-005                       | With neither SOVRIUM_BIND_HOST nor HOSTNAME set, the server binds localhost and prints no line naming either                                                            | ✅     |
| CLI-STARTING-SERVER-BIND-HOST-REGRESSION | The bind host comes from SOVRIUM_BIND_HOST, HOSTNAME is not read, the desktop engine stays on loopback, and a bad value stops the boot                                  | ✅     |
| CLI-START-BIND-006                       | The default loopback bind answers 404 to a request addressed to a name that is not the machine, while a SOVRIUM_BIND_HOST=0.0.0.0 bind serves the name it is reached by | ✅     |
| CLI-START-BIND-007                       | A machine name inherited as HOSTNAME never moves the server off localhost and earns no line recommending it as a bind value                                             | ✅     |
| CLI-START-BIND-008                       | Under the desktop app's marker the engine listens on loopback whatever HOSTNAME holds, and prints no line recommending a bind value                                     | ✅     |
| CLI-START-BIND-009                       | Under the desktop app's marker a SOVRIUM_BIND_HOST outside loopback refuses the boot with exit 1, naming the variable and loopback, while a loopback value starts       | ✅     |

`-005` is a control. It passes `HOSTNAME` as an empty string,
because a CI container exports one and the control would otherwise be
measuring the runner rather than the default. There is no `--hostname` flag:
the bind host is environment-only, as `PORT` is.

### Implementation References

- One resolver: `resolveBindHost` in `src/domain/models/process-env/server-lifecycle.ts` returns `SOVRIUM_BIND_HOST`, else `localhost`, and under the desktop marker always a loopback value. Every reader of the bind address goes through it: the listener (`resolveServerHostname` in `src/infrastructure/server/server.ts`), `src/cli/commands/start.ts`, the `--watch` reload (`src/cli/commands/reload-restart.ts`), the degraded listener (`src/infrastructure/server/degraded-listener.ts`), the transport posture (`resolveBindHostname` in `src/infrastructure/process/security-posture.ts`) and the local host-name check (`src/infrastructure/server/middleware/local-host-names.ts`)
- The `HOSTNAME` line: `retiredHostnameNotice` in the same module, printed once per boot by `resolveServerHostname` in `src/infrastructure/server/server.ts` when `HOSTNAME` holds an IP literal the boot would accept, other than `localhost`, while `SOVRIUM_BIND_HOST` is unset; never under the desktop marker, never on a `--watch` reload
- Boot gate: `parseSovriumBindHost` (an IP literal or `localhost`; loopback only under the desktop marker), applied by `src/application/use-cases/server/validate-boot-environment.ts` before the port binds, so a refused value exits `1` with nothing listening
- Env model: `SOVRIUM_BIND_HOST` in `ServerLifecycleEnvSchema` (`src/domain/models/process-env/server-lifecycle.ts`); help text and the manual (`src/cli/commands/env-vars-hosting.docs.md`, `src/docs/guides/upgrade-rollback.md`) name `SOVRIUM_BIND_HOST` only
- Spec harness: the spawned and in-process servers pin `SOVRIUM_BIND_HOST=127.0.0.1` unless a spec sets its own bind host (`specs/fixtures/cli.ts`, `specs/fixtures/server.ts`, `specs/fixtures/server-inprocess.ts`, `specs/fixtures/passkeys.ts`)
- Desktop marker: `isDesktopEnv` in `src/domain/models/process-env/browser.ts`; the desktop shell (`desktop/src-tauri/src/sidecar.rs`, `engine_env`) starts the engine under that marker and pins `SOVRIUM_BIND_HOST=127.0.0.1` rather than inheriting a value; the engine's own resolver and boot gate keep it on loopback whatever it is handed
- E2E spec: `specs/cli/starting-server/bind-host.spec.ts`

---

## US-CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT: Unix Socket And Idle Exit

**As a** operator hosting many small apps on one machine,
**I want to** run an instance on a Unix socket that exits by itself once nobody has used it for a while,
**so that** a socket-activation proxy can start it on the first request and give its memory back when it falls quiet, without a port per app and without killing work in progress.

### How it is meant to be run

Sovrium does not adopt a listening socket from systemd: `Bun.serve` cannot take
one. The host keeps the public socket instead — a `.socket` unit hands it to
`systemd-socket-proxyd`, which starts the app's unit on the first connection and
forwards to the app's own Unix socket. When the app has been idle long enough it
exits `0`; the proxy exits with it and the next connection starts both again.

```bash
SOVRIUM_LISTEN_UNIX=/run/sovrium/acme.sock \
SOVRIUM_IDLE_EXIT_SECONDS=900 \
sovrium start app.yaml
```

### `SOVRIUM_LISTEN_UNIX`

| Rule          | Behaviour                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Listener      | HTTP over the Unix socket at that path, and no TCP listener at all                                                          |
| Permissions   | The socket file is `0660`: the app's user and group, nobody else                                                            |
| With `PORT`   | A non-empty `PORT` alongside it refuses the boot, naming both variables — there is one listener, and silence would pick one |
| Lock file     | Records `socketPath` instead of `port`; `sovrium stop` and `sovrium restart` keep working from it                           |
| `status.json` | Publishes `socketPath` instead of `port`                                                                                    |
| Shutdown      | A clean stop removes the socket file, so the next boot can bind the same path                                               |

### `SOVRIUM_IDLE_EXIT_SECONDS`

An integer of at least `30`; unset means never. The server exits through the
ordinary graceful stop — the same drain, the same lock-file removal, exit code
`0` — once all of these hold for that many seconds:

- no HTTP request is in flight, and none has finished within the window;
- no automation run is in progress;
- no cron trigger an automation in the config declares is due within the next window.

The engine's own housekeeping schedules — account purge, stuck-run sweep,
approval expiry, the weekly digest — do not count: several run every few
minutes, and counting them would mean no instance ever idles. A housekeeping job
that must not be skipped by a sleeping instance runs at the next boot instead.

The cron clause is what keeps a scheduled job from being skipped: an instance
that exits a minute before its nightly run never runs it, because nothing
connects to wake it. An app with a cron every few minutes therefore never idles
out, which is the honest answer — it is not idle.

A value below `30`, or one that is not an integer, refuses the boot naming the
variable. The floor stops a typo (`9` for `900`) from turning a hosted app into
one that restarts on every other request.

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                                                          | Status |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-START-UNIX-001                                       | With SOVRIUM_LISTEN_UNIX set, the server answers HTTP over that socket, created with mode 0660                     | ✅     |
| CLI-START-UNIX-002                                       | The lock file and status.json record socketPath instead of port while the instance serves over the socket          | ✅     |
| CLI-START-UNIX-003                                       | sovrium stop stops a socket-bound instance and the socket file is removed                                          | ✅     |
| CLI-START-UNIX-004                                       | SOVRIUM_LISTEN_UNIX together with an explicit PORT refuses the boot with exit 1, naming both variables             | ✅     |
| CLI-START-IDLE-001                                       | With SOVRIUM_IDLE_EXIT_SECONDS=30 and no traffic, the server exits 0 by itself and removes its lock file           | ✅     |
| CLI-START-IDLE-002                                       | Requests arriving inside the idle window keep the server running past it                                           | ✅     |
| CLI-START-IDLE-003                                       | A cron trigger due within the idle window keeps an untouched server running past it                                | ✅     |
| CLI-START-IDLE-004                                       | A SOVRIUM_IDLE_EXIT_SECONDS below 30 refuses the boot with exit 1, naming the variable                             | ✅     |
| CLI-STARTING-SERVER-UNIX-SOCKET-AND-IDLE-EXIT-REGRESSION | A socket-bound instance serves, keeps running while used, exits by itself when idle, and its stop path still works | ✅     |

The idle criteria wait real time — about forty-five seconds each — because the
floor is thirty seconds and a clock seam for this one timer would test the seam
rather than the exit. The socket criteria skip on Windows, which has no Unix
domain socket this path can use.

An in-flight request that outlasts the window is not pinned by an E2E criterion:
holding one open deterministically needs a slow endpoint the platform does not
have. The counter that answers it is unit-tested where it is incremented.

### Implementation References

- Listener: `buildBunServeOptions` / `startBunServer` in `src/infrastructure/server/bun-listener.ts` (`Bun.serve` takes `unix` in place of `port`/`hostname`; the path is set to `0660` after the bind)
- Graceful exit: `createShutdownController` in `src/infrastructure/server/lifecycle.ts` — the idle timer is one more stop trigger behind the same `signalled` flag as a signal or an EOF, never a second shutdown implementation
- In-flight counter: a middleware in `src/presentation/api/compose-api-routes.ts`
- Running automations and the next cron fire: `src/infrastructure/scheduling/register-cron-automations.ts` (config-declared triggers only) and the automation run tracker; the `register-*` housekeeping schedules beside it are excluded, with a boot catch-up where skipping them matters
- Lock and status files: `LockFileData` in `src/infrastructure/server/lock-file.ts` (`port` is optional beside `socketPath`); the `status.json` writer
- Env model: `src/domain/models/process-env/server-lifecycle.ts` (`SOVRIUM_LISTEN_UNIX`, `SOVRIUM_IDLE_EXIT_SECONDS`)
- E2E spec: `specs/cli/starting-server/unix-socket-and-idle-exit.spec.ts`

## US-CLI-STARTING-SERVER-DEGRADED-DATABASE: Degraded Boot Without The Database

**As a** operator,
**I want to** have a `sovrium start` whose database is unreachable bind its port and answer `503` until the database comes back,
**so that** a supervisor restart during a database outage keeps the instance visibly alive instead of turning a degraded service into a dead one.

### Why the port is held

A long-running process keeps its listener through a database outage; a fresh one must too. If a start exited while PostgreSQL is stopped, restarting or in crash recovery, the supervisor would loop it, no process would bind the port, the proxy would answer `502` for everything, the health routes included, and no probe could tell "database down" from "process gone".

### The rule

| Database at boot                                                                                                                                        | What `sovrium start` does                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| answers `SELECT 1`                                                                                                                                      | boots                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| refuses or drops the connection (stopped, restarting, in recovery, not yet accepting connections)                                                       | binds the listener and answers `503` on every route while it retries — after 1 s, then doubling to a 30 s ceiling. `/api/health` and `/api/health?probe=db` report `{ status: 'degraded', checks: { db: 'error' } }`; `/api/*` the `SERVICE_UNAVAILABLE` envelope; pages a short unavailable page — all with `Retry-After`. Nothing is migrated, seeded or scheduled. When the database answers, the boot completes in this process, on the same port, and the instance turns healthy without a restart |
| refused for any other reason — an unsupported `DATABASE_URL` scheme, a PostgreSQL older than 15, a migration that fails, a config the validator rejects | exits `1`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

The retry is the migrator's own gate: `migrate` opens with one `SELECT 1` and fails as a
connection error before any DDL, so a database that is only half back — PostgreSQL in
recovery accepts the TCP connection and refuses the query — is retried, never migrated
against. The `listening on` line prints when the held listener binds, suffixed
`(degraded: database unreachable)`; the startup banner prints once, when the real boot
completes. A supervisor's readiness probe must therefore accept `503` as "started": the
unit file of a supervised deployment has to say so.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                             | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-START-DEGRADED-001                           | With PostgreSQL refusing connections at boot, sovrium start stays up, prints its URL, and GET /api/health and /api/health?probe=db answer 503 degraded with checks.db error           | ✅     |
| CLI-START-DEGRADED-002                           | While degraded, an API route answers 503 SERVICE_UNAVAILABLE and a page answers a 503 HTML page, both with Retry-After                                                                | ✅     |
| CLI-START-DEGRADED-003                           | When the database becomes reachable, the same process completes its boot on the same port: /api/health answers 200 and ?probe=db reports db ok, with no restart                       | ✅     |
| CLI-START-DEGRADED-004                           | An unsupported DATABASE_URL still exits 1 naming the scheme: only an unreachable database degrades                                                                                    | ✅     |
| CLI-START-DEGRADED-005                           | On a PostgreSQL server older than 15, sovrium start exits 1 before it writes anything there, in one sentence naming the version found and the version needed                          | ✅     |
| CLI-START-DEGRADED-006                           | On a PostgreSQL server older than 15, sovrium migrate --check exits 1 naming the version found and the version needed, and exits 0 on the same database served by a supported version | ✅     |
| CLI-STARTING-SERVER-DEGRADED-DATABASE-REGRESSION | A boot without its database holds the port at 503 and completes in place when the database returns                                                                                    | ✅     |

The failing-database criteria run on PostgreSQL through a TCP relay the spec controls,
as the readiness probe's do: a relay that is not listening is a database that refuses
connections; listening again is the database coming back.

PostgreSQL 15 is the oldest version the app runs on (DEC-2040). For -005 the relay
stands before a real server and replaces the version it tells: `SHOW server_version_num`
answers `140012`, and everything else is the server's own. No server of that age is needed, and
the same database then takes the app once its own version is told. SQLite has no such check.

### Implementation References

- Use case: `migrateOrHoldListener` in `src/application/use-cases/server/start-server.ts`
- Port: `ServerFactory.hold` in `src/application/ports/services/server-factory.ts`
- Listener: `src/infrastructure/server/degraded-listener.ts`
- E2E spec: `specs/cli/starting-server/degraded-boot-without-the-database.spec.ts`
