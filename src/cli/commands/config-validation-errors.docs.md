# What Validation Refuses

> The four classes of error `sovrium validate` reports, the one place it lets an unknown key through, and checking a config from inside a running app.

Use when the person asks: "it says unknown field type", "it says field not found in table", "add a data attribute the schema does not know", "check a config someone sends to my app".

## Operation

`sovrium validate app.yaml` reports them; nothing in a config is silently ignored. From inside a running app, the `validateConfig` action runs the same decoder with no side effects, and returns the verdict and errors as step outputs.

## Config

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

The one unchecked place is `props`, which passes HTML and ARIA attributes to the browser: put there an attribute no schema property covers, such as `props: { data-analytics-id: hero }` on a `text` component.

## Constraints on the four classes

- Structural, caught by the schema decode: `name` missing; a number given where a string belongs.
- Unrecognised property, caught by excess-property rejection: `tabels:` instead of `tables:`.
- Unknown field type, caught by the post-decode sweep: `type: web-site` on a table field prints `Unknown field type "web-site" in field "website"` and lists every known field type.
- Unresolvable field, caught by cross-field checks: `rowColorField: statuss` prints `rowColorField: field 'statuss' not found in table 'orders'. Available: id, customer, status`.

## Constraints

- A type passes only when it is a catalogued field type, or becomes one with underscores read as hyphens (`single_line_text`).
- A component, chart series, kanban colour field or form field must name a field its table declares.
- A view type listed without the configuration that builds it, such as a kanban with no grouping, is refused.
- System columns (id, timestamps, authorship) always resolve. A component bound to a system source rather than a table is not checked.
- A typo inside `props` is not caught.
- `validateConfig` reads the submitted config verbatim: a template expression or environment reference inside it is checked as literal text, never resolved.

## Prove it live

Change a field's type to `web-site` and run `sovrium validate app.yaml`: it exits 1 with `Unknown field type "web-site"`. Put it back and it prints `Valid configuration`.
