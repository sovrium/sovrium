# `sovrium start` — Launch Development Server

> **Feature Area**: CLI - Server Launch
> **Command**: `sovrium start [config] [--watch|-w] [--port N] [--hostname H] [--publicDir DIR]`
> **Source**: `src/cli/commands/start.ts`
> **E2E Specs**: `specs/cli/starting-server/`, `specs/cli/server-management.spec.ts`, `specs/cli/server-logging.spec.ts`, `specs/cli/cli-flags.spec.ts`, `specs/cli/multi-file-config.spec.ts`, `specs/cli/serving-static-assets/`
> **Canonical Story**: [Starting Server](../starting-server.md) (`US-CLI-STARTING-SERVER-*`)

---

## US-CLI-COMMANDS-START: `sovrium start` Command Surface

**As a** developer building a Sovrium app,
**I want to** run `sovrium start app.yaml` to launch a development HTTP server backed by my config,
**so that** I can iterate on the app schema and see changes in a browser without writing any application code.

### Behavior

#### Configuration sources

The `start` command resolves its app config through five steps, in priority order. The first step that yields a config wins; step 5 is reached only when every earlier step came up empty.

1. **Positional file argument**: `sovrium start app.yaml` (highest priority)
2. **`APP_SCHEMA_FILE` env var**: a path, loaded with the same semantics as the positional argument
3. **`APP_SCHEMA` env var**, in any of three forms:
   - inline JSON — `APP_SCHEMA='{"name":"App"}' sovrium start`
   - inline YAML — `APP_SCHEMA='name: App' sovrium start`
   - remote URL — `APP_SCHEMA='https://example.com/app.yaml' sovrium start`
4. **Auto-discovery in the project directory**: the first existing file among
   `app.yaml` → `app.yml` → `app.ts`. First match wins; there is no
   ambiguity warning, and there is **no parent-directory walk** — only the project
   directory is probed, because the public directory, the config hash and
   `SOVRIUM_CONTENT_DIR` are all anchored on the config file's own directory and a
   parent walk would silently relocate them. The resolved filename is echoed
   (`Using app.yaml`) so a discovered config is never mysterious.

   The project directory is `process.cwd()` unless `SOVRIUM_PROJECT_DIR` names another
   one — see "The project directory" below.

   **`app.json` is deliberately not a candidate.** It is the published deploy-manifest
   filename for Heroku, Scalingo and Render, so any user deploying to those platforms
   already has one that is not a Sovrium config. Discovering it would load the manifest
   and refuse with a schema error (`Unknown property 'repository'`) rather than the clean usage message the situation calls for. Only
   the implicit lookup skips the name: `sovrium start app.json` still works, and `.json`
   remains a fully supported config format.

5. **Refusal**: `Error: No configuration provided`, naming the filenames that were looked
   for and pointing at `sovrium init`, then exit `1`.

Discovery sits **after** the environment variables deliberately: a source someone named always wins over one that was found.

Supported file extensions: `.json`, `.yaml`, `.yml`, `.ts`.

#### The project directory (`SOVRIUM_PROJECT_DIR`, `SOVRIUM_CONFIG_FILE`)

A supervising process — the Sovrium desktop shell, a systemd unit, a CI step — knows
which folder holds the app but does not get to choose the working directory the binary
is launched from. Two environment variables let it say so without a `cd`, and they are
part of the **env-only** desktop run contract of
[ADR-036 D3](../../../../architecture/decisions/036-desktop-app-local-development-environment.md):
nothing about the desktop enters `AppSchema`, so a config authored in the app runs
unchanged in Docker, on a server and in CI.

| Variable              | Meaning                                                  | Default     |
| --------------------- | -------------------------------------------------------- | ----------- |
| `SOVRIUM_PROJECT_DIR` | The project root: discovery root **and** the `$ref` jail | unset (cwd) |
| `SOVRIUM_CONFIG_FILE` | The config file **within** that root                     | `app.yaml`  |

Four rules fix what they mean, and each closes a failure this contract would otherwise
have:

- **The engine resolves; it never `chdir`s.** A `process.chdir()` would be a
  process-global mutation that silently relocates every other cwd-relative resolution at
  once — a relative positional argument, a relative `SOVRIUM_DATA_DIR`, a relative
  `SOVRIUM_PUBLIC_DIR` — and whether it did so correctly would depend on the order those
  were read. The project directory is therefore resolved explicitly at each site that
  needs it.
- **A positional argument still wins.** `SOVRIUM_PROJECT_DIR` moves step 4 of the
  resolution order above; it does not move steps 1–3. `sovrium start ./other.yaml` loads
  `./other.yaml` relative to the working directory.
- **`SOVRIUM_CONFIG_FILE` is a filename inside the root, not a path out of it.** It
  replaces the `app.yaml` → `app.yml` → `app.ts` probe with one named file, and a value
  that resolves outside the project directory is refused **before any file is read**. So
  is a `$ref` that escapes it: the project directory is a jail for the whole config
  graph, which is what lets a shell hand a folder to the engine without also handing it
  the rest of the filesystem.
- **A relative `SOVRIUM_DATA_DIR` resolves against the project directory.** The data dir
  belongs to the project, so `SOVRIUM_DATA_DIR=.sovrium` under two different projects has
  to mean two different directories — otherwise two apps opened from one shell share a
  database. An absolute `SOVRIUM_DATA_DIR` is unaffected, and an unset one keeps its `./.sovrium` default, anchored on the project root rather than on the cwd.

With both variables unset, everything resolves against the working directory.

**Shared folders.** An app may list folders outside its own under `sharedFolders` ([shared config folders](../shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). The jail `SOVRIUM_PROJECT_DIR` sets is the project directory plus the folders the root config lists, and nothing wider (`CLI-COMMANDS-START-018`); CLI-COMMANDS-START-016 keeps refusing a `$ref` outside both.

#### Runtime modes

- **Default**: development server with on-demand CSS compilation
- **`--watch` / `-w`**: hot-reload the schema on file changes; previous server is kept running if the new schema fails to validate
- **Production** (`NODE_ENV=production`): reads pre-compiled CSS from `.sovrium/output.css` instead of recompiling per request

#### Serving static assets + SEO

- **`--publicDir <dir>` / `SOVRIUM_PUBLIC_DIR=<dir>`**: serve a directory of static
  assets at their relative paths (parity with `sovrium build`). The `--publicDir`
  flag wins over the `SOVRIUM_PUBLIC_DIR` env var. Dynamic SSR pages win over static
  files at colliding paths; the public directory is a fall-through; a miss yields `404`.
- **`/sitemap.xml` and `/robots.txt`**: generated live from the app's pages at request
  time. The base URL derives from the request `Host` + `X-Forwarded-Proto` (default
  `http`), overridable via the `BASE_URL` env var. These routes win over same-named
  files in the public directory. See [Serving Static Assets](../serving-static-assets.md)
  (`US-CLI-SERVING-STATIC-ASSETS-*`) for full behavioral coverage.

#### Lifecycle management

Starting a server writes a `lock` file containing the PID and config hash. This enables `sovrium stop`, `sovrium restart`, and `sovrium reload` (see "Related server-lifecycle commands" below). By default the lock file — along with the zero-config SQLite database and local file storage — lives under the consolidated `./.sovrium/` data dir (relocatable via the `SOVRIUM_DATA_DIR` env var; `SOVRIUM_LOCK_DIR` still overrides the lock-file directory specifically).

### Example Invocations

```bash
# Start from a YAML config
$ sovrium start app.yaml
[server] listening on http://localhost:3000

# Watch mode (hot-reload on file changes)
$ sovrium start app.yaml --watch
[watch] watching app.yaml for changes

# Custom port and hostname
$ sovrium start app.yaml --port 8080 --hostname 0.0.0.0

# Inline schema via env var
$ APP_SCHEMA='name: hello-world' sovrium start

# Remote schema via URL
$ APP_SCHEMA='https://example.com/app.yaml' sovrium start

# Stop a running server
$ sovrium stop
[server] stopped (pid 12345)

# Restart a running server
$ sovrium restart
[server] restarted

# Reload schema without dropping connections
$ sovrium reload
[server] reloaded (config hash changed)
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for `sovrium start` (config-source priority resolution, `--watch` flag parsing, error messages, exit codes when validation fails before listening). Behavioral coverage of the actual running server (routes mounted, hot-reload behavior, HTTP responses) lives under the `US-CLI-STARTING-SERVER-*` family in [starting-server.md](../starting-server.md). Lifecycle commands (`stop`/`restart`/`reload`) share the `CLI-SERVER-*` matrix from [server-management.md](../server-management.md).

| Spec ID                         | Criterion                                                                                                                                                                     | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-START-001          | `sovrium start <valid-config>` boots the server and listens on a port                                                                                                         | ✅     |
| CLI-COMMANDS-START-002          | `sovrium start does-not-exist.yaml` (missing file) prints an error and exits non-zero before binding a port                                                                   | ✅     |
| CLI-COMMANDS-START-003          | `sovrium start <invalid-config>` (schema decode failure) prints a formatted ParseError and exits non-zero                                                                     | ✅     |
| CLI-COMMANDS-START-004          | `sovrium start` with positional config arg takes priority over `APP_SCHEMA` env var                                                                                           | ✅     |
| CLI-COMMANDS-START-005          | `sovrium start` accepts `--watch`/`-w` without error (watch mode dispatch)                                                                                                    | ✅     |
| CLI-COMMANDS-START-006          | `sovrium start` with no argument discovers `app.yaml` in the working directory and boots                                                                                      | ✅     |
| CLI-COMMANDS-START-007          | Discovery honours the candidate order: `app.yaml` wins over sibling `app.yml` and `app.ts`                                                                                    | ✅     |
| CLI-COMMANDS-START-008          | `APP_SCHEMA` env var takes priority over a discoverable `app.yaml` (discovery is last)                                                                                        | ✅     |
| CLI-COMMANDS-START-009          | No argument and no candidate in cwd prints "No configuration provided", names the filenames, exits 1                                                                          | ✅     |
| CLI-COMMANDS-START-010          | An unknown command (`sovrium strt`) prints `Unknown command` and exits 1 instead of implicitly starting                                                                       | ✅     |
| CLI-COMMANDS-START-011          | A PaaS `app.json` and no Sovrium config refuses cleanly, since `app.json` is not a discovery candidate                                                                        | ✅     |
| CLI-COMMANDS-START-012          | `SOVRIUM_PROJECT_DIR` is the discovery root: a no-argument start boots the `app.yaml` there, not in cwd                                                                       | ✅     |
| CLI-COMMANDS-START-013          | A positional config argument wins over `SOVRIUM_PROJECT_DIR`                                                                                                                  | ✅     |
| CLI-COMMANDS-START-014          | `SOVRIUM_CONFIG_FILE` names the file inside the project dir, replacing the candidate probe                                                                                    | ✅     |
| CLI-COMMANDS-START-015          | A `SOVRIUM_CONFIG_FILE` resolving outside the project dir is refused before any file is read                                                                                  | ✅     |
| CLI-COMMANDS-START-016          | A `$ref` escaping the project dir and every folder the root config lists under `sharedFolders` is refused; the same graph inside it boots                                     | ✅     |
| CLI-COMMANDS-START-017          | A relative `SOVRIUM_DATA_DIR` resolves against `SOVRIUM_PROJECT_DIR`, not against the working directory                                                                       | ✅     |
| CLI-COMMANDS-START-018          | With `SOVRIUM_PROJECT_DIR` set to the app's folder, a `$ref` into a listed folder boots, and a `$ref` into a folder the app does not list is refused before the server starts | ✅     |
| CLI-COMMANDS-START-019          | Under `SOVRIUM_PROJECT_DIR`, a `$ref` through a link counts where the link lands: one that stays in the project boots, one that leads outside is refused                      | ✅     |
| CLI-COMMANDS-START-020          | Under `SOVRIUM_PROJECT_DIR`, a config file in the project reached through a link boots when it lands inside and is refused before it is read when it lands outside            | ✅     |
| CLI-COMMANDS-START-021          | A `SOVRIUM_PROJECT_DIR` that names the project folder through a link boots the config and its `$ref` files                                                                    | ✅     |
| CLI-COMMANDS-START-REGRESSION   | Full `sovrium start` invocation-contract workflow                                                                                                                             | ✅     |
| CLI-COMMANDS-START-REGRESSION-2 | The project directory governs discovery, the config file, the `$ref` jail and the data dir                                                                                    | [ ]    |

### Related Server-Lifecycle Commands

Three sibling commands share the same handler family and spec file, so this story covers them.

| Command           | Handler                       | Behavior                                                                                                       |
| ----------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `sovrium stop`    | `src/cli/commands/stop.ts`    | Reads PID from `lock file`, sends SIGTERM, removes lock file (`CLI-SERVER-004..006`)                           |
| `sovrium restart` | `src/cli/commands/restart.ts` | Stops the current server then starts a new one with the same config (`CLI-SERVER-007..008`)                    |
| `sovrium reload`  | `src/cli/commands/reload.ts`  | Reloads config without dropping connections; updates lock file config hash (`CLI-SERVER-009..011`, `018..023`) |

### Implementation References

- Command handler: `src/cli/commands/start.ts`
- Argument parser: `src/cli/runtime/dispatch.ts` (`parsed.configFile`, `parsed.watchMode`)
- Config loader: `src/infrastructure/config/`
- Config resolution order: `src/cli/runtime/schema-loader.ts` (`resolveAppSchema`)
- Candidate filenames: `src/domain/kernel/config-parsing/default-config-files.ts`
- Lifecycle lock file: `src/infrastructure/server/lock-file.ts` (`getLockFilePath`)
- E2E spec: `specs/cli/commands/start.spec.ts`

#### The project directory in code

`src/domain/models/process-env/desktop.ts`, re-exported from `src/domain/models/process-env/index.ts`, is the sibling of `data-dir.ts` in shape: plain, pure resolvers over the environment, no Effect Schema, because these values are paths rather than decoded documents.

- `parseProjectDir` — the resolved `SOVRIUM_PROJECT_DIR`, or the working directory.
- `parseConfigFileName` — `SOVRIUM_CONFIG_FILE`, or `undefined` when unset or empty, so the caller keeps the candidate probe.
- `resolveInProjectDir` — resolves a candidate against the project dir and returns it only when the result is inside that dir. `undefined` is the refusal, and both `SOVRIUM_CONFIG_FILE` and the `$ref` jail consume it.

Consumers: `resolveAppSchema` (step 4 of the resolution order), `formatConfigCandidatesLine` (names the project dir it probed), the `$ref` resolver, and `parseDataDir` (resolves a relative `SOVRIUM_DATA_DIR` against the project dir).
