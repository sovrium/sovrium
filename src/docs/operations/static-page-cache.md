# Static Page Cache

> Pages whose HTML is the same for every visitor render once and are served from memory to anonymous visitors, with the cache headers a CDN sees.

Use when the person asks: "make my public pages faster", "why is this page not cached", "what does X-Render-Cache mean", "turn the page cache off".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Tune it

```bash
export ECO_PAGE_CACHE=on          # default on; off opts out
export ECO_PAGE_CACHE_MAX_MB=64   # byte budget, in megabytes
```

A page whose HTML is the same for every visitor, such as a pricing or about page, renders once and is served from memory to anonymous visitors. You declare nothing: Sovrium decides which pages are cacheable. Operators opt out; they never opt in.

## Constraints

- Signed-in and preview requests, and any request carrying a session cookie, an API key or an `Authorization` header, never use the cache.
- Past the budget, the least recently served pages are evicted. A page larger than the whole `ECO_PAGE_CACHE_MAX_MB` budget is not cached.
- A config change empties the cache, and a page built from a `contentDir` refreshes when you edit, add or remove an article.
- Cached: a public page whose HTML cannot vary by request, and a page whose only outside input is its `contentDir` of markdown files.
- Components placed with `$ref` or `component`, and every breakpoint's `responsive.<breakpoint>.children`, count as part of the page.

## Constraints on pages never cached

A page with non-public access, a collection, a data source or file source, a code block built from rows (`contentFrom`), a form field whose choices come from a source (`optionsSource`), presence, an invitation page, a data-bound sidebar, a form prefilled from `$query.<name>` or `$now`, a `$app.origin` reference, a comment thread or comment count (hidden while empty included), or a parameterised route with no `contentDir`.

## Constraints on the headers a CDN sees

Every page carries `X-Render-Cache: hit | miss | bypass` and a `Cache-Control` header:

- `public, max-age=300` with a weak `ETag`: a cached page.
- `public, no-cache` with a weak `ETag`: an anonymous page that reads table data (a comment thread or count included), or one that differs by reader (a component shown only to signed-in readers, some roles, a capability or a `$user` condition, and the `auth.landingPath` page). A browser asks again on every visit and gets `304 Not Modified` while nothing changed.
- `public, max-age=60, stale-while-revalidate=300`: other anonymous pages that cannot be cached.
- `private, no-store`: an invitation page, always.
- `private, no-cache`: a signed-in or preview render, and any request that carried a credential.

Without `BASE_URL`, an instance that answers any host (behind a proxy, or bound beyond `localhost`) sends its public pages and feed as private, so a shared cache never serves one host's links under another. The `public` values above then read `private`, with the same freshness and `Vary: Host, X-Forwarded-Host`. Declare `BASE_URL` to let a CDN cache them.

## Prove it live

```bash
curl -sI https://app.example.com/pricing | grep -i x-render-cache
```

The second request prints `X-Render-Cache: hit` for a cacheable page.

## Next

- **Ecoconception**: the full `ECO_*` contract.
- **Answers Kept Between Writes**: what is kept for signed-in readers.
