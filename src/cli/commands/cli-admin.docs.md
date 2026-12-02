# Admin & Maintenance

> Commands you run against a deployment rather than against a config: create the account that can sign in and reset its password, produce and settle the secrets the environment needs, and upgrade the binary in place.

These commands act on a deployment directly, with no running server: create an admin, reset a password, generate secrets, update the binary.

```bash
sovrium admin create me@example.com
sovrium secret generate auth >> .env
sovrium update
```

## `sovrium admin create`

```text
Usage: sovrium admin create <email> [config] [options]
```

```bash
sovrium admin create me@example.com                             # prompt for the password
sovrium admin create me@example.com --password 's3cret-pass'    # CI, provisioning scripts
printf '%s' "$ADMIN_PASSWORD" | sovrium admin create me@example.com --password-stdin
sovrium admin create me@example.com app.yaml                    # resolve auth from a config
sovrium admin create me@example.com --name 'Ines Moreau'        # set the display name
```

The password is prompted for, hidden, unless you pass an option. In scripts prefer `--password-stdin`: a `--password` value shows in the process list. Auth comes from the config path after the email, else `APP_SCHEMA`, else a built-in default, so no config file is needed. Migrations run first.

The display name is `--name`, else `AUTH_ADMIN_NAME`, else `Administrator`. An existing account is left unchanged, name included.

:::details When `admin create` refuses or warns

Each refusal exits 1 before anything is created.

- **No TTY and no password option.** Pass `--password-stdin` or `--password`.
- **An empty input, or both password options.**
- **A `--name` that is empty or only spaces**, usually an unset shell variable.
- **A `--config` flag.** Pass the config path as a positional argument.
- **A config with no `auth` block.** Add one.
- **A breached password** with `rejectBreachedPasswords` on is accepted, with a warning on stderr: "This password has appeared in a data breach. Choose another one and run `sovrium admin reset-password`."

:::

## `sovrium admin reset-password`

```text
Usage: sovrium admin reset-password <email> [config]
```

```bash
sovrium admin reset-password admin@localhost.sovrium app.yaml
```

```json
{ "email": "admin@localhost.sovrium", "password": "q3V…" }
```

The new password is random, at least 24 characters, and printed once as one JSON line. Only its hash is stored, so keep it. Every session of that account is signed out. An account with no password, such as one using another provider, gets one. An address with no account exits 1 and creates nothing.

## `sovrium secret generate`

```text
Usage: sovrium secret generate [scope]
```

```bash
sovrium secret generate  # AUTH_SECRET, SOVRIUM_ENCRYPTION_KEY, SIGNATURE_OTP_SECRET
sovrium secret generate auth >> .env         # append just AUTH_SECRET
sovrium secret generate encryption           # the encryption key only
sovrium secret generate signatures >> .env   # the signing-code secret only
```

Each secret is 256 bits as 64 hex characters, printed as a `.env` line on stdout; notes go to stderr. Nothing is written to disk. `scope` is `auth`, `encryption`, `signatures` or `all` (the default).

You need not set the first two: the encryption key is generated in the data directory on first start, and `AUTH_SECRET` is derived from it. `SIGNATURE_OTP_SECRET` is needed once a signing flow declares `verify`; without it the server refuses to start and names this command.

## `sovrium secret adopt`

```bash
export SOVRIUM_ENCRYPTION_KEY=<the key currently in use>
sovrium secret adopt
```

```text
Encryption key adopted — written to /srv/app/.sovrium/encryption-key (mode 0600)
```

This writes the key from `SOVRIUM_ENCRYPTION_KEY` into `<data dir>/encryption-key`. Run it before you stop supplying the variable, or the next start generates a new key and orphans every stored credential. Running it again with the same key exits 0, so a deploy script can run it on every release.

Back up the file: it is then the only copy of the key. Losing it makes stored connection tokens unreadable, and users must reconnect.

:::details When `secret adopt` refuses

- **No key in the environment.** It names the variable. Nothing is written.
- **A different key is already stored.** The file is untouched. To keep the stored key, unset the variable. If the environment holds the key your data was encrypted with, delete the file first.

:::

## `sovrium update`

```text
Usage: sovrium update [--insecure-skip-checksum]
```

It detects how Sovrium was installed:

- **binary**: self-replaces from GitHub Releases.
- **homebrew**: delegates to `brew upgrade sovrium/tap/sovrium`.
- **scoop**: delegates to `scoop update sovrium`.
- **docker**: prints the `docker pull` instruction.
- **desktop**: declines, and points at the app that owns it.

A self-replace checks the release's sha256 and its Ed25519 signature against the release keys in the binary you run. The new binary is swapped in with one rename, so an update completes or changes nothing.

Homebrew and Scoop are recognised by the binary's path (`Cellar/sovrium/`, `apps/sovrium/`). The official image sets `SOVRIUM_INSTALL_METHOD=docker`; set it too if you copy the binary into your own image. `SOVRIUM_INSTALL_METHOD` overrides detection with one of the five names.

A raw Windows binary, from `install.ps1` or the release zip, updates in place. The running `sovrium.exe` becomes `sovrium.exe.old`, the new one takes its path, and a later run deletes the `.old` file.

| Variable       | Default | Description                                                                                        |
| -------------- | ------- | -------------------------------------------------------------------------------------------------- |
| `GH_TOKEN`     | unset   | A GitHub token sent to the releases API by `sovrium update`, so the anonymous rate limit is lifted |
| `GITHUB_TOKEN` | unset   | The same, read when `GH_TOKEN` is unset                                                            |

GitHub allows 60 anonymous API requests an hour per address. A token lifts that and goes to the releases API only.

:::details When `update` stops without replacing anything

Each case exits 1 and leaves the installed binary as it was.

- **The checksum cannot be fetched, read, or does not match**, or **the signature is missing, unreadable, over other bytes, or by an untrusted key.** Run it again; if it keeps failing, report it to security@sovrium.com rather than installing by hand. `--insecure-skip-checksum` skips both checks, announced; use it only when you verified the archive another way.
- **The download stalls** for 30 seconds.
- **The binary's directory is not writable**, typically after a `sudo` install. Run it as the owner, or reinstall into a directory you own.
- **The anonymous API quota is spent.** It first falls back to the `releases/latest/download/…` redirect. If that fails: `GitHub API rate limit reached, resets at HH:MM`. Set `GH_TOKEN`.
- **A proxy or captive portal answers.** `The GitHub releases API answered HTTP 200 with an unreadable reply (content type text/html; charset=utf-8). Nothing was replaced.` Check the proxy or sign in to the network. `Could not reach the GitHub releases API` means no answer at all.

:::

### Inside the Sovrium app

The desktop app updates its engine itself, so `sovrium update` steps aside and exits 0:

```console
$ sovrium update
Sovrium is running inside the Sovrium app, which keeps it up to date for you.

Nothing was changed. To update, open the Sovrium app and use its own
update check — it replaces the app and this engine together, so the two
never end up on different versions.
```

It downloads and changes nothing, and the background "a newer version is available" notice stays silent.
