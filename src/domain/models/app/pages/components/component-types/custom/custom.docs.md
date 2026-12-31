# Reusable Components

> Define a component template once in `app.components` and instantiate it across pages with `$ref` and `vars`, so a shared UI pattern has a single source of truth.

Use when the person asks: "use the same header on every page", "make a block I can reuse with different text", "change the badge once and have it change everywhere", "why is my component name refused".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
components:
  - name: icon-badge # kebab-case, starts with a lowercase letter
    type: badge
    props: { color: '$color' } # a $placeholder, filled per placement
    children:
      - { type: icon, props: { name: '$icon' } }
      - { type: text, content: '$label' }
pages:
  - name: features
    path: /features
    components:
      - $ref: icon-badge
        vars: { color: orange, icon: users, label: Team ready }
      - component: icon-badge # the same placement, other spelling
        vars: { color: green, icon: lock, label: Self-hosted }
```

## Constraints on templates

- `app.components` is a library of named templates, with `$variable` placeholders where the content differs. A template takes `name`, `type` (any type a page can use), `props`, `content`, `children`, `render` and `inputs`.
- `children` holds child components or placements of other templates, which may carry placeholders, or `$children`, the slot (see **Template Slots and App Shells**).
- `render` is `named` (the default) or `transparent`; `inputs` declares the values a placement passes, by name and kind: `text`, `number`, `boolean`, `json` or `slot`.
- A template with no placeholders needs no `vars`. Keep a pattern used once inline in its page.
- A template may place another template in its children and pass its own variables down (`label: $title`). A placement may carry a `key`, like any component.

## Constraints on variables

- A placeholder is `$` and a name of letters and digits: `$titleColor`, not `$title-color`.
- It resolves in every value of the template, at any depth: `props`, `content`, `children`, and the options of its type, such as a code block's `filename` or a table's column labels.
- Object keys are never substituted, and a placeholder no placement fills stays as written.
- A value is a string, a number or a boolean; an input of kind `json` takes a list or an object (see **Structured Template Inputs**).

## Constraints on refusals

- A name that matches no template is refused by `sovrium validate` and at start. Check the spelling.
- `$ref` with a `/` or `.` (`./header.yaml`) includes a file instead (see **Multi-File Configs with $ref**).
- A template that places itself, directly or through others, is refused, naming the cycle (`menu → submenu → menu`).
- Two templates with one name are refused. Names are kebab-case and start with a lowercase letter.
- Names starting `console-` belong to the operator console. `sovrium validate` warns about an app template named that way.

## Prove it live

`sovrium validate app.yaml` passes, then `/features` shows two badges, "Team ready" in orange and "Self-hosted" in green.
