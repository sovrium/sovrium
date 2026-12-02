# Shared Component Modules

> The nine cross-cutting property modules every component type composes from: what each one means, which types carry it, and where its options are listed.

A few property groups are shared by many component types, so `visibility` means the same on a `button` as on a `kanban`. Learn each one once here.

```yaml
- type: table
  props: { className: 'rounded-lg' }
  dataSource: { table: invoices }
  visibility: { roles: [admin, finance] }
  responsive: { md: { props: { className: 'text-sm' } } }
```

| Module         | Present on                 | What it does                                                                                       |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `props`        | Every component            | Key-value bag rendered as HTML attributes: `className`, `variant`, and component-specific keys.    |
| `children`     | Container components       | Nested component definitions, or plain strings. Arbitrary depth.                                   |
| `content`      | Content and layout         | Inline text or markdown, with reference substitution.                                              |
| `dataSource`   | Sixteen data-bound types   | Binds to a table or to a system read endpoint. Listed in each type's own option table.             |
| `visibility`   | Most components            | Whether the component is rendered at all: by session, role, capability, record, data or URL state. |
| `responsive`   | Most components            | Per-breakpoint property overrides.                                                                 |
| `interactions` | Interactive components     | Click, hover, scroll and entrance behaviour.                                                       |
| `action`       | Form and button components | What running the component does: `crud`, `auth`, `navigate`, `automation`, `fetch`.                |
| `i18n`         | Content components         | Per-language content variants.                                                                     |

A type's own option table leaves these modules out, except `dataSource`. Its page says which modules it accepts.

## `props`

An open bag whose keys each type reads in its own way, documented on that type's page. `className` adds Tailwind classes after the component's default style, so they win.

:::details When `props` is refused

- A key with no value is refused. Give it a value or remove it.

:::

## `classes`

`classes` styles the named **parts** of one component: the links of a `sidebar`, the title of each `list` row. It takes the same shape as an entry of `design.components`, and wins over it for this instance.

```yaml
- type: sidebar
  classes:
    parts:
      link: h-8 rounded-md px-2.5 text-muted-foreground
      groupLabel: font-mono text-xs uppercase text-foreground-subtle
    states:
      current: { link: bg-primary-subtle font-medium text-primary-subtle-foreground }
```

Name a part instead of writing a descendant selector such as `[&_a[aria-current=page]]:bg-primary-subtle`. The part keeps working when the markup changes. On the root, `props.className` still wins over `classes`.

:::details When a class has no effect

- A prose part (`heading1`, `paragraph`, `list`, `quote`) takes any `my-*`, `mt-*` or `mb-*` margin, but a value off the spacing scale draws nothing. Use a step of the scale.

:::

## `content`

Inline text, or an object for types with several named slots (`{ button: { text, animation } }`). Values resolve the references listed at the end of this page.

## `visibility`

Whether the component is rendered at all. A component that fails a gate is left out of the HTML, so its content never reaches the reader.

```yaml
- type: text
  content: 'Call $record.phone'
  visibility:
    record: { field: phone, isNotEmpty: true } # only where a number exists
```

`record` tests a field of the bound record; `query` tests a page query value. An empty text, list or object counts as empty. A checkbox compares as `eq: true` or `eq: false` on both databases.

`data` asks about another table: the component renders while a record matches `filter`, or with `exists: false` while none does. It reads with the reader's permissions, so a record she may not read never counts.

```yaml
- type: button
  content: Ask for a seat
  props: { href: /apply }
  visibility:
    data:
      table: settings
      filter: [{ field: seats_left, operator: gt, value: 0 }]
```

`declares` asks what the app declares, and `runtime` asks whether it can run on this server. With an agent declared and no AI provider set, `declares: agents` renders and `runtime: ai` does not. `unlessDeclares` and `unlessRuntime` are their opposites, for an empty state shown where a feature is missing.

On a page bound to one record, `$record._title` is the record's name: its first text field the reader may read, else its id.

:::details Gates that are refused or never match

- Naming the same capability in `declares` and `unlessDeclares` (or `runtime` and `unlessRuntime`) is refused: the component could render nowhere. Keep one.
- A `data` gate the reader may not answer (a table or a filtered field she may not read, a `$currentUser` value for a visitor) renders neither half, whatever `exists` says. Gate the pair with `when: authenticated` or a table she may read.
- A `data` gate naming an undeclared table, or a filter field the table lacks, is refused at load, naming it. Fix the name.
- A `data` filter value naming `$record.*` is refused at load. The gate is asked once per page, not per row, so the token has no value. Compare to a literal, `$currentUser.*` or `$param.<name>`.
- `record`, `query` and `data` decide whether a button is drawn. They are not checked again when the button is pressed. Guard the action with the table's permissions.
- `$record._writeOnly.<field>` is `true` when a write-only field holds a value. Use it in templates and in `visibility.record` (`record: { field: _writeOnly.signing_key, eq: false }`). For a reader the records API does not give the flag to, neither branch renders.
- `_writeOnly` is refused in a button field's or row action's `visibleWhen` or `disabledWhen`, and in the `disabledWhen` of a button bound to a record. Show the hint with `visibility.record`, and stop the run in the automation with `{{read.record._writeOnly.api_key}}`.

:::

<!-- sovrium:options VisibilitySchema -->

## `dataSource`

Binds a component to a database table or a system read endpoint. Its options, filters and sort are in **Data Binding**.

To search, place a `search-input` with `publishes: { bindTo, param: q }`. It narrows every component that subscribes with `dataSource.bindTo` and `sharedFilter: {}`.

:::details When `search` is refused

- A `search` key on a data component is refused at load. Use a `search-input` on the same channel instead.

:::

### `autoSave`

<!-- sovrium:options AutoSaveConfigSchema -->

## `responsive`, `interactions` and `action`

Each has its own page: **Responsive Design**, **Interactions**, and the action families under Interactivity.

## `i18n`

Per-language variants of a component, keyed by language code. The exact language matches first (`fr-CA`), then its primary subtag (`fr`).

```yaml
- type: image
  props: { src: /images/shirt-en.jpg, alt: A white linen shirt on a hanger }
  i18n:
    fr: { props: { src: /images/shirt-fr.jpg, alt: Une chemise en lin blanc sur un cintre } }
- type: container
  i18n: { en: { hidden: true } } # left out of the English page
  children: [{ type: text, content: Livraison offerte en France }]
```

- `content` replaces the text in that language.
- `props` replace the component's props of the same name, each whole: a `className` is replaced, not added to.
- `hidden: true` leaves the component out of that language's page, its search text and its Markdown copy.

:::details `i18n` traps

- `hidden` is not access control. A reader who may read the records or the config still reads them.
- Versions before props were honoured accepted `i18n.<lang>.props` and ignored them. After upgrading, those props apply, and a per-language `className` replaces the classes. Review every `i18n.<lang>.props` before upgrading.

:::

## Reference substitution

`content` and `props` values resolve four references when the page renders:

- `$record.<field>`: the bound record, on a component with a record-binding ancestor.
- `$vars.<key>`: page variables.
- `$currentUser.<path>`: session context.
- `$t:<key>`: a translation key from the app's language files.

A Markdown page adds `$frontmatter.*`. What each resolves to, and what happens when it is empty, is in **Data Binding**.
