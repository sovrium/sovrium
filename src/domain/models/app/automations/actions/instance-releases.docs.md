# Releases & Engines

> Apply a signed release of a supervised app, roll it back, and install or prune the Sovrium engines each release runs on.

`instance/apply` writes a new release of an app from a `sovrium bundle` archive, verifies its signature, and restarts the app on it.

```yaml
- name: release
  type: instance
  operator: apply
  props:
    slug: crm
    bundle:
      objectKey: '{{loop.item.objectKey}}'
    signature:
      keyId: cloud-2026
      algorithm: ed25519
      value: '{{loop.item.signature}}'
    revision: '{{loop.item.revision}}'
    env: '{{loop.item.env}}'
```

The bundle comes from storage (`objectKey`) or inline (`base64`). Applying the revision already current answers `applied: false` and restarts nothing, so a reconcile loop can call it on every tick.

:::details When a release is refused

- `signature.value` must be an Ed25519 signature of the bundle's `manifest.json` under the key `keyId` names in `SOVRIUM_BUNDLE_PUBLIC_KEYS`, and every file must match the manifest.
- A bundle over 100 MiB stored, or 256 MiB unpacked, or an entry named `.engine`, is refused. Nothing is written.
- `revision` is 1 to 64 letters, digits, `.`, `_` and `-`, not starting with `.` or `-`. Environment names are `UPPER_SNAKE_CASE`; a value with a line break is refused.
- In a run someone started by hand, an `objectKey` she may not read fails with `Resource not found`.

:::

## Rolling back

`rollback` restarts the app on its previous release; twice returns to where it started.

```yaml
- { name: undo, type: instance, operator: rollback, props: { slug: crm } }
```

## Each app on its own engine

Each release links its engine, so an app changes engine only when redeployed. `engineInstall` fills the store (`SOVRIUM_ENGINES_DIR`); `apply` names one with `engine: { version }`.

```yaml
- name: engine
  type: instance
  operator: engineInstall
  props:
    version: '{{loop.item.engineVersion}}'
```

Without `engine`, `apply` links the engine running the step. Its output adds `engine` and `engineRaised`, `true` when the new engine is newer than the current release's.

```yaml
- name: prune
  type: instance
  operator: enginePrune
  props:
    keep: []
```

`enginePrune` removes every engine no current or previous release links and `keep` does not list.

:::details Never go back to an older engine without the backup

- A newer engine may migrate the database forward on first start, and migrations never run backwards.
- When `apply` reports `engineRaised: true`, take a `backup` first. If the app then fails its health probe, `rollback` and `restore` that backup together.

:::

:::details When an engine install or apply is refused

- `version` is `<major>.<minor>.<patch>`: no pre-release, no `latest`.
- The download must match its published sha256, carry a signature from a key built into the running engine, and report exactly `version`. Any failure installs nothing.
- `SOVRIUM_UPDATE_DOWNLOAD_HOST` may point at a mirror: a mirror can withhold a release, never substitute one.
- `apply` with an `engine` not in the store fails, naming the version. Re-applying the current revision with another engine is refused: give it a new revision.

:::
