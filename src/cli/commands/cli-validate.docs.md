# Validation & Schema Generation

> `sovrium validate` checks a config without starting a server or opening a database, and lists every mistake in one report.

Use when the person asks: "is my app config correct?", "why won't my app start?", "check my changes before I deploy", "fix all the errors at once".

## Operation

No operation ships for this: the person's AI runs, in the project folder, after every change to the config:

```bash
sovrium validate app.yaml           # Valid configuration: <name>, exit 0; or the errors, exit 1
sovrium validate app.yaml || exit 1 # in a script or CI step
sovrium validate app.yaml --json    # the same verdict as one JSON document
```

`Usage: sovrium validate <config>`. `validate`, `start` and `build` read the config through the same pipeline, so a config `validate` accepts is one `start` boots. That includes files the boot reads, such as an agent's skill directories: a missing `SKILL.md`, or one without a `name` or `description`, is reported with the agent and the file.

## Every mistake, in one report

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

- A count heads the list.
- One heading per file, as a path from the root config's directory, root first. Problems follow key order within a file.
- One mistake, one problem, reported against the shape you meant (the `type` you wrote, or the shape matching most of your keys).
- At most 50 in prose, then `and N more problems`. `--json` carries them all: see **Validation Report for Programs**.
- `sovrium start` and `sovrium build` print the same report under `Sovrium refused this configuration — nothing was started.` (or `built`), and exit 1.

## Constraints

- An invalid config exits 1 and starts nothing: fix every listed problem, then run `sovrium validate` again until it exits 0.
- A notice reports something worth fixing that does not fail the config: the verdict stays valid and the exit code 0. In prose notices go to stderr; under `--json`, into `notices`. Deprecated keys and other soft problems print `Warning:` lines on stderr. Every notice and warning, with its fix, is in **Validation Notices & Warnings**.
- To print the JSON Schema of every config for an editor, see **The Config JSON Schema**. To export the design system, see **Exporting the Design System**.

## Prove it live

`sovrium validate app.yaml` prints `Valid configuration: <name>` and `echo $?` prints `0`.
