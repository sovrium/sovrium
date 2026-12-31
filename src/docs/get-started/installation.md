# Installation

> Install Sovrium on your machine or run it on a managed host, then create your first configuration file.

Use when the person asks: "install Sovrium on my Mac", "set it up on my Linux server", "how do I get it on my computer?", "which database do I need?".

Sovrium is one self-contained binary, with no runtime or package manager to install first. Windows is in **Install on Windows**, hosting in **Run on a Managed Host**, and the desktop app, **The Sovrium App**, runs it in a window on macOS, Windows and Linux (from the [download page](https://sovrium.com/download): it installs its own engine, makes the project folder and runs the server for you).

## Operation

macOS (Apple silicon and Intel) and Linux (x64 and arm64) take the install script or Homebrew; on a server without Homebrew, use the script:

```bash
curl -fsSL https://sovrium.com/install | sh
brew install sovrium/tap/sovrium
docker pull ghcr.io/sovrium/sovrium:latest
sovrium --version
```

The Docker image runs on `linux/amd64` and `linux/arm64`; running it with a config and a data volume is in **Run on a Managed Host**.

## Config

`sovrium init my-app` scaffolds a project (see **Quick Start**). By hand, the smallest valid `app.yaml` is:

```yaml
name: my-app
```

Sovrium also reads `.yml` and `.json`. For TypeScript, `sovrium types` in the project folder writes `sovrium.d.ts` and a `tsconfig.json`, so `app.ts` gets autocompletion with nothing to install. See **TypeScript Configs**.

## Constraints

- The script installs to `~/.sovrium/bin` and adds it to the shell's `PATH`. Open a new terminal before using `sovrium`.
- `--version X.Y.Z` installs that version instead of the latest: `curl -fsSL https://sovrium.com/install | sh -s -- --version X.Y.Z`.
- `SOVRIUM_INSTALL_DIR` sets the install prefix. The binary lands in its `bin/`, so pass `/usr/local`, not `/usr/local/bin`.
- `--no-modify-path` leaves the shell configuration alone; add the `bin/` folder to `PATH` yourself.
- How the script checks the download, and its `--allow-unsigned` and `--insecure-skip-checksum` options: **Verify a Sovrium Download**.
- Upgrade with `sovrium update`, whichever way you installed. It runs Homebrew or Scoop for you when they installed it.

## Constraints on the database

- Tables and sign-in run on an embedded SQLite database with no setup: leave `DATABASE_URL` unset.
- `DATABASE_URL="file:./data/app.db"` chooses where the SQLite file lives.
- `DATABASE_URL="postgresql://user:password@localhost:5432/myapp"` switches to PostgreSQL, version 15 or later. SQLite is enough for most apps; a few features need PostgreSQL, such as raw SQL and vector search.
- Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`.
- A static site (pages and design only) needs no database at all.

## Prove it live

Outside Docker, `sovrium --version` prints the installed version. Then `sovrium start app.yaml` serves the one-line config above and prints its address.
