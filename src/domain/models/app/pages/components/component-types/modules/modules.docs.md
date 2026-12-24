# Shared Component Modules

> The nine cross-cutting property modules every component type composes from: what each one means, which types carry it, and where its options are listed.

Use when the person asks: "add a class to the invoice table", "show the client's name in the heading", "add a search box that filters the list", "what does props do".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields: [{ id: 1, name: number, type: single-line-text }]
pages:
  - name: invoices
    path: /invoices
    components:
      - type: search-input
        publishes: { bindTo: invoice-search, param: q } # narrows every subscriber
      - type: table
        props: { className: 'rounded-lg' } # added after the default style, so it wins
        dataSource: { table: invoices, bindTo: invoice-search, sharedFilter: {} }
        visibility: { roles: [admin, member] }
        responsive: { md: { props: { className: 'text-sm' } } }
        autoSave: { saveMode: auto } # saves an edited cell on its own
```

<!-- sovrium:options AutoSaveConfigSchema -->

## Constraints on the nine modules

- `props`, on every component: an open bag whose keys each type reads in its own way (`className`, `variant`, and keys of that type). A key with no value is refused: give it a value or remove it.
- `children`, on container components: nested component definitions, or plain strings, at any depth.
- `content`, on content and layout components: inline text or markdown, or an object for types with several named slots (`{ button: { text, animation } }`).
- `dataSource`, on sixteen data-bound types: binds to a table or to a system read endpoint. Its options, filters and sort are in **Data Binding**, and it is listed in each type's own option table.
- `visibility`, on most components: whether the component is rendered at all. **Showing a Component by Record Value** and **Showing a Component to Some Readers**.
- `responsive`, on most components: per-breakpoint property overrides. **Responsive Design**.
- `interactions`, on interactive components: click, hover, scroll and entrance behaviour, and `autoSave`. **Interactions & Auto-Save**.
- `action`, on form and button components: what running it does (`crud`, `auth`, `navigate`, `automation`, `fetch`). **Actions & Responses**.
- `i18n`, on content components: per-language variants. **Per-language Component Variants**.
- A type's own option table leaves these modules out, except `dataSource`. Its page says which modules it accepts. Styling the parts inside a component: **Styling a Component's Parts**.

## Constraints on search and references

- To search, place a `search-input` with `publishes: { bindTo, param: q }`. It narrows every component that subscribes with `dataSource.bindTo` and `sharedFilter: {}`.
- Refused at load: a `search` key on a data component. Use a `search-input` on the same channel instead.
- `content` and `props` values resolve four references when the page renders: `$record.<field>` (the bound record, on a component with a record-binding ancestor), `$vars.<key>` (page variables), `$currentUser.<path>` (session context) and `$t:<key>` (a translation key from the app's language files).
- A Markdown page adds `$frontmatter.*`. What each resolves to, and what happens when it is empty, is in **Data Binding**.

## Prove it live

On `/invoices`, typing an invoice number in the search box narrows the table to the matching rows.
