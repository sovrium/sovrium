# Search Result Lists

> The `list` component's `listDisplay`: one item per record from a template, with image, badge, metadata, highlighted matches and load-more.

Use when the person asks: "show results with a picture and the price", "highlight the words I searched", "load more results as I scroll", "say No products found when nothing matches".

## Operation

`add_page` with `pattern: list` draws a table's records on a new page:

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Products"}'
```

Its item template has no operation yet: edit the config.

## Config

```yaml
tables:
  - name: products
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: description, type: long-text }
      - { id: 3, name: thumbnail, type: single-attachment }
      - { id: 4, name: category, type: single-line-text }
      - { id: 5, name: price, type: currency, currency: EUR }
pages:
  - name: products
    path: /products
    components:
      - type: list
        dataSource: { table: products, mode: search, searchFields: [name, description] }
        listDisplay:
          itemTemplate:
            title: $record.name
            subtitle: $record.description
            image: $record.thumbnail
            badge: $record.category
            metadata: [{ field: price, format: currency }]
          emptyMessage: No products found
          loadMore: infinite
          highlight: true # wraps matched terms; off by default
          divider: true
          maxItems: 50
```

<!-- sovrium:options ListDisplaySchema depth=2 -->

## Constraints

- A field the reader may not read is neither searched nor shown.
- `highlight` is off by default.
- Every page also gets the ⌘K palette: **Command Palette**.

## Prove it live

Type "walnut" on `/products`: matching items show their picture and price in euros, with "walnut" highlighted.
