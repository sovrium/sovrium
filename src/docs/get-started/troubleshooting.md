# Troubleshooting: Startup & Config

> Why Sovrium will not start: command not found, port in use, a stale lock, a bad DATABASE_URL, a failed validation, an unwritable data directory or bad config.

The errors you may meet between typing `sovrium start` and seeing a URL. Each entry quotes the real message, so you can match your terminal. For a config problem, run `sovrium validate <config>` first: it needs nothing else running.

## Windows: "sovrium is not recognised"

```text
The term 'sovrium' is not recognized as the name of a cmdlet, function, script file, or operable program.
    + FullyQualifiedErrorId : CommandNotFoundException
```

On a French Windows:

```text
Le terme «sovrium» n'est pas reconnu comme nom d'applet de commande, fonction, fichier de script ou programme exécutable.
```

PowerShell cannot find the command. Open a new PowerShell window first: a terminal opened before the install does not see the new `PATH`.

If it persists after a Scoop install:

1. Run `scoop list` and check that `sovrium` is listed.
2. Look in `%USERPROFILE%\scoop\shims` for the command name. Sovrium 0.47.1 and earlier installed it as `sovrium-windows-x64`, not `sovrium`.
3. Run `scoop update sovrium`, then open a new window.

If it persists after `install.ps1`, check that `%LOCALAPPDATA%\Programs\sovrium` (or your `SOVRIUM_INSTALL_DIR`) is on your user `PATH`:

```powershell
[Environment]::GetEnvironmentVariable('Path', 'User')
```

If the folder is missing, run the install script again without `-NoModifyPath`, or add the folder yourself.

## The server started on a different port

```text
13:19:04 Warning: [server] Port 3000 in use; using an OS-assigned port (see URL below).
```

Another process holds the port, so Sovrium took a free one. Read the URL in the startup banner, or pick a port:

```bash
PORT=4000 sovrium start app.yaml
```

An out-of-range `PORT` is refused:

```text
Error: Invalid port number "99999". Must be between 0 and 65535 (0 = auto-select).
```

## "Server already running"

```text
Error: Server already running (PID: 12345, port: 3000)
```

An instance is already running. Stop it with `sovrium stop`. A lock left by a process that crashed or no longer answers on its port is removed on its own, so this message always means an instance that is serving. `sovrium stop` clears such a lock too, and never signals the process it names.

## "Unsupported DATABASE_URL scheme"

```text
Unsupported DATABASE_URL scheme: "./data/app.db". Use postgres://, postgresql://,
file:, sqlite:, or :memory:. A bare filesystem path is not accepted — prefix it
with file: (e.g. file:./database.db).
```

`DATABASE_URL` holds something Sovrium does not recognise, usually a bare file path. Use one of these:

- **Leave `DATABASE_URL` unset.** Sovrium uses an embedded SQLite file and needs no database server.
- **Point at a SQLite file** with the `file:` prefix: `file:./database.db`.
- **Use PostgreSQL** with a full URL: `postgres://user:password@localhost:5432/app`.

See **Database Infrastructure**.

## "Sovrium refused this configuration" / "Error: Validation failed."

`start`, `build` and `validate` check the config the same way. `validate` prints the report under `Error: Validation failed.`, and `start` and `build` under a line naming what did not happen:

```text
Error: Sovrium refused this configuration — nothing was started.

2 problems

app.yaml
  Missing key
    at ["tables"][0]["fields"][0]["name"]

pages/home.yaml
  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]
    Accepted here: type, children, props, content, ..., element, required
```

Every mistake is listed at once, under the file it lives in. A `$ref` partial appears by its path from the root config's folder. Past 50 problems, the report shows the first 50 and counts the rest.

An `Unknown property` is a key not accepted at that spot. Check it against the accepted list. A raw HTML or ARIA attribute goes under `props`, which reaches the browser untouched.

Other problems, such as a missing `name` or a number where a string belongs, print as `Missing key` or `Expected string, got 3`, followed by their path.

A refusal changes nothing: no port is bound, no database is touched, no file is written. Fix the problems and run again. See **Validating a Config**.

## "Sovrium could not write its encryption key"

```text
Sovrium failed to start: Sovrium could not write its encryption key to
/srv/app/.sovrium/encryption-key (EACCES: permission denied). Point
SOVRIUM_DATA_DIR at a writable directory, or set SOVRIUM_ENCRYPTION_KEY so no
key needs to be written.
```

Sovrium generates an encryption key on first start and keeps it in the data directory. Here it could not write it: the directory is read-only, owned by another user, or a file sits where the directory should be. The message names the path. Either fix works:

```bash
SOVRIUM_DATA_DIR=/var/lib/sovrium   # a directory the process can write, or
SOVRIUM_ENCRYPTION_KEY=<64-hex>     # supply the key, and nothing is written
```

Set the key yourself when the data it protects lives elsewhere than the data directory, for example an external database with a filesystem that resets. See **Environment Variables**.

## "File not found" or "No configuration provided"

```text
Error: File not found: app.yaml
```

The path does not exist. Check the file name and folder. Two related messages:

- `Error: No configuration provided`: no config path and no `APP_SCHEMA`. Pass a file: `sovrium start app.yaml`.
- `Error: Unsupported file format: .toml`: Sovrium reads `.json`, `.yaml`, `.yml` and `.ts`.

## "Failed to parse" your config

```text
Error: Failed to parse YAML file: app.yaml

Details: <the underlying parser error>
```

A syntax error, most often a tab in a YAML file: indent with spaces. The `Details:` line gives the position. Fix it and run `sovrium validate app.yaml` again. A TypeScript config reports `Failed to load TypeScript config <path>`, followed by the compiler's messages.

## Runtime failures

Auth key errors, SMTP warnings and MCP token refusals happen after the server is up. They are in **Troubleshooting: Auth, Email & MCP**.

## Related reading

- **Installation**: install and first run.
- **Environment Variables**: every variable Sovrium reads.
- **Lifecycle Commands**: `start`, `stop`, and the lock file.
- **Validating a Config**: reading a validation tree.
