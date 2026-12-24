# Environment Variables: Project Folder and Supervisor

> Tell a supervisor (the desktop app, a systemd unit, a CI step) where the project lives, which config file to run and how to stop the server. Nothing about supervision belongs in the config, so a config runs unchanged in Docker, on a server and in CI.

Use when the person asks: "run my app from /srv/contact-book", "start this config file, not app.yaml", "stop the server when the launcher closes", "how was Sovrium installed?".

## Operation

No operation ships for this yet: edit the config below. The config is the environment of `sovrium start`, set by whatever launches it. All are optional; unset, paths resolve against the working directory.

## Config

```bash
SOVRIUM_PROJECT_DIR=/srv/contact-book SOVRIUM_DATA_DIR=/var/lib/contact-book sovrium start
```

## Variables

- `SOVRIUM_PROJECT_DIR` (unset: the working directory): the project root, where `start` and `build` look for a config, and the jail the whole config graph must stay inside.
- `SOVRIUM_CONFIG_FILE` (unset: `app.yaml`, then `app.yml`, then `app.ts`): the config file within that root, instead of probing for candidates; no fallback to `app.yaml`.
- `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE` (unset): `1` makes end-of-file on stdin stop the server gracefully, exactly as a signal does, and exit 0. Windows has no `SIGTERM`; `SIGINT` and `SIGTERM` still work.
- `SOVRIUM_INSTALL_METHOD` (detected): how Sovrium was installed. `desktop` hands updating to the app; `docker`, which the official image sets, prints the pull command; see **Admin & Maintenance**.

Sovrium resolves paths against `SOVRIUM_PROJECT_DIR` without changing its working directory. It only moves where a config is discovered: a path you pass, `APP_SCHEMA_FILE` and `APP_SCHEMA` still win.

## Constraints

- With `SOVRIUM_PROJECT_DIR` set, every `$ref` must stay inside it or in a folder the root config lists under `sharedFolders`. A path counts where it really lands, so a link that leads outside is outside. Unset, nothing is confined, so `sovrium start ../other/app.yaml` still reads its own `$ref` files.
- `SOVRIUM_CONFIG_FILE` outside the project directory is refused before any file is read: `Error: SOVRIUM_CONFIG_FILE resolves outside the project directory`. To run a config elsewhere, point `SOVRIUM_PROJECT_DIR` at its folder.
- A `$ref` outside the project directory is refused before the file is opened: `$ref resolves outside the project directory: /srv/shared/tables.yaml`, then `The project directory is /srv/app, and the whole config graph must stay inside it.`
- A config file in the project directory that really lies outside it, through a link, refused before it is read: `Config file resolves outside the project directory`. Replace the link with the file. A path you pass that is outside the project directory is read as before.
- Set `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE` only from a supervisor that keeps stdin open. Under `nohup`, systemd, CI or `&`, stdin is already closed and the server would stop at once.
- Where the database, key and uploads go: **Env Vars: Data Directory**. Failure reports and test switches: **Env Vars: Diagnostics**.

## Prove it live

`SOVRIUM_PROJECT_DIR=/srv/contact-book sovrium start` prints `Using app.yaml (auto-discovered)` for the root's config. With `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, closing stdin prints `[server] stdin closed` then `[server] stopped`.
