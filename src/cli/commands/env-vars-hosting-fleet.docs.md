# Environment Variables: Supervising Other Apps

> Let a fleet agent app supervise other Sovrium apps on its host, and let an app reset its own data from an automation.

Use when the person asks: "manage my other Sovrium apps from one app", "deploy signed releases to my servers", "reset the demo every night", "which Sovrium versions are installed".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_HOST_ACTIONS=1
SOVRIUM_INSTANCES_DIR=/srv/sovrium/apps
SOVRIUM_BUNDLE_PUBLIC_KEYS=release-2026:<base64 Ed25519 public key>
```

## Constraints on supervising

A fleet agent app supervises other apps' systemd units through the `instance` actions (see **Instance Actions**). Set these only on a host dedicated to supervising; other apps leave them unset.

- `SOVRIUM_HOST_ACTIONS` (default unset, off): `1` or `true` enables the `instance` actions. With it set, an app that can run `code/runTypescript` refuses to boot.
- `SOVRIUM_INSTANCES_DIR`: the directory holding one folder per supervised app: its releases, `current`, `env` and `status.json`.
- `SOVRIUM_BUNDLE_PUBLIC_KEYS`: `<id>:<base64>[,…]`, the Ed25519 public keys a release must be signed with, also read by `crypto/verify` `keyId`.
- `SOVRIUM_SYSTEMCTL_PATH` (default `systemctl`): the `systemctl` binary the actions run. `SOVRIUM_JOURNALCTL_PATH` (default `journalctl`): the `journalctl` binary `instance/logs` runs.
- `SOVRIUM_ENGINES_DIR` (default `/var/lib/sovrium/engines`): the engine store, one `<version>/sovrium` per Sovrium release a supervised app runs on.
- `SOVRIUM_UPDATE_DOWNLOAD_HOST` (default `github.com`): the host Sovrium releases are downloaded from, by `instance/engineInstall` and `sovrium update`, reached over HTTPS.
- `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (default `10000`, 100 to 60000): how long `instance/health` waits for an app to answer, in milliseconds; another value refuses the boot.

## Constraints on an app that resets itself

- `SOVRIUM_SELF_SEED` (default unset, off): switches on the `app/seed` automation action. `reset` allows every mode; any other value allows `if-empty` and `upsert` only.
- Unset, an automation holding the step is not scheduled, and is named once at boot. A template shipping a nightly reset cannot wipe an app built from it unless the host allows it. See **App Actions**.

## Prove it live

With `SOVRIUM_HOST_ACTIONS=1`, an automation running `instance/health` on a supervised app records its answer in the run history; without it, the boot names the refused actions.
