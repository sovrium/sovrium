# Validating a Config

> `sovrium validate` decodes a config against the same schema the server decodes at boot. It touches no database, binds no port and needs no environment, which makes it the cheapest place to catch a broken config.

A config that validates will boot. One that fails is refused by `sovrium start` and `sovrium build` too.

```bash
sovrium validate app.yaml
sovrium validate config.json
sovrium validate app.ts
```

It accepts `.json`, `.yaml`, `.yml` and `.ts`, and resolves every `$ref` first. Success prints `Valid configuration: <name>` and exits 0.

## What failure looks like

Problems print grouped by file, and the run exits 1. An unknown property is named, located, and answered with the keys that place accepts:

```text
Error: Validation failed.

1 problem

app.yaml
  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

A near miss also gets `Did you mean 'element'?`. A missing key or a wrong type prints in the decoder's words, with its path:

```text
  Missing key
    at ["tables"][0]["fields"][0]["name"]
```

Every mistake is reported in one run, each once. A mistake in a `$ref` partial is listed under that file's path:

```text
Error: Validation failed.

2 problems

app.yaml
  Missing key
    at ["tables"][0]["fields"][0]["name"]

pages/home.yaml
  Unknown property 'elemnt' on component type 'text'
    at pages[0].components[0]
    Did you mean 'element'?
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

Past 50 problems, the report closes with `and N more problems`; `--json` carries them all.

## The four classes of error

| Class                 | Example                                                | Caught by                 |
| --------------------- | ------------------------------------------------------ | ------------------------- |
| Structural            | `name` missing; a number given where a string belongs  | The schema decode         |
| Unrecognised property | `tabels:` instead of `tables:`                         | Excess-property rejection |
| Unknown field type    | `type: web-site` on a table field                      | The post-decode sweep     |
| Unresolvable field    | `rowColorField: statuss` on a table with no such field | Cross-field checks        |

Every property is either understood or reported. The one exception is `props`, which passes HTML and ARIA attributes to the browser unchecked. Put an attribute with no schema property there:

```yaml
components:
  - type: text
    content: Hello
    props:
      data-analytics-id: hero
```

A typo inside `props` is not caught.

### Unknown field types

```text
Error: Validation failed.

1 problem

  Unknown field type "web-site" in field "website"
```

A type passes only when it is a catalogued field type, or becomes one with underscores read as hyphens (`single_line_text`). The message lists every known field type.

### Fields the config names

A component, chart series, kanban colour field or form field must name a field its table declares. A view type listed without the configuration that builds it, such as a kanban with no grouping, is refused too:

```text
Error: Validation failed.

1 problem

  rowColorField: field 'statuss' not found in table 'orders'. Available: id, customer, status
```

System columns (id, timestamps, authorship) always resolve. A component bound to a system source rather than a table is not checked.

## In a pipeline

| Exit code | Meaning                                                           |
| --------- | ----------------------------------------------------------------- |
| `0`       | The config is valid                                               |
| `1`       | Invalid: a decode error, an unknown field type, or a missing file |

```bash
sovrium validate app.yaml || exit 1
```

`--json` prints the same verdict as one JSON document and keeps the exit code.

## Validating from inside a running app

The `validateConfig` action runs the same decoder with no side effects, and returns the verdict and errors as step outputs:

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

The submitted config is read verbatim: a template expression or environment reference inside it is checked as literal text, never resolved.
