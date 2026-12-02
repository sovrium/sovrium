# Instance Actions

> Supervise other Sovrium apps running on the same machine from an ordinary automation: read their state and what they hold, read how much room the machine has left, start and suspend them, apply a signed release, roll it back, probe them, read their logs, back them up, restore them, seed them, and install the engine each one runs on.

The `instance` family drives other Sovrium apps on the same machine, each running as `sovrium-app@<slug>.service`. A supervising app reads the desired state on a schedule and applies what changed.

```yaml
automations:
  - name: reconcile-crm
    trigger:
      type: cron
      expression: '*/30 * * * * *'
    actions:
      - name: crmState
        type: instance
        operator: status
        props:
          slug: crm
      - name: probe
        type: instance
        operator: health
        props:
          slug: crm
```

<!-- sovrium:options InstanceActionSchema -->

## Switching it on

The family is off unless the operator sets `SOVRIUM_HOST_ACTIONS=1`.

| Variable                       | Meaning                                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_HOST_ACTIONS`         | `1` or `true` enables the family. Unset or empty, every instance action fails and the app refuses to boot |
| `SOVRIUM_INSTANCES_DIR`        | Directory holding one folder per supervised app: its releases, `current`, `env` and `status.json`         |
| `SOVRIUM_BUNDLE_PUBLIC_KEYS`   | The keys a release must be signed with, as `<id>:<base64>[,…]` (32 raw Ed25519 bytes each)                |
| `SOVRIUM_SYSTEMCTL_PATH`       | The `systemctl` to run. Default: `systemctl` on the `PATH`                                                |
| `SOVRIUM_JOURNALCTL_PATH`      | The `journalctl` to run. Default: `journalctl` on the `PATH`                                              |
| `SOVRIUM_ENGINES_DIR`          | The engine store, one `<version>/sovrium` per release an app runs on. Default: `/var/lib/sovrium/engines` |
| `SOVRIUM_UPDATE_DOWNLOAD_HOST` | Host `engineInstall` downloads releases from, as `sovrium update` does. Default: `github.com`             |

:::details When an instance action or the app is refused

- Without the switch, every instance action fails, and an app declaring one refuses to start: _instance/\* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps_.
- A `SOVRIUM_HOST_ACTIONS` other than `1`, `true` or empty, or a malformed `SOVRIUM_BUNDLE_PUBLIC_KEYS` entry, refuses the boot.
- With the switch on, an app that can run `code/runTypescript` (a step, a template, or an agent's tool) refuses to start. Keep the supervising app free of code.
- No instance action can be offered to an AI client: it is never an agent tool, and an action template or a manual automation carrying `aiAccess` that reaches one, directly or through another template or a called automation, is refused when the config is read. Keep the step where only a person or a schedule starts it. An automation started by a record event on a table an AI client can write (its aiAccess offers a write, an agent's tools write it, or a tree offered to AI clients writes it) cannot reach one either. Nor can an `automation-failure` automation watching a run an AI client can start: one naming such an automation, or watching every run while anything is offered to AI clients.
- `slug` is 2 to 28 lowercase letters, digits and `-`, never `engines`. A slug mixing text and a template (`app-{{x}}`) is refused; a whole template is checked before anything runs.

:::

## Start, stop and status

Each operator runs one `systemctl` or `journalctl` command on the app's units, and nothing else:

| Operator        | What it runs                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`        | `systemctl show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@<slug>.service`                                  |
| `start`         | `systemctl start sovrium-app@<slug>.socket`: the first request wakes the app                                                                                                    |
| `stop`          | `systemctl stop sovrium-app@<slug>.socket sovrium-proxy@<slug>.service sovrium-app@<slug>.service`                                                                              |
| `restart`       | `systemctl stop sovrium-app@<slug>.socket sovrium-proxy@<slug>.service sovrium-app@<slug>.service`, then `systemctl start sovrium-app@<slug>.socket sovrium-app@<slug>.service` |
| `remove`        | as `stop`, then with `purge: true` deletes the app's folder under `SOVRIUM_INSTANCES_DIR`                                                                                       |
| `logs`          | `journalctl -u sovrium-<unit>@<slug>.service --no-pager -n <lines>` (plus `--since=` when given); `<unit>` is `app` unless the step names another                               |
| `backup`        | `systemctl start sovrium-backup@<slug>.service`, then stores the archive it leaves                                                                                              |
| `restore`       | `stop`, then `systemctl start sovrium-restore@<slug>.service`, then `start`                                                                                                     |
| `seed`          | `systemctl start sovrium-seed@<slug>.service`, then returns the report it leaves                                                                                                |
| `usage`         | `systemctl start sovrium-usage@<slug>.service`, then returns the report it leaves                                                                                               |
| `hostResources` | nothing: it reads the machine's disks, memory and CPUs ([Host Resources](/en/docs/automation-instance-host-resources))                                                          |

`stop` stops the socket first, so a request cannot wake the app. `status` reads `active` (`active`, `inactive`, `failed`, `activating`, `deactivating`, `unknown`), `mainPid`, `memoryBytes`, `unitResult`, `execMainStatus` and `invocationId`.

:::details When a restart or a command fails

- A command the host refuses fails the step, naming the unit and the refusal.
- A restart waits up to 150 seconds for systemd. If the start fails after the stop, the step says the app was stopped and could not start; its socket still listens, so the next request tries again.

:::

## Probing and reading logs

`health` asks `GET /api/health` on the app's loopback port, retrying until it answers or the operator's `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (10 seconds) runs out. An app that does not answer is a successful step with `ok: false`, carrying the `journal` of its current run.

```yaml
- name: lastErrors
  type: instance
  operator: logs
  props: { slug: crm, unit: seed, lines: 200, since: '2026-11-27T08:00:00Z' }
```

| `unit`          | Journal read                     |
| --------------- | -------------------------------- |
| `app` (default) | `sovrium-app@<slug>.service`     |
| `seed`          | `sovrium-seed@<slug>.service`    |
| `backup`        | `sovrium-backup@<slug>.service`  |
| `restore`       | `sovrium-restore@<slug>.service` |
| `proxy`         | `sovrium-proxy@<slug>.service`   |

:::details What logs show and to whom

- `lines` defaults to 100, at most 1,000. `unit` is one of the five words above, written as is; a template is refused.
- A probe never wakes a suspended app: it reads `ok: false`.
- `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` takes 100 to 60000 milliseconds. A value outside that range refuses the boot, naming the variable.
- `journal` and `lines` are shown only to admins. Copied by a later step into a message, they read `***` for anyone else.
- `logs` reads the newest lines, not one run: pass `since` to leave an earlier run out.
- Reading a probe's journal from the release time needs systemd 255 or later. At most 16 KiB of lines are kept.

:::

## Backup and restore

`backup` runs `sovrium backup` as the app and stores the archive at `destination.objectKey`; the app keeps running. `restore` stops the app, restores the archive at `source.objectKey`, and starts it again.

```yaml
- {
    name: save,
    type: instance,
    operator: backup,
    props: { slug: crm, destination: { objectKey: backups/crm.tar.gz } },
  }
```

:::details When a backup or restore is refused

- If the restore unit fails, the app stays stopped, so a half-restored app is never served.
- An archive over 1 GiB fails before the app is stopped.
- In a run someone started by hand, an `objectKey` she may not read, or a `destination` already holding a file the run did not write, fails with `Resource not found`.

:::

## Seeding and usage

`seed` loads the `seed/` folder the app's release carries, as the app, and returns a report per table. `usage` reports the bytes the app's database and stored files hold.

```yaml
- name: seeded
  type: instance
  operator: seed
  props:
    slug: '{{loop.item.app}}'
    mode: '{{loop.item.mode}}'
    tables: '{{loop.item.tables}}'
    dryRun: '{{loop.item.dryRun}}'
```

`mode` is `if-empty` (default), `upsert` or `replace`. `dryRun: true` reports the plan and writes nothing. No table webhook or record automation fires.

:::details Before a seed or a usage run

- A release with no `seed/` folder fails the step. Take a `backup` before a `replace`.
- The report is kept in the run history; an invitation it issues shows its email, never its link.
- `usage` runs a unit and reads a database: schedule it hourly or daily, not on every reconcile tick. A figure it cannot measure is `null`, listed in `unmeasured`.

:::

Applying a signed release, rolling back and installing engines are in **Releases & Engines**.
