# JSON Schema

> The config schema published as a standard JSON Schema document (Draft 2020-12): how to generate it, its split files, and which URL to point a pipeline at.

Use when the person asks: "give me the JSON Schema of the config", "validate the config in CI without the binary", "which schema URL should I use?", "my tool needs a schema file".

## Operation

`sovrium schema` prints the app config's JSON Schema, derived from the schema the server decodes with. It reads no config and no environment:

```bash
sovrium schema                            # to stdout
sovrium schema --output app.schema.json   # to a file, with its split companions
```

## Config

Pin the version you deploy in the config's first line, so a check runs against that schema and an upgrade stays a separate decision:

```yaml
# yaml-language-server: $schema=https://sovrium.com/schema/app-<version>.json
name: riverside-studio
```

Use the version `sovrium --version` prints. The latest schema, handy in development but able to break without warning, is `https://sovrium.com/schema/app.json`.

## Constraints

- Three artefacts describe the config: the JSON Schema from `sovrium schema` (editor autocomplete, CI validation), a TypeScript `.d.ts` from `sovrium types` (autocompletion in a TypeScript config), and the decoder itself in `sovrium validate` (checking a config before deploying it).
- Only `sovrium validate` also checks the rules between sections: see **Schema Overview**.
- Regenerate it in CI and diff the result to see when an upgrade changes the contract.

## Constraints on the split files

With `--output schemas/app.json`, three companions are written beside it:

- `schemas/app.index.json`: the same schema, each top-level key pointing at its own file.
- `schemas/app/<key>.json`: one top-level key's schema, for a `$ref` partial such as `tables.yaml`.
- `schemas/app/_defs.json`: the definitions the per-key files share.

They reference each other by relative path, so tools resolve them from disk. `app.json` itself matches what stdout prints, byte for byte.

## Prove it live

`sovrium schema --output schemas/app.json` writes `schemas/app.json`, `schemas/app.index.json`, `schemas/app/_defs.json` and one `schemas/app/<key>.json` per top-level key; `sovrium schema | diff - schemas/app.json` prints nothing.
