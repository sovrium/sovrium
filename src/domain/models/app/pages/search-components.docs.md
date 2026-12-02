# Search Components

> The components that put a search box on a page: `search-input` and its two roles, the `list` result display, and where the ⌘K palette is documented.

A `search-input` lets a visitor type a query. It either narrows the data components on its channel, or searches your pages. Declare exactly one role.

```yaml
name: my-app
tables:
  - name: products
    fields:
      - { name: name, type: single-line-text }
      - { name: description, type: long-text }
pages:
  - name: Products
    path: /products
    components:
      - type: search-input
        publishes: { bindTo: products, param: q } # narrows every component on the channel
        minQueryLength: 2 # below it, the components show every row
        placeholder: Search products...
      - type: list
        dataSource: { table: products, bindTo: products, sharedFilter: {} }
        listDisplay:
          itemTemplate: { title: $record.name, subtitle: $record.description }
```

The box publishes 250 ms after the last keystroke, at once on Enter or a paste. The channel answers what the records API's `?q=` matches, combined with every other control on it. The library block `block/data-table-toolbar` places a box with a facet, a filter bar, Export and New. Its options are in **Content Components**.

:::details When a search box is refused or finds nothing

- A box declaring both `publishes` and `scope: page`, or neither, is refused.
- `scope: subscribers` is refused at load, naming `publishes`. A `search` key on a data component is refused too.
- A key of the other role is ignored: `maxResults` on a publishing box, `minQueryLength` under `scope: page`.

:::

## Searching your pages: `scope: page`

`scope: page` searches the text of your pages, in a results panel. Its index is built as soon as one such box exists anywhere in the app.

```yaml
name: my-app
pages:
  - name: Home
    path: /
    components:
      - type: search-input
        scope: page
        placeholder: Search the site...
        maxResults: 10
```

The index is served at `/sovrium-search/index.json`. `sovrium build` writes it into the site; `sovrium start` writes it into `SOVRIUM_DATA_DIR`, never into `public/`. Arrow keys, Enter and Escape drive the panel.

Rename the panel's words with `sovrium.search.searching`, `sovrium.search.noResultsFor`, `sovrium.search.resultCount` and `sovrium.search.resultCountOne`.

:::details What the static index leaves out

- Pages behind `access` (signed-in, roles or a `require` rule). Use `index: session` for them.
- Paths starting with `/_`.
- Your header, navigation and footer: only each page's `<main>` is read.

:::

### Gated pages: `index: session`

`index: session` sends each query to `GET /api/search/pages?q=`, which answers with the pages and articles the reader may open. Leaving `index` out means `public`.

```yaml
name: my-intranet
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: Home
    path: /
    components:
      - type: search-input
        scope: page
        index: session
        placeholder: Search the intranet...
```

:::details What the session search reads

- Titles and the text you wrote: text components and article markdown, up to the first 16 KB. Never record values, data-bound parts, or parts under `visibility`.
- A page embedding a form the reader may not use is left out.
- At most ten results, with `Cache-Control: private`.

:::

## `list`: the result display

`list` shows one item per record, from a template, with optional highlighting and load-more.

```yaml
name: my-app
tables:
  - name: products
    fields:
      - { name: name, type: single-line-text }
      - { name: description, type: long-text }
      - { name: thumbnail, type: single-attachment }
      - { name: category, type: single-line-text }
      - { name: price, type: currency, currency: EUR }
pages:
  - name: Products
    path: /products
    components:
      - type: list
        dataSource:
          table: products
          mode: search
          searchFields: [name, description]
          bindTo: product-query
        listDisplay:
          itemTemplate:
            title: $record.name
            subtitle: $record.description
            image: $record.thumbnail
            badge: $record.category
            metadata:
              - { field: price, format: currency }
          emptyMessage: No products found
          loadMore: infinite
          highlight: true # wraps matched terms; off by default
          divider: true
          maxItems: 50
```

A field the reader may not read is neither searched nor shown.

<!-- sovrium:options ListDisplaySchema depth=2 -->

## The ⌘K palette

Every page gets a command palette on ⌘K (Ctrl+K). **Command Palette** covers switching it off and placing your own `command` component.

## Related reading

- **Search Overview**: the four mechanisms and which one a configuration reaches.
- **Command Palette**: the ⌘K overlay, switching it off, and placing your own.
- **Full-Text Search**: `fullTextSearch` on a field, and the indexes the engine derives.
- **Content Components**: the `search-input` option table.
- **Data Tables**: the grid, its columns and the controls composed above it.
- **Data Components**: every component a `dataSource` can drive.
