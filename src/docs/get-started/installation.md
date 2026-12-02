# Installation

> Install Sovrium on your machine or run it on a managed host, then create your first configuration file.

Sovrium is one self-contained binary, with no runtime or package manager to install first. Pick your system below, then follow **Quick Start** to create and run a first app.

## Install locally

### macOS

Use the install script or Homebrew. Both work on Apple silicon and Intel Macs.

```bash
curl -fsSL https://sovrium.com/install | sh
```

```bash
brew install sovrium/tap/sovrium
```

The script installs to `~/.sovrium/bin` and adds it to your shell's `PATH`. Open a new terminal before you use `sovrium`.

### Linux

The same two methods work on x64 and arm64. On a server without Homebrew, use the script.

```bash
curl -fsSL https://sovrium.com/install | sh
```

```bash
brew install sovrium/tap/sovrium
```

### Windows

Run the install script in PowerShell. Sovrium ships an x64 build for Windows.

```powershell
irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1 | iex
```

It installs `sovrium.exe` to `%LOCALAPPDATA%\Programs\sovrium` and adds that folder to your user `PATH`, with no administrator rights. Open a new terminal before you use `sovrium`.

Scoop works too. If Scoop is not installed yet, set it up first:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression
```

Then add the Sovrium bucket and install:

```powershell
scoop bucket add sovrium https://github.com/sovrium/scoop-bucket
scoop install sovrium
```

Paste and run these lines one at a time: Windows PowerShell 5.1 can fail on a block pasted at once. Then open a new PowerShell window. The one that installed Scoop does not see the `sovrium` command yet.

Without either, download `sovrium-<version>-windows-x64.zip` from the [latest release](https://github.com/sovrium/sovrium/releases/latest) and put the `.exe` on your `PATH`. `sovrium update` keeps it up to date in place.

If PowerShell answers that `sovrium` is not recognised, see **Troubleshooting: Startup & Config**.

### Docker

The image runs on `linux/amd64` and `linux/arm64`.

```bash
docker pull ghcr.io/sovrium/sovrium:latest
```

To run it with your config and a data volume, see "Docker on your own server" further down.

### Check the install

Outside Docker, check that the command answers:

```bash
sovrium --version
```

Upgrade with `sovrium update`, whichever way you installed. It runs Homebrew or Scoop for you when they installed it.

Tables and sign-in run on an embedded SQLite database with no setup. PostgreSQL 15 or later is optional; a few features need it, such as raw SQL and vector search.

:::details Install script options

- `--version X.Y.Z` installs that version instead of the latest: `curl -fsSL https://sovrium.com/install | sh -s -- --version X.Y.Z`.
- `SOVRIUM_INSTALL_DIR` sets the install prefix. The binary lands in its `bin/`, so pass `/usr/local`, not `/usr/local/bin`.
- `--no-modify-path` leaves your shell configuration alone. Add the `bin/` folder to `PATH` yourself.

:::

:::details Windows install script options

Pass options by running the script as a script block:

```powershell
& ([scriptblock]::Create((irm https://github.com/sovrium/sovrium/releases/latest/download/install.ps1))) -Version X.Y.Z
```

- `-Version X.Y.Z` installs that version instead of the latest.
- `SOVRIUM_INSTALL_DIR` sets the folder that holds `sovrium.exe`.
- `-NoModifyPath` leaves your user `PATH` alone. Add the folder yourself.
- `-FromDirectory <folder>` installs from a folder that already holds the release zip, its `.sha256` and its `.sig`, for a machine with no internet access. Every check still runs.
- `-AllowUnsigned` and `-InsecureSkipChecksum` work like `--allow-unsigned` and `--insecure-skip-checksum` below.
- Running the script again while Sovrium runs replaces `sovrium.exe` in place.

:::

:::details How the install script checks the download

- `install.ps1` on Windows runs the same checks as the shell script, with no OpenSSL or Perl needed.
- It downloads over HTTPS and installs only when the published sha256 matches. A missing or wrong checksum stops it with nothing installed.
- It then checks the release signature against the key written into the script, the one `sovrium update` trusts. A missing or invalid signature stops it.
- The check uses OpenSSL 3, or the system Perl where OpenSSL cannot verify the signature, as on stock macOS. With neither, the script stops and prints the commands to check the signature by hand.
- `--allow-unsigned` installs on the checksum alone when the signature cannot be checked on this machine. A signature that is checked and fails still stops the install.
- Versions older than 0.33.0 have no signature. Install them with `--allow-unsigned`.
- `--insecure-skip-checksum` skips both checks. Use it only when you have verified the archive another way.

:::

:::details Verify who built an archive

A checksum proves the download is intact, not who built it. Each release archive and checksums file also carries a build provenance attestation, which proves it came from the project's release workflow at a known commit. Check it with the GitHub CLI:

```bash
gh attestation verify sovrium-<version>-<platform>.tar.gz -R sovrium/sovrium
```

Releases published before attestations were added have none. The Docker image carries its provenance and SBOM in the registry.

:::

### The desktop app

**The Sovrium App** runs Sovrium in a window, on macOS, Windows and Linux. Get it from the [download page](https://sovrium.com/download). It installs its own engine, makes the project folder and runs the server for you.

## Run on a managed host

Any platform that runs a long-lived container can run Sovrium: point it at the `ghcr.io/sovrium/sovrium` image. Render, Railway, Heroku, Platform.sh and Fly.io all work this way. Scalingo can also deploy from source with the Sovrium buildpack (see **Deploy Sovrium on Scalingo**).

Set two variables on every host:

```bash
BASE_URL=https://app.example.com
SOVRIUM_ENCRYPTION_KEY=<output of: sovrium secret generate encryption>
```

A managed host rebuilds the container on each deploy, so a key Sovrium generates for itself would be lost. Without the binary at hand, `openssl rand -hex 32` makes a key too. `DATABASE_URL` and the `SMTP_*` variables are optional.

Vercel is not supported: it is serverless, and Sovrium needs a long-running process.

:::details Should I set `AUTH_SECRET`?

- Leave it unset. Sovrium derives the session-signing secret from the encryption key, so you keep and back up one secret.
- If you set it, it wins, and the two rotate separately: changing `AUTH_SECRET` signs everyone out, changing the encryption key no longer does.
- A deployment that already sets `AUTH_SECRET` should keep it. Removing it signs every user out once.

:::

### Docker on your own server

On a VPS or any host you control, run the container behind a reverse proxy:

```bash
docker run -p 3000:3000 \
  -v "$PWD/app.yaml:/app/app.yaml:ro" \
  -v sovrium-data:/data \
  -e SOVRIUM_DATA_DIR=/data \
  -e NODE_ENV=production \
  -e SOVRIUM_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e BASE_URL="https://app.example.com" \
  ghcr.io/sovrium/sovrium:latest start /app/app.yaml
```

The first mount is your config; the second keeps the data. `SOVRIUM_DATA_DIR` must point at the second one. Without it Sovrium writes to `/app/.sovrium` inside the container, and the volume persists nothing.

The entry file may be `app.yaml` or `app.ts`. **Deploy Sovrium with Docker** is the full production walkthrough.

## Create a config file

`sovrium init my-app` scaffolds a project with its config (see **Quick Start**). To start by hand instead, create an `app.yaml` with the smallest valid config:

```yaml
name: my-app
```

Sovrium also reads `.yml` and `.json`. To write the config in TypeScript, run `sovrium types` in the project folder. It writes `sovrium.d.ts` and a `tsconfig.json`, so `app.ts` gets autocompletion with nothing to install. See **TypeScript Configs**.

## Choose a database

Leave `DATABASE_URL` unset and Sovrium stores data in a local SQLite file. Set it to move that file or to switch to PostgreSQL:

```bash
# choose where the SQLite file lives
export DATABASE_URL="file:./data/app.db"

# or use PostgreSQL
export DATABASE_URL="postgresql://user:password@localhost:5432/myapp"
```

A static site (pages and design only) needs no database at all.

## Next steps

- **Quick Start**: scaffold, run and edit your first app.
- **The Sovrium App**: the same engine, in a window that runs it for you.
- **Core Concepts**: the anatomy of a Sovrium app.
- **Config Files: YAML and JSON**: the formats Sovrium reads, and `$ref` for splitting a config.
