# Troubleshooting: Startup & Config

> Why Sovrium will not start: command not found, port in use, a stale lock, a bad DATABASE_URL or an unwritable data directory.

Use when the person asks: "it says sovrium is not recognised", "the app won't start", "it says the server is already running", "it started on a different port", "it complains about DATABASE_URL".

The errors between typing `sovrium start` and seeing a URL, each quoted as the terminal prints it. A config that is refused, missing or unreadable is in **Troubleshooting: Config Refusals**; problems once the server runs are in **Troubleshooting: Auth, Email & MCP**.

## Operation

No operation ships for this yet: the person's AI runs the commands below.

```bash
sovrium stop
PORT=4000 sovrium start app.yaml
```

## Config

Point `DATABASE_URL` at something Sovrium recognises, or leave it unset for the embedded SQLite file:

```bash
DATABASE_URL=file:./database.db                              # a SQLite file
DATABASE_URL=postgres://user:password@localhost:5432/app      # PostgreSQL
```

## Windows: "sovrium is not recognised"

`The term 'sovrium' is not recognized as the name of a cmdlet, function, script file, or operable program.` with `CommandNotFoundException` (on a French Windows: `Le terme «sovrium» n'est pas reconnu comme nom d'applet de commande`).

- Open a new PowerShell window first: a terminal opened before the install does not see the new `PATH`.
- After a Scoop install: run `scoop list` and check that `sovrium` is listed; look in `%USERPROFILE%\scoop\shims` (Sovrium 0.47.1 and earlier installed the command as `sovrium-windows-x64`); run `scoop update sovrium`, then open a new window.
- After `install.ps1`: check that `%LOCALAPPDATA%\Programs\sovrium` (or your `SOVRIUM_INSTALL_DIR`) is on the user `PATH` with `[Environment]::GetEnvironmentVariable('Path', 'User')`. If it is missing, run the install script again without `-NoModifyPath`, or add the folder yourself.

## Constraints

- `Warning: [server] Port 3000 in use; using an OS-assigned port (see URL below).` Another process holds the port. Read the URL in the startup banner, or set `PORT`.
- `Error: Invalid port number "99999". Must be between 0 and 65535 (0 = auto-select).`
- `Error: Server already running (PID: 12345, port: 3000)`: an instance is serving. Stop it with `sovrium stop`. A lock left by a process that crashed or no longer answers on its port is removed on its own; `sovrium stop` clears such a lock too, and never signals the process it names.
- `Unsupported DATABASE_URL scheme: "./data/app.db". Use postgres://, postgresql://, file:, sqlite:, or :memory:.` A bare filesystem path is not accepted: prefix it with `file:`. See **Database Infrastructure**.
- `extension "vector" is not available`: the PostgreSQL server lacks pgvector, which every app on PostgreSQL needs. Install it, or use a server that has it. See **Connect Sovrium to PostgreSQL**.
- `Sovrium could not write its encryption key to /srv/app/.sovrium/encryption-key (EACCES: permission denied).` The data directory is read-only, owned by another user, or a file sits where it should be. Set `SOVRIUM_DATA_DIR` to a directory the process can write (`/var/lib/sovrium`), or set `SOVRIUM_ENCRYPTION_KEY` (64 hex characters) so no key needs to be written. Set the key yourself when the data it protects lives elsewhere, such as an external database with a filesystem that resets. See **Environment Variables**.

## Prove it live

`sovrium start app.yaml` prints the startup banner with its URL; `sovrium validate app.yaml` checks a config with nothing else running.
