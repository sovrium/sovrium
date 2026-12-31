# Editor Setup

> Point an editor at the JSON Schema and a config file gets autocomplete, hover documentation and errors underlined as you type: the structural checks the validator runs, without a terminal.

Use when the person asks: "set up autocomplete for my config in VS Code", "my editor does not know the Sovrium keys", "underline mistakes as I type", "the editor shows errors in my tables file".

## Operation

No operation ships for this yet: edit the config below. Declare the schema in the config's first line; any editor with a YAML language server picks it up, and a teammate who clones the repository gets it with no settings.

## Config

```yaml
# yaml-language-server: $schema=https://sovrium.com/schema/app.json
name: riverside-studio
```

To work offline or pin the version you deploy, run `sovrium schema --output app.schema.json`, commit the file, and write `$schema=./app.schema.json` instead.

## Constraints on VS Code

- JSON files work natively. YAML files need the YAML extension (`redhat.vscode-yaml`).
- When several files in a workspace share the schema, map it in settings instead: `"yaml.schemas": { "https://sovrium.com/schema/app.json": ["app.yaml", "*.sovrium.yaml"] }` and `"json.schemas": [{ "fileMatch": ["app.json", "*.sovrium.json"], "url": "https://sovrium.com/schema/app.json" }]`.
- JetBrains IDEs (IntelliJ IDEA, WebStorm and their siblings) need no plugin, for YAML and JSON alike: **Settings → Languages & Frameworks → Schemas and DTDs → JSON Schema Mappings**, add a mapping with the schema URL or a generated file, and set the file pattern to your config.

## Constraints on partials and staleness

- A file pulled in with `$ref` holds one top-level key's value, such as the `tables` array. `sovrium schema --output schemas/app.json` also writes `schemas/app/<key>.json`: point the partial at its key's file, from its own folder: `config/tables.yaml` opens with `# yaml-language-server: $schema=../schemas/app/tables.json`.
- The per-key files reference `schemas/app/_defs.json` by relative path. Keep the `schemas/` folder together.
- A partial holding a single element, such as one table out of the array, matches none of the per-key schemas.
- Regenerate a committed schema after every upgrade: a stale schema underlines valid keys.
- The editor checks structure (a misspelled property, a wrong type, an unknown enum member), never across files: an automation naming a missing table or a `$ref` to a missing file. Run `sovrium validate` for that, in CI too.
- A TypeScript config needs no schema mapping: `sovrium types` gives the editor the same checks through the type system.

## Prove it live

Misspell `name` as `nmae` in the config: the editor underlines it as an unknown property, and `sovrium validate` refuses the same key.
