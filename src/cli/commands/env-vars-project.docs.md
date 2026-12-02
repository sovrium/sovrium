# Environment Variables: Project and Data Directories

> Where the engine reads your app from, and where it writes what running it produces. Both are environment, never schema: nothing about how an app is supervised belongs in the config, so a config authored under a supervisor runs unchanged in Docker, on a server, and in CI.

These variables tell a supervisor (the desktop app, a systemd unit, a CI step) where the project and its data live. Unset, both resolve against the working directory. All are optional.

```bash
SOVRIUM_PROJECT_DIR=/srv/contact-book SOVRIUM_DATA_DIR=/var/lib/contact-book sovrium start
```

## Running under a supervisor

| Variable                          | Default                                   | Description                                                                                                                                                   |
| --------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_PROJECT_DIR`             | unset (the working directory)             | The project root: where `start` and `build` look for a config, and the jail the whole config graph must stay inside                                           |
| `SOVRIUM_CONFIG_FILE`             | unset (`app.yaml` → `app.yml` → `app.ts`) | The config file **within** that root, instead of probing for candidates                                                                                       |
| `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE` | unset                                     | `1` makes end-of-file on stdin stop the server, the way a signal does                                                                                         |
| `SOVRIUM_INSTALL_METHOD`          | detected                                  | How Sovrium was installed. `desktop` hands updating to the app; `docker`, which the official image sets, prints the pull command; see **Admin & Maintenance** |

### The project directory

Sovrium resolves paths against `SOVRIUM_PROJECT_DIR` without changing its working directory. It only moves where a config is discovered: a path you pass, `APP_SCHEMA_FILE` and `APP_SCHEMA` still win. `SOVRIUM_CONFIG_FILE` names one file inside that root, with no fallback to `app.yaml`.

When you set `SOVRIUM_PROJECT_DIR`, every `$ref` must stay inside it. Unset, nothing is confined, so `sovrium start ../other/app.yaml` still reads its own `$ref` files.

:::details When the project directory refuses a file

- **`SOVRIUM_CONFIG_FILE` outside the project directory**, refused before any file is read. Point `SOVRIUM_PROJECT_DIR` at the config's folder instead.

  ```console
  $ SOVRIUM_PROJECT_DIR=/srv/app SOVRIUM_CONFIG_FILE=../secrets.yaml sovrium start
  Error: SOVRIUM_CONFIG_FILE resolves outside the project directory

    SOVRIUM_CONFIG_FILE: ../secrets.yaml
    Project directory:   /srv/app

  It names a config file within the project directory, so it must stay inside it.
  To run a config elsewhere, point SOVRIUM_PROJECT_DIR at its folder.
  ```

- **A `$ref` outside the project directory**, refused before the file is opened.

  ```console
  $ SOVRIUM_PROJECT_DIR=/srv/app sovrium start
  Using app.yaml (auto-discovered)
  Error: Failed to parse YAML file: /srv/app/app.yaml

  Details: $ref resolves outside the project directory: /srv/shared/tables.yaml
  The project directory is /srv/app, and the whole config graph must stay inside it.
  ```

:::

### Stopping on end-of-file

Windows has no `SIGTERM`. With `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, closing the server's stdin stops it gracefully, exactly as a signal does, and exits 0. `SIGINT` and `SIGTERM` still work.

```text
23:19:30 [server] stdin closed — stopping
23:19:30 [server] stopped
```

Set it only from a supervisor that keeps stdin open. Under `nohup`, systemd, CI or `&`, stdin is already closed and the server would stop at once.

## The data directory

| Variable                       | Default                 | Description                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_DATA_DIR`             | `./.sovrium`            | Base directory for runtime artefacts, resolved to an absolute path                                                                                                                                                                                                                                                                                                            |
| `SOVRIUM_LOCK_DIR`             | the data dir            | Directory holding the server lock file                                                                                                                                                                                                                                                                                                                                        |
| `SOVRIUM_CSS_FILE`             | `<data dir>/output.css` | Path of the pre-compiled stylesheet `sovrium build` writes and a production `sovrium start` serves instead of compiling. Unset, it is `output.css` inside the data directory, so `SOVRIUM_DATA_DIR` moves it with the database; set, it wins. A file whose first line records another engine version or design is ignored with one warning and the stylesheet compiled afresh |
| `SOVRIUM_CONFIG_HISTORY_LIMIT` | `20`                    | How many config versions `<data dir>/history/` keeps, a whole number from `0` (record nothing) to `500`, the oldest dropped first. Any other value prints one warning and keeps `20`; it never stops a start. See **Undo and Reset**                                                                                                                                          |

```text
.sovrium/
  database.db    # SQLite default; DATABASE_URL overrides
  encryption-key # per-install root secret; SOVRIUM_ENCRYPTION_KEY overrides
  lock           # server PID and config hash; SOVRIUM_LOCK_DIR overrides
  storage/       # local file uploads; STORAGE_LOCAL_DIRECTORY overrides
  output.css     # pre-compiled stylesheet from `sovrium build`; SOVRIUM_CSS_FILE overrides
  history/       # every config a server applied; SOVRIUM_CONFIG_HISTORY_LIMIT sets how many
```

Each artefact's own override wins over `SOVRIUM_DATA_DIR`. A relative value resolves against the project directory, so two projects opened from one shell never share a database.

## The stylesheet compile cache

Without a pre-compiled stylesheet, the server compiles one at startup and caches it. An unchanged restart reports `CSS compiled (N KB) from cache`.

| Variable                     | Default                            | Description                                                                                                                                                 |
| ---------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_TAILWIND_CACHE_DIR` | `$XDG_CACHE_HOME/sovrium/tailwind` | Directory holding the cached stylesheets. Without `XDG_CACHE_HOME` it is `~/.cache/sovrium/tailwind`, or `%LOCALAPPDATA%\sovrium\cache\tailwind` on Windows |
| `SOVRIUM_TAILWIND_CACHE`     | on                                 | Set to `off` to compile the stylesheet on every start and never read or write the cache                                                                     |

A damaged entry is recompiled. An unwritable directory just disables the cache. Each engine build's entries are deleted after 30 days unused. Deleting the directory is always safe.

## Failure reports

Failed starts, builds and commands, and the last 50 internal errors a server answered, are kept redacted in `<data dir>/reports/`. `sovrium report --last-error` and `sovrium report --request-id <id>` read them. To produce one on purpose, in development only:

| Variable                         | Default | Description                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOVRIUM_FAULT_INJECTION`        | unset   | `start` fails `sovrium start` inside its startup, `crash` fails any command before it runs, `action:<automation>` makes that automation's first action die, `page:<path>` makes the render of a request to that URL path fail with a `500`. Ignored when `NODE_ENV=production`; refused at boot, naming the variable, when the public origin is not loopback |
| `SOVRIUM_FAULT_INJECTION_DETAIL` | unset   | Text added to the end of that failure's message                                                                                                                                                                                                                                                                                                              |

## Outbound addresses in tests

Outbound requests to a name resolving to a private address are refused. A test suite can answer for a name without a DNS server, in development only:

| Variable                    | Default | Description                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_TEST_RESOLVE_HOST` | unset   | `name=address`, comma-separated: the outbound address check resolves each listed name to the listed address instead of asking the machine's resolver. The address must be an IP address; an entry that is not one is ignored. For tests. Ignored when `BASE_URL` or the bind host is not a loopback address |
