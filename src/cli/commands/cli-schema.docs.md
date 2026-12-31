# The Config JSON Schema

> `sovrium schema` prints the JSON Schema (Draft 2020-12) of every app config, so an editor completes and checks the config as it is typed.

Use when the person asks: "my editor should suggest the config keys", "autocomplete in app.yaml", "underline mistakes while I type the config".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium schema                              # the whole schema, on stdout
sovrium schema --output schemas/app.json    # also writes one file per top-level key
```

Then pin it at the top of the config, beside it:

```yaml
# yaml-language-server: $schema=./app.schema.json
name: riverside-studio
```

It is the document the hosted schema URLs serve.

## The files `--output` writes

| File                     | What it describes                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `schemas/app.json`       | The whole config. Byte-for-byte what `sovrium schema` prints                                                        |
| `schemas/app.index.json` | The whole config too, with each top-level key pointing at its own file                                              |
| `schemas/app/<key>.json` | The value of one top-level key: `app/tables.json` is what a `tables.yaml` partial holds, `app/pages.json` a `pages` |
| `schemas/app/_defs.json` | The definitions the per-key files share, written once rather than copied into each                                  |

## Constraints

- The index and per-key files reference each other by relative path, with no `$id`, so editors resolve them offline. `schemas/app.json` keeps the hosted `$id`.
- The output depends only on the Sovrium version: regenerate it after each upgrade, and diff it in CI.
- The schema checks shape as you type; `sovrium validate` is still the verdict (see **Validation & Schema Generation**).

## Prove it live

`sovrium schema | jq -r '."$schema"'` prints the Draft 2020-12 address, and an editor with the pinned line underlines an unknown key in `app.yaml`.
