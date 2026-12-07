# Crawlers, Sitemaps & Feeds

> The machine-readable files every app serves (`/sitemap.xml`, `/robots.txt`, `/feed.xml` and each article's Markdown twin), what decides their contents, and what `sovrium build` writes.

Sovrium serves the files search engines, feed readers and AI assistants read, derived from your config. Set `BASE_URL` first: every address in them is absolute.

```sh
BASE_URL=https://example.com sovrium start
```

| Address                       | Served when                             | Contents                                                      |
| ----------------------------- | --------------------------------------- | ------------------------------------------------------------- |
| `/sitemap.xml`                | Always                                  | Each indexable page and public record; an index past 5 000    |
| `/robots.txt`                 | Always                                  | A crawl policy, AI crawlers included, and the sitemap address |
| `/feed.xml`                   | A public collection page declares `rss` | An RSS 2.0 feed of its newest records                         |
| `<article>.md`                | Every content-directory article         | The article's Markdown, without frontmatter                   |
| `/llms.txt`, `/llms-full.txt` | The app has a content-directory page    | Files for AI assistants (see **Publish llms.txt**)            |

:::details What happens without `BASE_URL`

Addresses fall back to the host the request arrived on, which behind a proxy may be unreachable. A page with no absolute `canonical` emits no `hreflang` alternates, and `sovrium start` shows one `⚠` row for a multi-language app in its startup banner. A `sovrium dev` session leaves it out.

:::

## `/sitemap.xml`

A page is listed when anyone may read it, it is not `noindex` or `sitemap: false`, and its path does not start with `/_`. Each language and each content-directory article gets its own entry. An app with a single language lists each page once, at its unprefixed address, with no alternates.

```yaml
name: my-site
pages:
  - name: Home
    path: /
    sitemap: { priority: 1.0, changefreq: weekly } # read by some engines, ignored by Google
    components:
      - { type: text, element: h1, content: 'Home' }
  - name: Thank you
    path: /thanks
    sitemap: false
    components:
      - { type: text, element: h1, content: 'Thanks for signing up' }
```

A collection page lists one entry per record a signed-out visitor could read. An article's `lastmod` comes from its front matter (`updated`, `lastmod` or `dateModified`); a record's from its `updated-at` field.

:::details Which records are listed, and when changes show

- The table's resolved `read` must be `all`, the address field readable by everyone, and at least one field open to signed-out visitors. A row-level rule applies as for a signed-out visitor; deleted records are left out; `collection.filter` applies.
- Records are read 5 001 at a time, at most ten pages per collection.
- A page declared in config carries no `lastmod`: its date is unknown, and a file's modification time is never used.
- The sitemap is cached 60 seconds. Past 5 000 addresses it becomes an index of `/sitemap-N.xml` files.

:::

## `/robots.txt`

Answer-engines that link back are allowed; crawlers that collect text for training are asked to stay away. Everything else may crawl, except paths starting with `/_`.

```text
User-agent: OAI-SearchBot
User-agent: Claude-SearchBot
User-agent: PerplexityBot
User-agent: Meta-WebIndexer
Allow: /

User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Meta-ExternalAgent
User-agent: CCBot
User-agent: Bytespider
Disallow: /

User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=no
Allow: /
Disallow: /_preview

Sitemap: https://example.com/sitemap.xml
```

A `noindex` page is not disallowed, so crawlers can fetch it and see its `noindex` tag. The policy is the same for every app, with no option to change it; `robots.txt` is a request, not access control.

## `/feed.xml` and per-page feeds

`rss` on a collection page publishes its newest records as RSS 2.0, and the page announces the feed in its head.

```yaml
pages:
  - name: Journal entry
    path: /journal/:slug
    collection: { table: entries, slugField: slug }
    rss: { limit: 25, path: /journal/feed.xml, title: Journal } # rss: true for the default 20 at /feed.xml
    components:
      - { type: text, element: h1, content: $record.title }
```

A page with no collection publishes its `markdown.file` instead: one item per `##` heading, dated by the date in the heading (`## v1.4.0 (26 October 2026)`). A heading without a date carries the build date.

:::details Who a feed is built for, and when it is refused

- `sovrium validate` refuses a `path` another feed uses, `/feed.xml` included, naming both pages.
- Only a page anyone may open publishes a feed. A gated page's feed address answers 404, never 403.
- Records are read as a signed-out visitor: rows and fields she may not read, and trashed records, are left out. A table closed to her gives an empty channel.
- Several pages without a `path` share `/feed.xml`; the first public one builds it.

:::

## Markdown twins

Append `.md` to an article's address, or ask with `Accept: text/markdown`, to get its Markdown. Each article links its twin in its head for AI assistants.

```sh
curl https://example.com/docs/getting-started.md
```

:::details Caching and indexing of twins

- An article the visitor may not read answers 404 in both forms. A restricted article's twin is `private, no-cache`; a public one is cached five minutes.
- Both forms carry `Vary: Accept`. An article on a `noindex` page sends `X-Robots-Tag: noindex`, which a static host cannot.

:::

## What `sovrium build` writes

A static build writes every public page, and these files around it, with its origin from `SOVRIUM_BASE_URL`:

| File                           | Written when                           |
| ------------------------------ | -------------------------------------- |
| `sitemap.xml`, `sitemap-N.xml` | `SOVRIUM_GENERATE_SITEMAP=true`        |
| `blog/<slug>.html`, …          | A record the sitemap lists             |
| `robots.txt`                   | `SOVRIUM_GENERATE_ROBOTS=true`         |
| `llms.txt`, `llms-full.txt`    | The app would serve them               |
| `<article>.md`                 | Every public content-directory article |

With the sitemap on, the build reads records from `DATABASE_URL` under the rules above and writes each record's page where the sitemap lists it.

:::details What the build does not write

- `feed.xml`: feeds exist only on a running server.
- Record pages for a collection whose route has more than one parameter besides `:lang`.
- Any record page when the sitemap is off.

:::

## Related reading

- **SEO & Metadata**: `noindex`, `canonical` and the social tags a crawler reads from each page.
- **Publish llms.txt**: the index and corpus files for AI assistants.
- **Languages**: the language codes `hreflang` alternates are built from.
- **Markdown & Content Directories**: content directories and their articles.
- **Environment variables**: `BASE_URL` and the build variables.
