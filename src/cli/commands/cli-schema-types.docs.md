# Schema, Validate and Types

> Check a config before shipping it with `sovrium validate`, print its JSON Schema for an editor with `sovrium schema`, and write the types a TypeScript config needs with `sovrium types`.

Use when the person asks: "check my config for mistakes", "is my app file valid?", "get autocomplete in my editor", "write my app in TypeScript".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium validate app.yaml
Valid configuration: riverside-studio
$ sovrium schema --output app.schema.json
$ sovrium types --output ./config
```

## `sovrium validate`

`Usage: sovrium validate <config>`. It decodes a `.json`, `.yaml`, `.yml` or `.ts` config, `$ref` files included, with the same decoder the server runs at boot. It prints `Valid configuration: <name>` and exits 0, or a tree of errors and exits 1.

## `sovrium schema`

It prints the self-contained JSON Schema (Draft 2020-12) of the app config. With `--output <dir>/<name>.json` it also writes `<name>.index.json` and one schema per top-level key under `<name>/`, sharing `<name>/_defs.json`. Point a one-section partial such as `tables.yaml` at its key's file.

## `sovrium types`

It writes the TypeScript authoring surface, so `app.ts` needs no `package.json` or install. Import types only:

```ts
import type { AppConfig } from 'sovrium'

export default { name: 'my-app' } satisfies AppConfig
```

## Constraints

- `sovrium.d.ts` is rewritten every run, so re-run `sovrium types` after upgrading.
- `tsconfig.json` is written only when absent; keep `sovrium.d.ts` in its program.

## Prove it live

`sovrium validate app.yaml` exits 0 and prints `Valid configuration:` with the app's name.
