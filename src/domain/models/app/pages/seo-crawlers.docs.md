# Crawlers, Sitemaps & Feeds

> The files every app serves to crawlers (`/sitemap.xml`, `/robots.txt`, Markdown twins), what fills them, and what `sovrium build` writes.

Use when the person asks: "submit the site to Google", "leave the thank-you page out of the sitemap", "stop AI companies training on the site", "export the site as static files".

## Operation

No operation ships for this yet: edit the config below. `BASE_URL` is an environment variable: no operation sets it.

## Config

```yaml
pages:
  - name: home
    path: /
    sitemap: { priority: 1.0, changefreq: weekly } # read by some engines, ignored by Google
    components: [{ type: text, element: h1, content: Home }]
  - name: thanks
    path: /thanks
    sitemap: false # left out of /sitemap.xml
    components: [{ type: text, element: h1, content: Thanks for signing up }]
```

## Constraints

- Set the environment variable `BASE_URL=https://example.com` first: every address in these files is absolute. Without it, addresses fall back to the request's host (unreachable behind some proxies), a page with no absolute `canonical` emits no `hreflang`, and `sovrium start` shows one `⚠` row for a multi-language app.
- `/sitemap.xml` lists a page when anyone may read it, it is not `noindex` or `sitemap: false`, and its path does not start with `/_`. Each language and content-directory article gets its own entry; a single-language app lists each page once, unprefixed.
- A collection page lists one entry per record a signed-out visitor could read: the table's `read` is `all`, the address field and at least one field open to her, row rules and `collection.filter` applied, deleted records out. Records are read 5,001 at a time, at most ten pages per collection.
- `lastmod`: an article's frontmatter `updated`, `lastmod` or `dateModified`; a record's `updated-at` field. A config page carries none.
- The sitemap is cached 60 seconds. Past 5,000 addresses it becomes an index of `/sitemap-N.xml` files.
- `/llms.txt` and `/llms-full.txt`: **Publish llms.txt**. `/feed.xml`: **RSS Feeds**.

## Constraints on `/robots.txt`

- Allowed: answer-engines that link back (`OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Meta-WebIndexer`).
- Asked to stay away: training crawlers (`GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `Meta-ExternalAgent`, `CCBot`, `Bytespider`).
- Everyone else may crawl except paths starting with `/_`, under `Content-Signal: search=yes, ai-input=yes, ai-train=no`, with the sitemap address.
- The policy is the same for every app, with no option. A `noindex` page is not disallowed, so crawlers see its tag. `robots.txt` is a request, not access control.

## Constraints on twins and builds

- `/docs/getting-started.md`, or `Accept: text/markdown`, answers an article's Markdown without frontmatter; each article links its twin. A restricted article's twin is `private, no-cache` (`404` to anyone who may not read it); a public one is cached five minutes. Both forms carry `Vary: Accept`; a `noindex` page's twin sends `X-Robots-Tag: noindex`.
- `sovrium build` takes its origin from `SOVRIUM_BASE_URL`. It writes `sitemap.xml` and record pages with `SOVRIUM_GENERATE_SITEMAP=true` (reading `DATABASE_URL`), `robots.txt` with `SOVRIUM_GENERATE_ROBOTS=true`, `llms.txt` when served, and every public article's `.md`.
- Not written: `feed.xml`; record pages of a route with more than one parameter besides `:lang`; any record page when the sitemap is off.

## Prove it live

`curl https://example.com/sitemap.xml` lists `/` and not `/thanks`.
