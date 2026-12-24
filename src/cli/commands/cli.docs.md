# CLI Overview

> What the binary does, where it reads configuration from, the command surface at a glance, and how watch mode reloads a running server.

Use when the person asks: "start my app", "which command does what?", "where is my config read from?", "reload the app when I save".

## Operation

Ports, database, storage and AI come from the environment, never from a flag.

```console
$ sovrium start app.yaml --watch
```

`sovrium [command] [config] [flags]`: a command, an optional config path, and flags. When the first argument looks like a config file (it ends in `.json`, `.yaml`, `.yml`, `.ts` or `.mts`, or contains a `/`), `start` is assumed: `sovrium app.yaml` is `sovrium start app.yaml`.

## The commands

`sovrium --help` (or `sovrium help`) lists them; every command answers `--help` with its usage and does nothing else.

- **Lifecycle**: `sovrium start`, `sovrium stop`, `sovrium restart`, `sovrium reload`.
- **The dev session**: `sovrium dev` boots the app on fresh seed data with an account to sign in with, and reloads on save.
- **Project**: `sovrium init`, `sovrium build`, `sovrium schema`, `sovrium validate`, `sovrium types`, `sovrium design-system`; `sovrium templates` lists what `init` can scaffold.
- **Database and data**: `sovrium migrate`, `sovrium seed`.
- **Admin & maintenance**: `sovrium admin create`, `sovrium secret generate`, `sovrium secret adopt`, `sovrium secret set`, `sovrium update`.
- **Back up & restore**: `sovrium backup` writes one archive holding the database, the key, the config and the uploads; `sovrium restore` puts it back.
- **Bundling**: `sovrium bundle` packs the validated config, resolved into JSON, the static files and the seed data into one checksummed archive a host can verify.
- **Documentation**: `sovrium docs`, this manual; `sovrium changelog`, the release notes of this version and every earlier one.
- **AI clients**: `sovrium mcp --project <dir>` serves a project's configuration to an AI client over stdio, read-only (**Your Config over MCP**).
- **Version**: `sovrium --version` and `sovrium version` print it.

## Where the configuration comes from

The first source that answers wins:

1. The config path argument: `sovrium start app.yaml`.
2. `APP_SCHEMA_FILE`: a path, for a config too large to pass inline.
3. `APP_SCHEMA`: the config itself, as inline JSON (`'{"name":"my-app"}'`), inline YAML (`'name: my-app'`), or an `http(s)` URL.
4. Auto-discovery: `app.yaml`, then `app.yml`, then `app.ts`, in the project directory. `SOVRIUM_CONFIG_FILE` replaces this probe with one named file.
5. Nothing: refused, naming the directory and the three filenames tried.

The format comes from the extension (`.json`, `.yaml`, `.yml`, `.ts`, `.mts`), never from the content: a YAML file saved as `.txt` is refused.

## Watch mode

`--watch` (or `-w`) reloads the server when the config changes. It follows every file the config pulls in (`$ref`, TypeScript imports) at any depth, including files added or removed. The startup line says how many files it watches.

- Most saves swap in place: the port stays open, an open browser refreshes, and the log prints `[watch] Server reloaded in 142ms`.
- A formatter's double save reloads once; a save that changes nothing reloads nothing.
- A change to `tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics` or `buckets` restarts the process, and the line names the key: `Config changed (tables)`, `full restart`.
- Everything else swaps in place: pages, forms, design, languages, redirects, links, SEO metadata, and the app's name, version and description.
- A bad edit never takes the server down. A config that fails to parse, fails validation, cannot build a working server (a stylesheet that will not compile), or fails a start-up check (a missing required environment variable, an unreadable `SOVRIUM_TIMEZONE`, an action this machine turns off) prints its error and the previous config keeps serving. Fix the file and save again.

## Prove it live

With `--watch`, edit a page title and save: the open browser shows it after `Server reloaded`.
