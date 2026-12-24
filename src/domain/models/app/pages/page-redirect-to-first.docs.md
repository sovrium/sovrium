# Redirect to the First Record

> Open a collection path, such as `/products`, straight on its first row with `redirectToFirst`.

Use when the person asks: "/products should open the first product", "skip the empty index page", "land on the first project that has something in it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: products
    fields: [{ id: 1, name: name, type: single-line-text }]
pages:
  - name: products-index
    path: /products
    redirectToFirst: { hrefTemplate: '/products/{name}' } # filled from the first row
    components:
      - type: list
        dataSource: { system: { endpoint: /api/tables/products/records, rowsKey: records } }
        listDisplay: { itemTemplate: { title: $record.name }, emptyMessage: No products yet }
  - {
      name: product-detail,
      path: '/products/:name',
      components: [{ type: text, content: $param.name }],
    }
```

## Constraints

- The path answers `302` to the first row the visitor may read. Use it when the navigation already lists every object.
- When the rows carry a `rowCount` (as a list of tables does), the first row counting more than zero is chosen; when none does, the first row.
- With no row at all, the page renders its empty message.
- Refused at startup: a page without a list source (a component's `system` data source, or a page `dataSource` in `list` mode).
- Refused at startup: an `hrefTemplate` with no `{field}` placeholder.

## Prove it live

`curl -I /products` answers `302` with `Location: /products/<first name>`; with no product, `/products` shows "No products yet".
