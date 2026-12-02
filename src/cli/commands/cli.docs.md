# CLI Overview

> What the binary does, where it reads configuration from, the command surface at a glance, and how watch mode reloads a running server.

Every invocation is a command, an optional config path, and flags. Ports, database, storage and AI come from the environment, never from a flag.

```bash
sovrium [command] [config] [flags]
```

When the first argument looks like a config file (it ends in `.json`, `.yaml`, `.yml`, `.ts` or `.mts`, or contains a `/`), `start` is assumed. `sovrium app.yaml` is `sovrium start app.yaml`.

## The commands

Each group has its own article. `sovrium --help`, or `sovrium help`, prints the list. Every command answers `--help` with its usage and does nothing else.

- **Lifecycle**: `sovrium start`, `sovrium stop`, `sovrium restart`, `sovrium reload`.
- **The dev session**: `sovrium dev` boots the app on fresh seed data with an account to sign in with, and reloads on save.
- **Project**: `sovrium init`, `sovrium build`, `sovrium schema`, `sovrium validate`, `sovrium types`; `sovrium templates` lists the templates `init` can scaffold.
- **Migrating a database**: `sovrium migrate`.
- **Seeding data**: `sovrium seed`.
- **Validation & schema generation**: `sovrium validate`, `sovrium schema`, `sovrium design-system`.
- **Admin & maintenance**: `sovrium admin create`, `sovrium secret generate`, `sovrium secret adopt`, `sovrium update`.
- **Back up & restore**: `sovrium backup` writes one archive holding the database, the key, the config and the uploads; `sovrium restore` puts it back.
- **Bundling for deployment**: `sovrium bundle` packages the validated config, resolved into JSON, with the static files and the seed data into one checksummed archive a host can verify.
- **Documentation**: `sovrium docs`, this manual; `sovrium changelog`, the release notes of this version and every earlier one.
- **AI clients**: `sovrium mcp --project <dir>` serves a project's configuration to an AI client over stdio, read-only; **Your Config over MCP** describes the four tools it exposes.
- **Flags & exit codes**: `sovrium --version` and `sovrium version` print the version; `sovrium --help` prints the summary.

## Where the configuration comes from

The first source that answers wins:

1. **The config path argument**: `sovrium start app.yaml`.
2. **`APP_SCHEMA_FILE`**: a path, for a config too large to pass inline.
3. **`APP_SCHEMA`**: the config itself, as inline JSON, inline YAML, or an `http(s)` URL.
4. **Auto-discovery**: `app.yaml`, then `app.yml`, then `app.ts`, in the project directory. `SOVRIUM_CONFIG_FILE` replaces this probe with one named file.
5. **Nothing**: the command refuses, naming the directory and the three filenames it looked for.

```bash
sovrium start app.yaml
sovrium start config.json
sovrium start app.ts

APP_SCHEMA='{"name":"my-app"}' sovrium start
APP_SCHEMA='name: my-app' sovrium start
APP_SCHEMA='https://example.com/app.yaml' sovrium start
```

The format comes from the extension (`.json`, `.yaml`, `.yml`, `.ts`, `.mts`), never from the content: a YAML file saved as `.txt` is refused.

## Watch mode

```bash
sovrium start app.yaml --watch
```

`--watch` (or `-w`) reloads the server when the config changes. It follows every file the config pulls in, through `$ref` or TypeScript imports, at any depth, and picks up files you add or remove. The startup line says how many files it watches.

Most saves swap in place: the port stays open and an open browser refreshes.

```text
13:19:04 [watch] Config changed — reloading… (app.yaml)
13:19:04 [watch] Server reloaded in 142ms
```

A formatter's double save reloads once, and a save that changes nothing reloads nothing.

### Changes that restart instead

A change to `tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics` or `buckets` restarts the process, and the watcher names the key:

```text
13:22:41 [watch] Config changed (tables) — full restart… (app.yaml)
```

Everything else swaps in place: pages, forms, design, languages, redirects, links, SEO metadata, and the app's name, version and description.

:::details When a save is refused

A bad edit never takes the server down. If the new config fails to parse, fails validation, cannot build a working server (a stylesheet that will not compile), or fails a start-up check (a missing required environment variable, an unreadable `SOVRIUM_TIMEZONE`, an action this machine turns off), the error is printed and the previous config keeps serving. Fix the file and save again.

:::
