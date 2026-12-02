# Web Search & Reading

> Search the web through the operator's search service, read a page as plain text, and read an RSS or Atom feed, under the same outbound guard as every request.

Three `http` operators read the web for what it says: `search` asks the operator's search service, `readPage` turns a page into text, and `readFeed` reads an RSS or Atom feed.

```yaml
- name: readPost
  type: http
  operator: readPage
  props: { url: '{{trigger.data.body.link}}', maxBytes: 524288 }
- name: summarise
  type: ai
  operator: generate
  props: { prompt: 'Summarise in three lines: {{readPost.text}}' }
```

Every request goes through the outbound guard: `SOVRIUM_EGRESS_ALLOW_HOSTS`, the proxy, and the private-address rule checked at every redirect. A failure never quotes the query or the page.

## `search`

`search` sends `query` to the SearXNG-compatible service in `SOVRIUM_SEARCH_URL`. No search vendor is built in.

```yaml
- name: findCompany
  type: http
  operator: search
  props: { query: '{{trigger.record.company}} official site', limit: 3, language: en }
```

The output is `{ results, count }`, each `{ title, url, snippet }`.

:::details Limits of `search`

- `query` renders to 1 to 400 characters, no control characters. `limit` is 1 to 20, 5 by default.
- With `SOVRIUM_SEARCH_URL` unset, the step fails naming it. A service on the same machine needs its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- The call stops after 10 seconds and reads up to 1 MiB; a non-JSON answer or a status outside 2xx fails the step.

:::

## `readPage`

`readPage` answers `{ url, status, title, text }`: the final address, the status, the `<title>`, and the readable text. Scripts never run and links are never followed.

:::details Limits of `readPage`

- Only `text/html`, `application/xhtml+xml` and `text/plain` are read.
- `maxBytes` (1024 to 5242880, 1 MiB by default) bounds the page after decompression; a larger page fails rather than being cut. So does a page of over 200,000 elements.
- `timeout` (1000 to 60000 ms, 15000 by default) covers the whole read.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not open private hosts here: list them in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- With `continueOnError`, `{{steps.readPost.response.status}}` holds a failing status.

:::

## `readFeed`

`readFeed` reads RSS or Atom into `{ url, title, link, count, items }`, each item `{ id, title, link, published, updated, summary, author }`. Pair it with `state/filterNew` on `id` to act only on new posts.

```yaml
- name: posts
  type: http
  operator: readFeed
  props: { url: 'https://blog.example.com/feed.xml', maxItems: 20 }
```

:::details What a feed reads as

- Dates are ISO 8601 UTC, or `null` for an unknown zone name such as `IST`.
- `id` is the guid, else the link, else `null`. Summaries lose their markup and stop at 2,000 characters.
- `maxItems` (1 to 1000, 100 by default) keeps the first items and sets `truncated: true`.
- A DOCTYPE is refused, and only feed and XML types are read. Size and timeout limits are those of `readPage`.

:::
