---
name: sovrium-performance
description: 'Use when a Sovrium app is slow or heavy and the cause has to be found and fixed: it measures first, then picks the lever (the page cache, images, islands, pagination, views, the ECO_* levers, the database, local-first AI). Use for "this page is slow", "the site feels heavy", caching, a slow list, an image too big, an ecoconception review. Not for Core Web Vitals targets, titles and share images (`sovrium-seo-geo`), nor one page''s layout (`sovrium-pages`).'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium performance

Measure first. The levers are few and named, and the response headers say what the server did.

## With only the edit operations

No operation changes caching, images or data loading. Say plainly you cannot measure or tune the app here. Call only the tools you were given.

## In a terminal: the loop

1. Name the slow pages and who visits: anonymous or signed in, phone or desktop.
2. Measure each page: `curl -sI <url>` (anonymously, then signed in), and `curl -s -o /dev/null -w '%{size_download} %{time_starttransfer} %{time_total}\n' <url>`.
3. Read `X-Render-Cache` (`hit`, `miss` or `bypass`), `Cache-Control` and `ETag`. They say whether the page came from the cache.
4. Pick one lever below; write its expected effect first.
5. Edit the config, or hand the operator the environment change. Run `sovrium validate`.
6. Measure again, the same way. Record before and after.
7. One browser pass: the page still works for its roles, images load, nothing shifts.

With no running app, call each finding a hypothesis and give the command that would confirm it.

Manual, in a terminal: `sovrium docs operations/ecoconception`, `sovrium docs env <NAME>`.

## Levers, biggest first

- A page with `X-Render-Cache: bypass` is rendered per request by design (it binds table data, is not public, has a `:param` path). Find what keeps it out before touching anything. Turning a cache on does not fix it.
- A large table on one page: add `pagination.pageSize` (or a `limit`) to the binding.
- A slow filter or sort that only an API caller makes: describe it as a view, so the engine indexes it.
- A big text search: mark the long text field `fullTextSearch: true`.
- Never request `?format=avif`: AVIF answers 400. Name no format and let the server send WebP.
- Request the size the layout draws (`?width=…`). Only the first large image loads eagerly; every image has `width` and `height`.
- Place an interactive component (grid, calendar, chart, editor, chat) only where the page needs it.
- Add no refresh setting: a bound page follows its tables on its own.

## Rules

- The app config has no `eco` key and no performance key. Eco posture is the operator's `ECO_*` variables (`ECO_MODE` sets it). Read each one's values with `sovrium docs env <NAME>`; never quote a default from memory.
- PostgreSQL (`DATABASE_URL`) is for concurrent writers.
- AI calls go local-first through the provider precedence; never hard-code a cloud provider.
- `X-Eco-Index` grades response bytes only, not carbon. A "green" badge needs a measured figure beside it.
- Sovrium promises no byte or time budget for pages. Never quote one.
- Never claim an improvement you did not measure again under the same conditions.

## Report

Each finding: rule, page, evidence, smallest fix, who changes it, confidence. End with `Decisions to record: <title — touches>`, or `Decisions to record: none`.

## References

- [references/review-checklist.md](references/review-checklist.md): every rule id, the report template.
- [references/page-cache-and-rendering.md](references/page-cache-and-rendering.md): what keeps a page out of the cache.
- [references/images.md](references/images.md): formats, sizes, loading.
- [references/data-and-queries.md](references/data-and-queries.md): lists, search, views.
- [references/eco-levers.md](references/eco-levers.md): each `ECO_*` lever.
- [references/measure.md](references/measure.md): measuring recipes.
- [references/sources.md](references/sources.md): sources.
