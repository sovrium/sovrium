# Search as You Type

> A list that filters across chosen fields while the visitor types, with `dataSource.mode: search`.

Use when the person asks: "a search box over the articles", "find a client as I type", "search titles and summaries".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: articles
    fields:
      [{ id: 1, name: title, type: single-line-text }, { id: 2, name: summary, type: long-text }]
pages:
  - name: articles
    path: /articles
    components:
      - type: list
        dataSource: { table: articles, mode: search, searchFields: [title, summary], limit: 20 }
```

## Constraints

- `mode: search` draws its own search box, wherever the component is placed.
- Up to 100 rows, the browser searches them. Past that, each query goes to the database, by word over a `fullTextSearch` field (**Search Overview**).
- The search matches only fields the reader may read.
- To narrow a table or several components from one box instead, use a `search-input` that publishes to a channel (**Filter Controls on a Page**).

## Prove it live

Type "invoice" in the box on `/articles`: only articles whose title or summary holds the word stay listed.
