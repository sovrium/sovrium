# Troubleshooting: Config Refusals

> Why Sovrium refuses to read a config: the validation report and its paths, a file it cannot find, and a file it cannot parse.

Use when the person asks: "it says Sovrium refused this configuration", "what does Unknown property mean?", "it can't find my app.yaml", "it says failed to parse".

## Operation

No operation ships for this yet: the person's AI runs `sovrium validate`, which needs nothing else running, fixes the file, and runs it again.

```bash
sovrium validate app.yaml
```

## Config

`start`, `build` and `validate` check the config the same way. `validate` prints the report under `Error: Validation failed.`; `start` and `build` under a line naming what did not happen:

```text
Error: Sovrium refused this configuration — nothing was started.

2 problems

app.yaml
  Missing key
    at ["tables"][0]["fields"][0]["name"]

pages/home.yaml
  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]
    Accepted here: type, children, props, content, ..., element, required
```

## Constraints

- Every mistake is listed at once, under the file it lives in. A `$ref` partial appears by its path from the root config's folder. Past 50 problems, the report shows the first 50 and counts the rest.
- `Unknown property`: a key not accepted at that spot. Check it against the `Accepted here` list. A raw HTML or ARIA attribute goes under `props`, which reaches the browser untouched.
- Other problems, such as a missing `name` or a number where a string belongs, print as `Missing key` or `Expected string, got 3`, followed by their path.
- A refusal changes nothing: no port is bound, no database is touched, no file is written. See **Validating a Config**.
- `Error: File not found: app.yaml`: the path does not exist. Check the file name and folder.
- `Error: No configuration provided`: no config path and no `APP_SCHEMA`. Pass a file: `sovrium start app.yaml`.
- `Error: Unsupported file format: .toml`: Sovrium reads `.json`, `.yaml`, `.yml` and `.ts`.
- `Error: Failed to parse YAML file: app.yaml` then `Details: <the underlying parser error>`: a syntax error, most often a tab in a YAML file. Indent with spaces; the `Details:` line gives the position.
- A TypeScript config reports `Failed to load TypeScript config <path>`, followed by the compiler's messages.

## Prove it live

After the fix, `sovrium validate app.yaml` prints `Valid configuration: <name>`, and `sovrium start app.yaml` prints its URL.
