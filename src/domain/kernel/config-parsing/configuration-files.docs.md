# Config Files: YAML and JSON

> An app is one configuration object, written as a YAML or JSON file: the extension decides the format, and a command looks for the file in a fixed order.

Use when the person asks: "where does my app's config live?", "can I write it in JSON instead?", "it says no configuration provided", "run the app from another folder".

## Operation

The command reads the file you name, or finds one:

```bash
sovrium start app.yaml   # or app.json, app.ts
```

## Config

YAML takes comments and suits hand-editing; JSON suits a config another program generates. Both give the same object:

```yaml
name: todo-list
version: 1.0.0
description: A simple todo list
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: done, type: checkbox, default: false }
```

The same in JSON: `{ "name": "todo-list", "tables": [{ "name": "tasks", "fields": [{ "name": "title", "type": "single-line-text" }] }] }`.

## Constraints on the format

- The extension decides the parser, never the content: `.yaml` and `.yml` are YAML, `.json` is JSON, `.ts` and `.mts` are imported as modules.
- Any other extension is refused: `Error: Unsupported file format. Supported: .json, .yaml, .yml, .ts`.
- A tab in YAML indentation is a parse error, with a line pointing at it. Indent with spaces.
- `sovrium validate` lists every problem in one run, each under the file it lives in. In a config split with `$ref`, the heading is the partial's path from the root config's folder (`config/pages/home.yaml`). A config passed inline through `APP_SCHEMA` has no file, so its problems have no heading.
- For editor completion in a partial, `sovrium schema --output schemas/app.json` writes one schema per top-level key: see **Multi-File Configs with $ref**.

## Constraints on where a command looks

The first source that answers wins:

1. The path argument: `sovrium start app.yaml`.
2. `APP_SCHEMA_FILE`: a path, for configs too large to pass inline.
3. `APP_SCHEMA`: inline JSON, inline YAML, or an `http(s)` URL.
4. Auto-discovery: `app.yaml`, then `app.yml`, then `app.ts`. It prints one line naming the file it found.
5. Nothing: `Error: No configuration provided`.

- A path argument always beats the environment, so a local run overrides a container's `APP_SCHEMA` without unsetting it.
- Auto-discovery reads the current folder only, never a parent. Run the command from the config's folder, or name the file. An unpacked bundle's `project/app.json` is the one exception.
- `SOVRIUM_CONFIG_FILE` replaces the probe: the named file is used, with no fallback to `app.yaml`.

## Prove it live

`sovrium validate` with no argument, run in the config's folder, prints the file it found, then `Valid configuration: todo-list`.
