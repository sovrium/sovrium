# Releases & Engines

> Apply a signed release of a supervised app, roll it back, and install or prune the Sovrium engines each release runs on.

Use when the person asks: "deploy the new version of the CRM app", "roll the shop back to the previous release", "install engine 0.50.0 on this machine", "clean up the engines nobody uses".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: deploy-crm
    trigger: { type: manual, requiredRole: admin }
    actions:
      - { name: engine, type: instance, operator: engineInstall, props: { version: 0.50.0 } }
      - name: release
        type: instance
        operator: apply # writes the release from a `sovrium bundle` archive, restarts the app
        props:
          slug: crm
          bundle: { objectKey: '{{trigger.data.objectKey}}' } # or { base64 }
          signature: { keyId: cloud-2026, algorithm: ed25519, value: '{{trigger.data.signature}}' }
          revision: '{{trigger.data.revision}}'
          env: { CRM_REGION: eu-west } # required: the app's environment
          engine: { version: 0.50.0 }
      - { name: prune, type: instance, operator: enginePrune, props: { keep: [] } }
```

`{ operator: rollback, props: { slug: crm } }` restarts the app on its previous release; twice returns to where it started. The family is off until the operator sets `SOVRIUM_HOST_ACTIONS=1`: **Instance Actions**.

## Constraints on a release

- Applying the revision already current answers `applied: false` and restarts nothing, so a reconcile loop can call it on every tick.
- `signature.value` must be an Ed25519 signature of the bundle's `manifest.json` under the key `keyId` names in `SOVRIUM_BUNDLE_PUBLIC_KEYS`, and every file must match the manifest.
- A bundle over 100 MiB stored, or 256 MiB unpacked, or an entry named `.engine`, is refused. Nothing is written.
- `revision` is 1 to 64 letters, digits, `.`, `_` and `-`, not starting with `.` or `-`. `env` names are `UPPER_SNAKE_CASE`; a value with a line break is refused.
- In a run someone started by hand, an `objectKey` she may not read fails with `Resource not found`.

## Constraints on engines

- Each release links its engine, so an app changes engine only when redeployed. `engineInstall` fills the store (`SOVRIUM_ENGINES_DIR`). Without `engine`, `apply` links the engine running the step.
- `apply` adds `engine` and `engineRaised` to its output, `true` when the new engine is newer than the current release's. A newer engine may migrate the database forward on first start, and migrations never run backwards: take a `backup` first, and if the app then fails its health probe, `rollback` and `restore` that backup together.
- `version` is `<major>.<minor>.<patch>`: no pre-release, no `latest`.
- The download must match its published sha256, carry a signature from a key built into the running engine, and report exactly `version`. Any failure installs nothing. `SOVRIUM_UPDATE_DOWNLOAD_HOST` may point at a mirror: a mirror can withhold a release, never substitute one.
- `apply` with an `engine` not in the store fails, naming the version. Re-applying the current revision with another engine is refused: give it a new revision.
- `enginePrune` removes every engine no current or previous release links and `keep` does not list.

## Prove it live

The run history of `deploy-crm` shows `release` with `applied: true` and `engineRaised`; a `health` step on `crm` then answers `ok: true`.
