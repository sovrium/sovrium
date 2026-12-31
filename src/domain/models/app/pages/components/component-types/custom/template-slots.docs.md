# Template Slots and App Shells

> Declare an app shell once as a template with a `$children` slot, fill named slots such as a breadcrumb, and draw a template transparently.

Use when the person asks: "every page should have the same sidebar and header", "put the page content inside my layout", "add a breadcrumb slot to the header", "the shell should not appear in the design system".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
components:
  - name: app-shell
    type: flex
    props: { className: 'min-h-screen flex flex-col lg:flex-row' }
    inputs: { trail: { kind: slot } } # a named slot
    children:
      - type: sidebar
        groups:
          - label: Billing
            items:
              - { label: Invoices, href: /invoices, icon: file-text }
              - { label: Clients, href: /clients, icon: users }
      - { type: container, element: header, children: $slots.trail }
      - type: container
        element: main
        props: { className: 'flex-1 min-w-0 px-4 py-8' }
        children: $children # the page's own components land here
  - name: invoice-toolbar
    type: flex
    render: transparent # drawn exactly as the same tree written inline
    children:
      - { type: text, element: h2, content: Invoices }
      - { type: button, content: New invoice }
pages:
  - name: invoices
    path: /invoices
    components:
      - component: app-shell
        slots:
          trail: [{ type: link, props: { href: /invoices }, content: Invoices }]
        children:
          - { component: invoice-toolbar }
          - { type: text, element: p, content: '42 invoices this quarter' }
```

## Constraints on slots

- `children: $children` marks the node that holds the placement's `children`. Without `children` on the placement, the slot is empty.
- A named slot is an input of kind `slot`, marked with `children: $slots.<name>` and filled from the placement's `slots`.
- The slotted components belong to the page: they read its record, `$t:` keys and visibility rules. The template's `vars` never reach them.
- `sovrium library add block/shell-sidebar` adds a shell of this shape.

## Constraints on refused slots

- `$children`, or one named slot, marked twice in a template. Mark it once.
- `children` passed to a template with no slot. Add `$children` to the template.
- `vars: { children: … }`. Pass the components as `children`.
- A slot inside a node that reads rows or repeats (`dataSource`, `contentFrom`, `repeat`). Move the slot outside it.
- A slot on a `tabs` or `stepper` node needs exactly one component per panel or step.
- A `slots` entry the template does not declare, or a `$slots.<name>` with no matching input. Declare the input.

## Constraints on transparent templates

- A placed template is marked with its name, which the Design System pages need. `render: transparent` draws exactly what the same tree draws inline: use it for a shell or a toolbar.
- A transparent template is not listed on the Design System pages. A design tool still treats it as a template and refuses an edit made inside it.

## Prove it live

`/invoices` shows the Billing sidebar, an "Invoices" link in the header, then the toolbar and "42 invoices this quarter" in the main region.
