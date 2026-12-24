# Web Search & Reading

> Search the web through the operator's search service, read a page as plain text, and read an RSS or Atom feed, under the same outbound guard as every request.

Use when the person asks: "find each new lead's company website", "summarise the article someone sent us", "post new blog articles from this feed", "watch a competitor's news feed".

## Operation

No operation ships for this yet: edit the config below.

## Config

Three `http` operators: `search` asks the operator's search service, `readPage` turns a page into text, `readFeed` reads an RSS or Atom feed.

```yaml
automations:
  - name: read-the-web
    trigger: { type: cron, expression: 'every day at 07:00' }
    actions:
      - name: findCompany
        type: http
        operator: search
        props: { query: 'Riverside Studio official site', limit: 3, language: en }
      - name: readPost
        type: http
        operator: readPage
        props: { url: 'https://blog.example.com/latest', maxBytes: 524288 }
      - name: posts
        type: http
        operator: readFeed
        props: { url: 'https://blog.example.com/feed.xml', maxItems: 20 }
```

## Constraints

- Every request goes through the outbound guard: `SOVRIUM_EGRESS_ALLOW_HOSTS`, the proxy, and the private-address rule checked at every redirect. A failure never quotes the query or the page.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not open private hosts here: list them in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

## Constraints on `search`

- Sends `query` to the SearXNG-compatible service in `SOVRIUM_SEARCH_URL`. No search vendor is built in. Unset, the step fails naming it. A service on the same machine needs its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- `query` renders to 1 to 400 characters, no control characters. `limit` is 1 to 20, 5 by default.
- Output: `{ results, count }`, each `{ title, url, snippet }`.
- The call stops after 10 seconds and reads up to 1 MiB; a non-JSON answer or a status outside 2xx fails the step.

## Constraints on `readPage`

- Output: `{ url, status, title, text }`: the final address, the status, the `<title>`, and the readable text, read as `{{readPost.text}}`. Scripts never run and links are never followed.
- Only `text/html`, `application/xhtml+xml` and `text/plain` are read.
- `maxBytes` (1024 to 5242880, 1 MiB by default) bounds the page after decompression; a larger page fails rather than being cut. So does a page of over 200,000 elements.
- `timeout` (1000 to 60000 ms, 15000 by default) covers the whole read.
- With `continueOnError`, `{{steps.readPost.response.status}}` holds a failing status.

## Constraints on `readFeed`

- Output: `{ url, title, link, count, items }`, each item `{ id, title, link, published, updated, summary, author }`. Pair it with `state/filterNew` on `id` to act only on new posts.
- Dates are ISO 8601 UTC, or `null` for an unknown zone name such as `IST`.
- `id` is the guid, else the link, else `null`. Summaries lose their markup and stop at 2,000 characters.
- `maxItems` (1 to 1000, 100 by default) keeps the first items and sets `truncated: true`.
- A DOCTYPE is refused, and only feed and XML types are read. Size and timeout limits are those of `readPage`.

## Prove it live

With a `run.json` of `{ "trigger": {} }`, `sovrium automations test read-the-web --input run.json` runs it now; the run shows the search results, the page text and the feed items.
