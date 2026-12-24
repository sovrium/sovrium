# Validation Report for Programs

> `sovrium validate --json` gives the verdict on a config as one JSON document, and the `validateConfig` operator gives it from inside a running app.

Use when the person asks: "check the config in CI and read the errors", "my editor should show config errors", "check a config people send to my app".

## Operation

No operation ships for this: the person's AI, an editor, a CI step or a supervisor runs:

```bash
sovrium validate app.yaml --json
```

The verdict is one JSON document on stdout. Notices such as `Using app.yaml (auto-discovered)` stay on stderr, and the exit code is unchanged (0 valid, 1 invalid).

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

## The document

- `valid`: the verdict, the same one the exit code carries.
- `files`: every file the verdict covered: the root, plus each `$ref` partial or imported module. This is how a watcher learns which files to follow.
- `findings`: one entry per refusal; empty when the config is valid.
- `notices`: non-fatal messages. A notice never makes `valid` false and never changes the exit code, so a deploy gate cannot fail on a working config.

## A finding

- `path`: dotted and indexed path from the config root, for every kind of refusal, a length, range or pattern check included. Empty only for a refusal belonging to the config as a whole.
- `message`: what is wrong, in one line. It names the position and the expected shape, and the offending value only where that value is a name.
- `accepted`: what may be written there instead, read off the schema, and never elided. For an unknown component `type` that is every legal type, in full. Absent when there are no alternatives.
- `sourceFile`: the `$ref` partial the mistake lives in, present only for a split config. There, `path` names a position in the resolved document, which exists in no file; this names the file to open.
- `severity`: `"error"` on every finding. Every refusal `validate` reports is fatal.
- The running instance's status file and the `--watch` browser overlay use the same finding shape (see **Lifecycle Commands**).

## Constraints

- A config that cannot be read (a missing file, an unsupported extension) prints an `Error:` line on stderr, exits 1, and gives no JSON document.
- Your config's values are left out. A finding names a rejected value only when it was checked against a closed list published in `accepted`: `Unknown component type 'txt'` and `Unknown property 'defalt' on field type 'date'` keep it, `Expected array | undefined` drops it. This keeps a mistyped `env:` credential out of logs. Run without `--json` to see the value.

## From inside a running app

The `validateConfig` operator of the `sovrium` action runs the same decoder, with no side effects:

```yaml
automations:
  - name: check-submitted-config
    trigger: { type: webhook, method: POST }
    actions:
      - name: check
        type: sovrium
        operator: validateConfig
        props: { config: '{{trigger.data.config}}', format: auto }
```

- The step exposes `{{steps.check.valid}}` and `{{steps.check.errors}}`. An invalid config is a successful step with `{ valid: false, errors }`.
- `config` is an object or a string; `format` is `json` (default), `yaml`, or `auto`.
- A `{{...}}` or `$env.X` inside the submitted config is checked as literal text.
- For a `sovrium bundle` archive, use `validateBundle` (see **Bundle an App**).

## Prove it live

`sovrium validate app.yaml --json | jq .valid` prints `true` for a valid config, and `false` with each finding's `path` for a broken one.
