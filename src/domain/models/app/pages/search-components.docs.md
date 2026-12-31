# Search Components

> The `search-input` box and its roles: narrowing the components on its channel, searching the app's pages (`scope: page`), or searching records across tables.

Use when the person asks: "a search box above the product list", "search the whole website", "intranet search that only finds pages I may open", "search clients and invoices from one box".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: products
    fields:
      [{ id: 1, name: name, type: single-line-text }, { id: 2, name: description, type: long-text }]
pages:
  - name: products
    path: /products
    components:
      - type: search-input
        publishes: { bindTo: products, param: q } # narrows every component on the channel
        minQueryLength: 2 # below it, the components show every row
        placeholder: Search products...
      - type: list
        dataSource: { table: products, bindTo: products, sharedFilter: {} }
        listDisplay: { itemTemplate: { title: $record.name, subtitle: $record.description } }
  - name: home
    path: /
    components:
      - {
          type: search-input,
          scope: page,
          index: session,
          placeholder: Search the intranet...,
          maxResults: 10,
        }
```

## Constraints

- Declare exactly one role: `publishes`, `scope: page`, or `scope: records` with `tables` (results grouped by table; options in **Content Components**).
- A publishing box sends its term 250 ms after the last keystroke, at once on Enter or a paste. The channel answers what the records API's `?q=` matches, combined with every other control on it.
- The library block `block/data-table-toolbar` places a box with a facet, a filter bar, Export and New.
- Refused: both `publishes` and a `scope`, or neither; `scope: records` without `tables` or naming a table the app lacks.
- Refused at load: `scope: subscribers` (the message names `publishes`); a `search` key on a data component.
- A key of the other role is ignored: `maxResults` on a publishing box, `minQueryLength` under `scope: page`.
- The box stops at the length its list accepts: 500 characters over a table, 200 in the console.

## Constraints on `scope: page`

- It searches page text in a results panel; arrow keys, Enter and Escape drive it. Its index is built once one such box exists anywhere in the app.
- `index: public` (default) uses `/sovrium-search/index.json`: `sovrium build` writes it into the site, `sovrium start` into `SOVRIUM_DATA_DIR`, never `public/`. It leaves out pages behind `access`, paths starting with `/_`, and the header, navigation and footer (only each page's `<main>` is read).
- `index: session` asks `GET /api/search/pages?q=`, answering the pages and articles the reader may open: titles and written text up to the first 16 KB, never record values, data-bound parts or parts under `visibility`. A page embedding a form she may not use is left out. At most ten results, `Cache-Control: private`.
- Rename the panel's words with `sovrium.search.searching`, `sovrium.search.noResultsFor`, `sovrium.search.resultCount` and `sovrium.search.resultCountOne`.

## Prove it live

Type "oak" in the box on `/products`: only products whose name or description holds "oak" stay listed.
