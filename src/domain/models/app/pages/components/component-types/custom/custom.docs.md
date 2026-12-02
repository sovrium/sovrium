# Reusable Components

> Define a component template once in `app.components` and instantiate it across pages with `$ref` and `vars`, so a shared UI pattern has a single source of truth, plus `customHTML`, the escape hatch for markup the kit does not cover.

`app.components` is a library of named templates. Define a pattern once, with `$variable` placeholders where the content differs:

```yaml
components:
  - name: section-header
    type: container
    props: { className: 'text-center mb-12' }
    children:
      - { type: text, props: { level: h2 }, content: '$title' }
      - { type: text, props: { level: p }, content: '$subtitle' }
```

Then place it on any page with `$ref`, passing the values in `vars`:

```yaml
pages:
  - name: Home
    path: /
    components:
      - $ref: section-header
        vars:
          title: Own your software
          subtitle: One config file. A complete app.
```

`component: section-header` is the same placement. A template with no placeholders needs no `vars`. Keep a pattern used once inline in its page.

A template may place another template in its children, and pass its own variables down (`label: $title`). A placement may carry a `key`, like any component (see **The Component Model**).

:::details When a placement is refused

- A name that matches no template is refused by `sovrium validate` and at start. Check the spelling.
- `$ref` with a `/` or `.` (`./header.yaml`) includes a file instead (see **Multi-File Configs**).
- A template that places itself, directly or through others, is refused, naming the cycle (`menu → submenu → menu`).
- Two templates with one name are refused. Names are kebab-case and start with a lowercase letter.
- Names starting `console-` belong to the operator console. `sovrium validate` warns about an app template named that way.

:::

## Template properties

| Property   | Description                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `name`     | Unique kebab-case identifier used by `$ref`. Must start with a lowercase letter.                                              |
| `type`     | The component type the template renders: any type a page can use.                                                             |
| `props`    | Component properties. Values may contain `$variable` placeholders.                                                            |
| `content`  | Text content. May contain `$variable` placeholders.                                                                           |
| `children` | Nested child components or placements of other templates, which may carry placeholders, or `$children`, the slot (see below). |
| `render`   | `named` (the default) or `transparent`: draw exactly what the tree draws written inline (see below).                          |
| `inputs`   | The values a placement passes, by name and kind: `text`, `number`, `boolean`, `json` or `slot`.                               |

## Slots

A template can hold the page's own components. Write `children: $children` on the node that should hold them, and pass them as the placement's `children`. This is how an app shell is declared once:

```yaml
components:
  - name: app-shell
    type: flex
    props: { className: 'min-h-screen flex flex-col lg:flex-row' }
    children:
      - type: sidebar
        groups:
          - label: Billing
            items:
              - { label: Invoices, href: /invoices, icon: file-text }
              - { label: Clients, href: /clients, icon: users }
      - type: container
        element: main
        props: { className: 'flex-1 min-w-0 px-4 py-8' }
        children: $children

pages:
  - name: invoices
    path: /invoices
    components:
      - component: app-shell
        children:
          - { type: text, element: h1, content: Invoices }
          - { type: text, element: p, content: '42 invoices this quarter' }
```

The slotted components belong to the page: they read its record, `$t:` keys and visibility rules. The template's `vars` never reach them. Without `children`, the slot is empty. `sovrium library add block/shell-sidebar` adds a shell of this shape.

### Named slots

For a second region, such as a breadcrumb in the header, declare an input of kind `slot`, mark it with `children: $slots.<name>`, and fill it from `slots`:

```yaml
components:
  - name: app-shell
    type: flex
    inputs: { trail: { kind: slot } }
    children:
      - { type: container, element: header, children: $slots.trail }
      - { type: container, element: main, children: $children }

pages:
  - name: invoice
    path: /invoices/:id
    components:
      - component: app-shell
        slots:
          trail: [{ type: link, props: { href: /invoices }, content: Invoices }]
        children:
          - { type: text, element: h1, content: 'Invoice $record.number' }
```

:::details When a slot is refused

- `$children`, or one named slot, marked twice in a template. Mark it once.
- `children` passed to a template with no slot. Add `$children` to the template.
- `vars: { children: … }`. Pass the components as `children`.
- A slot inside a node that reads rows or repeats (`dataSource`, `contentFrom`, `repeat`). Move the slot outside it.
- A slot on a `tabs` or `stepper` node needs exactly one component per panel or step.
- A `slots` entry the template does not declare, or a `$slots.<name>` with no matching input. Declare the input.

:::

## Transparent templates

A placed template is marked with its name, which the Design System pages need. For a shell or a toolbar, `render: transparent` draws exactly what the same tree draws inline:

```yaml
components:
  - name: invoice-toolbar
    type: flex
    render: transparent
    children:
      - { type: text, element: h2, content: Invoices }
      - { type: button, content: New invoice }
```

A transparent template is not listed on the Design System pages. A design tool still treats it as a template and refuses an edit made inside it.

## Variables

A placeholder is `$` and a name of letters and digits: `$titleColor`, not `$title-color`. It resolves in every value of the template, at any depth: `props`, `content`, `children`, and the options of its type, such as a code block's `filename` or a table's column labels. Object keys are never substituted, and a placeholder no placement fills stays as written. A value is a string, a number or a boolean; an input of kind `json` takes a list or an object (see **Structured Template Inputs**).

```yaml
components:
  - name: icon-badge
    type: badge
    props: { color: '$color' }
    children:
      - { type: icon, props: { name: '$icon' } }
      - { type: text, content: '$label' }

pages:
  - name: Features
    path: /features
    components:
      - $ref: icon-badge
        vars: { color: orange, icon: users, label: 'Team ready' }
      - $ref: icon-badge
        vars: { color: green, icon: lock, label: 'Self-hosted' }
```

## `customHTML`

Renders HTML you wrote, from `content` or from a file in `htmlSrc`. `content` substitutes `$record.*`, `$vars.*` and `$t:` like any other content.

```yaml
- type: customHTML
  htmlSrc: ./widgets/booking-embed.html
```
