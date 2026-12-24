# Schema Overview

> The root properties of a Sovrium app config: what each one declares, how they are validated together, and the three formats you can write them in.

Use when the person asks: "what can my app's config contain?", "start a new app from scratch", "what is the smallest app I can write?", "why is my config refused across sections?".

## Operation

To start from what the business keeps track of, `add_entities` writes the tables (see **Changing the App in Business Terms**). Every other root property: edit the config below.

```bash
sovrium op add_entities --json '{"entities": [{"name": "Tasks", "fields": [{"name": "Title", "kind": "text"}]}]}'
```

## Config

A Sovrium app is one configuration object. Only `name` is required, so an app grows one property at a time, from a name to a full-stack application:

```yaml
name: todo-list # the only required property
version: 1.0.0
description: My application
tables: # data models
  - name: tasks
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

<!-- sovrium:options AppSchema depth=1 -->

## Constraints

- Adding a property never invalidates what was there.
- Write the config in YAML, JSON or TypeScript. TypeScript is type-checked against the declaration `sovrium types` writes into your project. The same object in JSON: `{ "name": "todo-list", "tables": [{ "name": "tasks", "fields": [{ "id": 1, "name": "title", "type": "single-line-text" }] }] }`.
- Split a large config across files with `$ref`. It is validated as the single object it assembles into, and errors name the property.
- Root sections are checked together, so a config either boots or is refused with a path. It never boots into a surface that fails on first use.

## Constraints across sections

`sovrium validate` refuses:

- A `user`, `created-by` or `updated-by` field without `auth`.
- A table or bucket permission naming a role that is not declared.
- An attachment field naming a `bucket` that `buckets` does not declare.
- A page, form or redirect path that collides with a reserved prefix.
- A property no schema declares, such as `tabels:`. Fix the spelling; the error names it.

## Prove it live

`sovrium validate app.yaml` on the config above prints `Valid configuration: todo-list`; `sovrium start` then serves the `Home` page at `/`.
