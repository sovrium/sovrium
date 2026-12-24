# Validating a Config

> `sovrium validate` decodes a config against the same schema the server decodes at boot, with no database, no port and no environment: the cheapest place to catch a broken config.

Use when the person asks: "check my app before I deploy it", "is my config valid?", "what does this validation error mean?", "fail the CI build when the config is broken".

## Operation

```bash
sovrium validate app.yaml   # also config.json, app.ts
```

It accepts `.json`, `.yaml`, `.yml` and `.ts`, and resolves every `$ref` first. Success prints `Valid configuration: <name>` and exits 0. A config that validates will boot; one that fails is refused by `sovrium start` and `sovrium build` too.

## Config

The smallest config that validates:

```yaml
name: riverside-studio
```

A failure prints grouped by file, and exits 1. An unknown property is named, located, and answered with the keys that place accepts:

```text
Error: Validation failed.

1 problem

app.yaml
  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]
    Accepted here: type, key, children, props, classes, content, interactions, responsive, visibility, i18n, session, element, required
```

## Constraints

- A near miss also gets `Did you mean 'element'?`.
- A missing key or a wrong type prints in the decoder's words, with its path: `Missing key` then `at ["tables"][0]["fields"][0]["name"]`.
- Each mistake is reported once. A mistake in a `$ref` partial is listed under that file's path (`pages/home.yaml`).
- The checks on field types and on fields the config names run once the decode passes: fix the decode errors first, then run it again. What each class refuses: **What Validation Refuses**.
- Past 50 problems, the report closes with `and N more problems`; `--json` carries them all.
- `--json` prints the same verdict as one JSON document and keeps the exit code.
- Exit `0`: the config is valid. Exit `1`: invalid, a decode error, an unknown field type, or a missing file.

## Prove it live

In a pipeline, `sovrium validate app.yaml || exit 1` stops the build on any problem; run it on the config above and it prints `Valid configuration: riverside-studio`.
