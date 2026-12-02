# Editor Setup

> Pointing an editor at the JSON Schema gives a config file autocomplete, hover documentation and errors underlined as you type: the same structural checks the validator runs, minus the trip to a terminal.

Declare the schema in the first line of your config, and any editor with a YAML language server picks it up.

```yaml
# yaml-language-server: $schema=https://sovrium.com/schema/app.json
name: my-app
```

## VS Code

JSON files work natively. YAML files need the YAML extension (`redhat.vscode-yaml`).

### Declaring the schema in the file

The comment above travels with the config, so a teammate who clones the repository gets it with no settings. To work offline, or to pin the version you deploy, point it at a generated file:

```yaml
# yaml-language-server: $schema=./app.schema.json
name: my-app
```

Generate that file with `sovrium schema --output app.schema.json` and commit it. Regenerate it after every upgrade: a stale schema underlines valid keys.

### Mapping it in settings

Use settings when several files in a workspace share the schema.

```json
{
  "yaml.schemas": {
    "https://sovrium.com/schema/app.json": ["app.yaml", "*.sovrium.yaml"]
  },
  "json.schemas": [
    {
      "fileMatch": ["app.json", "*.sovrium.json"],
      "url": "https://sovrium.com/schema/app.json"
    }
  ]
}
```

### A partial file holding one section

A file pulled in with `$ref` holds one top-level key's value, such as the `tables` array. `sovrium schema --output schemas/app.json` also writes `schemas/app/<key>.json`, one schema per top-level key. Point the partial at the one for its key:

```yaml
# yaml-language-server: $schema=./schemas/app/tables.json
- id: 1
  name: companies
  fields:
    - { id: 1, name: name, type: single-line-text }
```

:::details When a partial still shows errors

- **The per-key files reference `schemas/app/_defs.json`** by relative path. Keep the `schemas/` folder together.
- **A partial holding a single element**, such as one table out of the array, matches none of the per-key schemas.

:::

## JetBrains IDEs

IntelliJ IDEA, WebStorm and their siblings map JSON Schemas with no plugin, for YAML and JSON alike. Open **Settings → Languages & Frameworks → Schemas and DTDs → JSON Schema Mappings**, add a mapping with the schema URL or a generated file, and set the file pattern to your config.

## What the schema cannot catch

The editor checks structure: a misspelled property, a wrong type, an unknown enum member. It cannot check across files, such as an automation naming a missing table or a `$ref` to a missing file. Run `sovrium validate` for that, in CI too.

A TypeScript config needs no schema mapping: `sovrium types` gives the editor the same checks through the type system.
