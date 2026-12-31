# Inside a Bundle

> Read a bundle's manifest, compare two bundles, and run an unpacked bundle as it is.

Use when the person asks: "are these two archives the same app?", "which Sovrium version does this bundle need?", "does the bundle carry demo data?", "run the bundle without unpacking it into a project".

## Operation

A bundle is an ordinary `.tar.gz`, written by `sovrium bundle` (**Bundle an App**, [bundle](/en/docs/bundle)):

```bash
tar -xzf dist/crm.tar.gz -C /srv/crm
sovrium validate /srv/crm/project/app.json   # re-check it
sovrium start /srv/crm/project/app.json      # serves /srv/crm/public/
sovrium seed /srv/crm/project/app.json       # reads /srv/crm/seed/
```

## The manifest

`manifest.json` lists every other entry:

```json
{
  "format": "sovrium-bundle",
  "formatVersion": 1,
  "engine": { "minVersion": "0.32.0" },
  "app": { "name": "@atelier/crm", "slug": "atelier-crm" },
  "configHash": "a3f1c2…",
  "createdAt": "2026-10-08T09:15:00.000Z",
  "entries": [{ "path": "project/app.json", "sha256": "a3f1c2…", "size": 2048 }],
  "containsDemoData": true
}
```

## Constraints

- `containsDemoData` is `true` when the archive carries `seed/` files, and absent otherwise.
- `configHash` is the sha256 of `project/app.json`, so two bundles of the same resolved config compare equal.
- A host older than `engine.minVersion` should refuse the bundle.
- An app that receives deployments checks an upload with the `validateBundle` step: **Checking an Uploaded Bundle** ([bundle-validate](/en/docs/bundle-validate)).

## Prove it live

`sha256sum project/app.json` in the unpacked folder prints the manifest's `configHash`.
