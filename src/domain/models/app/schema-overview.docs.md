# Schema Overview

> The root properties of a Sovrium app config: what each one declares, how they are validated together, and the three formats you can write them in.

A Sovrium app is one configuration object. Only `name` is required, so an app grows one property at a time, from a name to a full-stack application.

```yaml
name: my-app # the only required property
version: 1.0.0
description: My application

tables: # data models
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }

pages: # server-rendered pages
  - name: Home
    path: /
    components:
      - { type: text, element: h1, content: My tasks }

auth: # accounts, roles and sessions
  strategies:
    - type: emailAndPassword
```

Adding a property never invalidates what was there.

## Root properties

<!-- sovrium:options AppSchema depth=1 -->

## Configuration formats

Write the config in YAML, JSON or TypeScript. TypeScript is type-checked against the declaration `sovrium types` writes into your project.

```yaml
name: my-app
version: 1.0.0
tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
```

```json
{
  "name": "my-app",
  "version": "1.0.0",
  "tables": [
    {
      "id": 1,
      "name": "tasks",
      "fields": [{ "id": 1, "name": "title", "type": "single-line-text" }]
    }
  ]
}
```

Split a large config across files with `$ref`. It is validated as the single object it assembles into, and errors name the property.

## Validated as a whole

Root sections are checked together, so a config either boots or is refused with a path. It never boots into a surface that fails on first use.

:::details What `sovrium validate` refuses across sections

- A `user`, `created-by` or `updated-by` field without `auth`.
- A table or bucket permission naming a role that is not declared.
- An attachment field naming a `bucket` that `buckets` does not declare.
- A page, form or redirect path that collides with a reserved prefix.
- A property no schema declares, such as `tabels:`. Fix the spelling; the error names it.

:::
