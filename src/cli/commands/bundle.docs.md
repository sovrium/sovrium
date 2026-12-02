# Bundle an App

> Package an app for deployment with `sovrium bundle`: one archive holding the config resolved and validated into JSON, the static files, the seed data and the files its pages read, with every entry checksummed.

`sovrium bundle` resolves your TypeScript and `$ref` files once, on your machine, and writes one checksummed `.tar.gz` a host can verify before trusting it.

## `sovrium bundle`

```text
Usage: sovrium bundle [config] [options]
```

```bash
sovrium bundle                                  # app.ts, app.yaml… in the current directory
sovrium bundle app.ts --output dist/crm.tar.gz
```

```console
$ sovrium bundle app.ts --output dist/crm.tar.gz
Bundle written to dist/crm.tar.gz (6 files, 41 KB).
```

Without `--output`, the archive is `sovrium-bundle-<app>-<YYYYMMDD>-<HHMMSS>.tar.gz` in the current directory, with the app name made URL-safe (`@atelier/crm` becomes `atelier-crm`). The config is validated first, as `sovrium validate` does; an invalid one prints the report, exits 1 and writes nothing.

### What the archive holds

| Entry               | Holds                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifest.json`     | The format, the engine version, the app's name and slug, the date, and every other entry with its size and sha256                                                                                |
| `project/app.json`  | The config **resolved**: every `$ref` inlined, a TypeScript config evaluated, written as JSON, never as code                                                                                     |
| `public/…`          | The static files `sovrium start` would serve, when the app has a `public/` directory                                                                                                             |
| `seed/…`            | The `seed/<table>.yaml` files, when the app has a `seed/` directory                                                                                                                              |
| `project/<path>`    | Each file the config declares under `assets`, at the path it declares, beside `project/app.json`                                                                                                 |
| `project/<path>`    | Each markdown file a page reads (the files a `contentDir` matches, the file a `markdown.file` names, and a page's `source.file` when it is a `.md` file) at its path from the config's directory |
| `project/CLAUDE.md` | The project's `CLAUDE.md`, the brief an AI reads first, when one sits beside the config                                                                                                          |
| `project/PROMPT.md` | The project's `PROMPT.md`, the first prompt to give that AI, when one sits beside the config                                                                                                     |

`project/app.json` is your config with references followed, not filled with defaults. `$env.NAME` references stay references, and `.env` is never included. `SOVRIUM_PUBLIC_DIR` picks another static directory, and `SOVRIUM_PUBLIC_DIR=none` leaves it out.

A `CLAUDE.md` and `PROMPT.md` beside the config make the bundle a starter: `sovrium init --from-bundle` puts them back at the project root.

Unpacked, a bundle runs as it is: `sovrium start <root>/project/app.json` serves `<root>/public/`, and `sovrium seed <root>/project/app.json` reads `<root>/seed/`. It is an ordinary `.tar.gz`, so `tar -xzf` opens it and `sovrium validate project/app.json` re-checks it.

:::details When the bundle stops, or warns

The bundle stops, names the file, and writes nothing when:

- **a `$ref` target is outside the config's directory**;
- **a declared asset is missing, outside the project, or inside `public/`**, or is named `app.json`;
- **a markdown path is absolute, leads outside the config's directory**, or would overwrite `project/app.json`.

It warns, carries nothing for that page, and still exits 0 when:

- **a `contentDir` directory does not exist yet**;
- **a `markdown.file` names a missing file**.

A file two pages read, or also declared as an asset, is carried once. A `source.file` that is not `.md` is neither carried nor checked. An engine older than 0.38 refuses a bundle that carries an asset.

:::

### The manifest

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

`containsDemoData` is `true` when the archive carries `seed/` files, and absent otherwise. `configHash` is the sha256 of `project/app.json`, so two bundles of the same resolved config compare equal. A host older than `engine.minVersion` should refuse the bundle.

### Checking a stored bundle

An app that receives deployments checks an uploaded archive with the `validateBundle` operator before applying it:

```yaml
automations:
  - name: check-upload
    trigger:
      type: webhook
      method: POST
    actions:
      - name: checkBundle
        type: sovrium
        operator: validateBundle
        props:
          objectKey: '{{trigger.data.objectKey}}'
```

It checks every file against the manifest's size and sha256, then validates the config as `validateConfig` does. The step exposes `valid`, `name`, `manifest` (`app`, `configHash`, `engineVersion`, `createdAt`) and `errors`.

:::details When `validateBundle` reports invalid, or fails

A bad bundle is a successful step with `valid: false`, and `errors` says why:

- an altered file: `project/app.json does not match its sha256`;
- a refused config, with its validation report;
- an object that is not a bundle archive;
- an archive that would unpack to more than 256 MiB.

The step fails when the key holds nothing, its size cannot be read, or the object is over 100 MiB. In a run started by hand, the starter must be allowed to download the key; otherwise it fails with `Resource not found`. A bundle stored with no catalog row is readable, and an admin starter reads every key.

:::
