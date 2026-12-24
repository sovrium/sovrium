# RSS Feeds

> Publish a collection's newest records, or a changelog page's sections, as an RSS 2.0 feed with `rss`.

Use when the person asks: "an RSS feed for the blog", "let people follow our changelog in their feed reader", "a separate feed for the journal".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: entries
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: slug, type: single-line-text },
      ]
    permissions: { read: all }
pages:
  - name: journal-entry
    path: /journal/:slug
    collection: { table: entries, slugField: slug }
    rss: { limit: 25, path: /journal/feed.xml, title: Journal } # rss: true for 20 items at /feed.xml
    components: [{ type: text, element: h1, content: $record.title }]
```

## Constraints

- The page announces its feed in its head.
- A page with no collection publishes its `markdown.file` instead: one item per `##` heading, dated by the date in the heading (`## v1.4.0 (26 October 2026)`). A heading without a date carries the build date.
- Only a page anyone may open publishes a feed. A gated page's feed address answers `404`, never `403`.
- Records are read as a signed-out visitor: rows and fields she may not read, and trashed records, are left out. A table closed to her gives an empty channel.
- Several pages without a `path` share `/feed.xml`; the first public one builds it.
- Refused by `sovrium validate`, naming both pages: a `path` another feed uses, `/feed.xml` included.
- Feeds exist only on a running server: `sovrium build` writes no `feed.xml`.

## Prove it live

`curl /journal/feed.xml` answers an RSS 2.0 channel titled Journal with up to 25 items.
