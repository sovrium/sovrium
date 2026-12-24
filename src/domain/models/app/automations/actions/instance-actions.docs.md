# Instance Actions

> Supervise other Sovrium apps on the same machine from an ordinary automation, behind an operator switch: the variables to set, and what is refused.

Use when the person asks: "check every 30 seconds that the CRM app is up", "let this app manage my other Sovrium apps", "the supervising app refuses to boot".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: reconcile-crm
    trigger: { type: cron, expression: '*/30 * * * * *' }
    actions:
      - { name: crmState, type: instance, operator: status, props: { slug: crm } }
      - { name: probe, type: instance, operator: health, props: { slug: crm } }
```

<!-- sovrium:options InstanceActionSchema -->

The `instance` family drives other Sovrium apps on the same machine, each running as `sovrium-app@<slug>.service`. A supervising app reads the desired state on a schedule and applies what changed. Its operators: **Start & Stop Apps**, **App Health & Logs**, **Backup, Restore & Seed**, **Releases & Engines**, **Host Resources**.

## Constraints on the operator's variables

- `SOVRIUM_HOST_ACTIONS`: `1` or `true` enables the family. Unset or empty, every instance action fails and the app refuses to boot.
- `SOVRIUM_INSTANCES_DIR`: the directory holding one folder per supervised app: its releases, `current`, `env` and `status.json`.
- `SOVRIUM_BUNDLE_PUBLIC_KEYS`: the keys a release must be signed with, as `<id>:<base64>[,…]` (32 raw Ed25519 bytes each).
- `SOVRIUM_SYSTEMCTL_PATH`: the `systemctl` to run. Default: `systemctl` on the `PATH`.
- `SOVRIUM_JOURNALCTL_PATH`: the `journalctl` to run. Default: `journalctl` on the `PATH`.
- `SOVRIUM_ENGINES_DIR`: the engine store, one `<version>/sovrium` per release an app runs on. Default: `/var/lib/sovrium/engines`.
- `SOVRIUM_UPDATE_DOWNLOAD_HOST`: the host `engineInstall` downloads releases from, as `sovrium update` does. Default: `github.com`.

## Constraints

- Without the switch, every instance action fails, and an app declaring one refuses to start: _instance/\* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps_.
- A `SOVRIUM_HOST_ACTIONS` other than `1`, `true` or empty, or a malformed `SOVRIUM_BUNDLE_PUBLIC_KEYS` entry, refuses the boot.
- With the switch on, an app that can run `code/runTypescript` (a step, a template, or an agent's tool) refuses to start. Keep the supervising app free of code.
- An instance action is never an agent tool. A manual automation holding one is started, by a person or by an AI client connected as that person, only by the accounts its trigger admits: keep its `permissions.trigger` to your operators.
- `slug` is 2 to 28 lowercase letters, digits and `-`, never `engines`. A slug mixing text and a template (`app-{{x}}`) is refused; a whole template is checked before anything runs.

## Prove it live

On the supervising host with `SOVRIUM_HOST_ACTIONS=1`, `sovrium validate` passes and the app boots; the run history of `reconcile-crm` shows `crmState` with `active: active` and `probe` with `ok: true`.
