# The Component Model

> How Sovrium's component types are built: the tree, the property bag, and the category map that points at each reference page.

Use when the person asks: "put a heading above the task list", "group these blocks together on the page", "why does my page say unknown property", "keep this block's identity when I move it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields: [{ id: 1, name: title, type: single-line-text }]
pages:
  - name: tasks
    path: /tasks
    components:
      - type: container # a container type: it holds children
        key: task-board # names this node, unique on the page
        props: { className: 'max-w-4xl mx-auto' } # lands on the component's own element
        children:
          - { type: text, element: h1, content: Tasks }
          - { type: table, dataSource: { table: tasks } }
```

## Constraints on the tree

- A page's `components` is a tree. Each entry names a `type` and its properties.
- Every type takes `props`. Only container types take `children` (`container`, `flex`, `grid`, `card`, `sidebar`, `text`, `button`, `form`, `list`, `dialog`, `sheet`, `drawer`, `tabs`, `item` and the other wrappers). The other shared properties are opt-in per type; each type's page lists what it accepts.
- Each rendered component carries its type in `data-component-type`, so a test or a stylesheet finds a `select` as it finds a `text`.
- `props.className` lands on the component's own element.
- The shared properties (`props`, `children`, `content`, `visibility`, `responsive`, `interactions`, `action`, `i18n`) are explained once in **Shared Component Modules**. Every type, by category: **Component Types by Category**.

## Constraints on keys and values

- A key a type does not declare stops the app at load, naming the type and the keys it accepts: `Unknown property 'onClick' on component type 'text'`, then `Accepted here: type, key, children, props, classes, content, interactions, ...`. Check the spelling against the type's page.
- Only `props` is open: a key there that nothing reads does nothing.
- A `props` value is a string, a number, a boolean, an object or a list. Refused: a key with no value (`Expected string | number | boolean | object | array`). In YAML, `props: { size: }` is refused.
- In a `.ts` config, a key holding `undefined` is refused too, which a conditional value produces: `props: { size: isLarge ? 'lg' : undefined }` is refused, `props: { ...(isLarge ? { size: 'lg' } : {}) }` is accepted. Leave the key out instead.

## Constraints on a node `key`

- `key` names a node, unique within its page. Visitors see no change.
- Design tools use it to keep a node's identity when it moves; without one, a node is matched by its position.
- A placement of a template takes a `key` too: `{ component: stat-card, key: kpi-open, vars: { label: Open tickets, value: '42' } }`.
- Refused: the same `key` twice on one page, naming the page, the key and both nodes. The same key on two pages is fine.

## Prove it live

`sovrium validate app.yaml` passes, then `/tasks` shows the "Tasks" heading above the task table, and the page's HTML holds `data-component-type="container"` around both.
