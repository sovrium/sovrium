# Config Files: YAML and JSON

> An app is one configuration object. This is how to write it as a YAML or JSON file, how the format is decided, and where a command looks for it.

Write your app's config as YAML or JSON; both give the same object. YAML takes comments and suits hand-editing. JSON suits a config another program generates.

```yaml
name: my-app
version: 1.0.0
description: A simple todo list

tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: done, type: checkbox, default: false }
```

```json
{
  "name": "my-app",
  "version": "1.0.0",
  "description": "A simple todo list",
  "tables": [
    {
      "id": 1,
      "name": "tasks",
      "fields": [
        { "id": 1, "name": "title", "type": "single-line-text", "required": true },
        { "id": 2, "name": "done", "type": "checkbox", "default": false }
      ]
    }
  ]
}
```

Run either with `sovrium start app.yaml` or `sovrium start app.json`.

## The format comes from the extension

`.yaml` and `.yml` are read as YAML, `.json` as JSON, and `.ts` or `.mts` are imported as modules. The content never changes which parser reads a file.

:::details When a file is refused before it is read

Any other extension is refused:

```text
Error: Unsupported file format. Supported: .json, .yaml, .yml, .ts
```

A tab in YAML indentation is a parse error, with a line pointing at it. Indent with spaces.

:::

## Which file a problem is in

`sovrium validate` lists every problem in one run, each under the file it lives in. In a config split with `$ref`, the heading is the partial's path from the root config's folder (`config/pages/home.yaml`). A config passed inline through `APP_SCHEMA` has no file, so its problems have no heading.

For editor completion in a partial, `sovrium schema --output schemas/app.json` writes one schema per top-level key; see **Multi-File Configs with `$ref`**.

## Where a command looks

The first source that answers wins.

| Order | Source            | Form                                          |
| ----- | ----------------- | --------------------------------------------- |
| 1     | The path argument | `sovrium start app.yaml`                      |
| 2     | `APP_SCHEMA_FILE` | A path, for configs too large to pass inline  |
| 3     | `APP_SCHEMA`      | Inline JSON, inline YAML, or an `http(s)` URL |
| 4     | Auto-discovery    | `app.yaml`, then `app.yml`, then `app.ts`     |
| 5     | Nothing           | `Error: No configuration provided`            |

A path argument always beats the environment, so a local run can override a container's `APP_SCHEMA` without unsetting it. Auto-discovery prints one line naming the file it found.

:::details When auto-discovery does not find your file

- It reads the current folder only, never a parent. Run the command from the config's folder, or name the file. An unpacked bundle's `project/app.json` is the one exception.
- `SOVRIUM_CONFIG_FILE` replaces the probe: the named file is used, with no fallback to `app.yaml`.

:::
