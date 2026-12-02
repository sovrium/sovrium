# Validation & Schema Generation

> Checking a config without starting anything, its `--json` report for programs, emitting the JSON Schema that describes every config, and exporting the design system for an agent.

`sovrium validate` checks a config without starting a server or opening a database. `sovrium schema` prints the JSON Schema of every config.

```bash
sovrium validate app.yaml
sovrium validate app.yaml || exit 1
```

## `sovrium validate <file>`

```text
Usage: sovrium validate <config>
```

It prints `Valid configuration: <name>` and exits 0, or the errors and exits 1. `validate`, `start` and `build` read your config through the same pipeline, so a config `validate` accepts is one `start` boots.

That includes files the boot reads, such as an agent's skill directories: a missing `SKILL.md`, or one without a `name` or `description`, is reported with the agent and the file.

### Every mistake, in one report

```console
$ sovrium validate app.yaml
Error: Validation failed.

3 problems

app.yaml
  Expected Auth Strategy, got {"type":"emailAndPasword"}
    at auth.strategies[0]
    Accepted variants: Email and Password Strategy, Magic Link Strategy, OAuth Strategy
  Missing key
    at ["tables"][0]["fields"][0]["name"]

pages/home.yaml
  Unknown property 'elemnt' on component type 'text'
    at pages[0].components[0]
    Did you mean 'element'?
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

- **A count** heads the list.
- **One heading per file**, as a path from the root config's directory, root first. Problems follow key order within a file.
- **One mistake, one problem**, reported against the shape you meant (the `type` you wrote, or the shape matching most of your keys).
- **At most 50 in prose**, then `and N more problems`. `--json` carries them all.

`sovrium start` and `sovrium build` print the same report under `Sovrium refused this configuration — nothing was started.` (or `built`), and exit 1.

### `--json`: the same verdict, for a program

```bash
sovrium validate app.yaml --json
```

The verdict comes as one JSON document on stdout, for an editor, a CI step, a supervisor or an AI. Notices such as `Using app.yaml (auto-discovered)` stay on stderr, and the exit code is unchanged.

```json
{
  "valid": false,
  "files": ["/srv/invoices/app.yaml", "/srv/invoices/config/pages.yaml"],
  "findings": [
    {
      "path": "pages[0].components[0]",
      "message": "Unknown property 'tag' on component type 'text'",
      "accepted": [
        "type",
        "children",
        "props",
        "content",
        "interactions",
        "responsive",
        "visibility",
        "i18n",
        "session",
        "element",
        "required"
      ],
      "sourceFile": "pages.yaml",
      "severity": "error"
    }
  ],
  "notices": []
}
```

| Field      | Meaning                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `valid`    | The verdict: the same one the exit code carries                                                                                           |
| `files`    | Every file the verdict covered: the root, plus each `$ref` partial or imported module. This is how a watcher learns which files to follow |
| `findings` | One entry per refusal; empty when the config is valid                                                                                     |
| `notices`  | Non-fatal messages. A notice never makes `valid` false and never changes the exit code, so a deploy gate cannot fail on a working config  |

A finding:

| Field        | Meaning                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`       | Dotted and indexed path from the config root, for every kind of refusal, a length, range or pattern check included. Empty only for a refusal belonging to the config as a whole           |
| `message`    | What is wrong, in one line. It names the position and the expected shape, and the offending value only where that value is a name (see below)                                             |
| `accepted`   | What may be written there instead, read off the schema, and **never elided**. For an unknown component `type` that is every legal type, in full. Absent when there are no alternatives    |
| `sourceFile` | The `$ref` partial the mistake lives in, present only for a split config. There, `path` names a position in the _resolved_ document, which exists in no file; this names the file to open |
| `severity`   | `"error"` on every finding. Every refusal `validate` reports is fatal; the field exists so a reader never has to infer that from the exit code of the whole run                           |

The running instance's status file and the `--watch` browser overlay use the same finding shape (see **Lifecycle Commands**).

:::details What `--json` leaves out

- **A config that cannot be read** (a missing file, an unsupported extension) prints an `Error:` line on stderr, exits 1, and gives no JSON document.
- **Your config's values.** A finding names a rejected value only when it was checked against a closed list published in `accepted`: `Unknown component type 'txt'` and `Unknown property 'defalt' on field type 'date'` keep it, `Expected array | undefined` drops it. This keeps a mistyped `env:` credential out of logs. Run without `--json` to see the value.

:::

### Notices and warnings

A notice reports something worth fixing that does not fail the config: `valid` stays `true` and the exit code 0. In prose they go to stderr; under `--json`, into `notices`. Deprecated keys and other soft problems print `Warning:` lines on stderr. Every notice and warning, with its fix, is in **Validation Notices & Warnings**.

## Validating from inside a config

The `validateConfig` operator of the `sovrium` action runs the same decoder from a running app, with no side effects:

```yaml
automations:
  - name: check-submitted-config
    trigger:
      type: webhook
      method: POST
    actions:
      - name: check
        type: sovrium
        operator: validateConfig
        props:
          config: '{{trigger.data.config}}'
          format: auto
```

The step exposes `{{steps.check.valid}}` and `{{steps.check.errors}}`. `config` is an object or a string; `format` is `json` (default), `yaml`, or `auto`. An invalid config is a successful step with `{ valid: false, errors }`. A `{{...}}` or `$env.X` inside the submitted config is checked as literal text. For a `sovrium bundle` archive, use `validateBundle` (see **Bundle an App**).

## `sovrium schema`

```bash
sovrium schema
sovrium schema --output schemas/app.json
```

It prints the JSON Schema (Draft 2020-12) of the app config, the document the hosted schema URLs serve. `--output` also writes files for editing one section:

| File                     | What it describes                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `schemas/app.json`       | The whole config. Byte-for-byte what `sovrium schema` prints                                                        |
| `schemas/app.index.json` | The whole config too, with each top-level key pointing at its own file                                              |
| `schemas/app/<key>.json` | The value of one top-level key: `app/tables.json` is what a `tables.yaml` partial holds, `app/pages.json` a `pages` |
| `schemas/app/_defs.json` | The definitions the per-key files share, written once rather than copied into each                                  |

The files reference each other by relative path, with no `$id`, so editors resolve them offline. The output depends only on the Sovrium version, so you can regenerate and diff it in CI. Pin it beside your config, and regenerate after each upgrade:

```yaml
# yaml-language-server: $schema=./app.schema.json
name: my-app
```

To export the design system, see **Exporting the Design System**.
