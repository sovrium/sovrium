# Publishing Workflow

> **Feature Area**: Pages — CMS Publishing (draft/published status, slugs, categories/tags, RSS)
> **Schema**: `src/domain/models/app/pages/page.ts` → `PageSchema.collection`, `PageSchema.rss`
> **E2E Specs**: `specs/pages/access/publishing.spec.ts`

---

## Overview

Sovrium provides a convention-based publishing workflow for CMS content. Rather than building a proprietary publishing system, Sovrium leverages existing table features (select fields, datetime fields, unique constraints) with conventions that the page renderer understands. A `status` select field controls visibility, a `published_at` datetime field tracks publication time, and a `slug` text field generates URL-safe paths. Categories and tags are plain text fields cross-referenced from nested `dataSource.filter` expressions. RSS is a single boolean (or `{ limit }`) on the collection page config. No special "content type" system needed — any table can be a content source.

**Competitive Context**:

- **WordPress**: Built-in post status (draft/published/scheduled/pending), slug management, categories, tags, RSS — but monolithic PHP system
- **Webflow CMS**: Draft/staged/published status, auto-slug generation, RSS per collection — but vendor-locked
- **Ghost**: Full publishing workflow with scheduling, tags, authors, RSS, JSON-LD — but separate CMS platform
- **Notion (published)**: Simple toggle between draft/published — limited CMS features
- **Strapi/Directus**: Headless CMS with draft/publish states — but separate backend system

**Sovrium Approach**: Publishing is a **convention over configuration** pattern built entirely on existing primitives. A table with a `status` select field, a `slug` text field, and a `published_at` datetime field automatically gains CMS capabilities when used with collection pages. Categories and tags use plain text fields filtered via cross-table `$record.*` substitution. RSS is a single property on the collection page config.

---

## US-PAGES-ACCESS-PUBLISHING: Publishing Workflow

**As a** developer,
**I want to** control visibility, URLs, taxonomy, and feed generation for collection content using existing table primitives,
**so that** I can ship a full blog/CMS — draft/published gating, auto-slugs, category/tag listings, and an RSS feed — without any CMS-specific subsystem.

### Configuration

```yaml
name: my-blog
auth:
  strategies:
    - type: emailAndPassword

tables:
  - name: categories
    fields:
      - name: name
        type: single-line-text
      - name: slug
        type: single-line-text
      - name: description
        type: single-line-text
    unique:
      - fields: [slug]

  - name: tags
    fields:
      - name: name
        type: single-line-text
      - name: slug
        type: single-line-text
    unique:
      - fields: [slug]

  - name: posts
    fields:
      - name: title
        type: single-line-text
      - name: slug
        type: single-line-text
      - name: body
        type: rich-text
      - name: excerpt
        type: single-line-text
      - name: status
        type: single-select
        options: [draft, published, archived]
      - name: published_at
        type: datetime
      - name: category
        type: single-line-text
    unique:
      - fields: [slug]

pages:
  # Public listing — only published posts
  - id: '1'
    name: blog
    path: /blog
    components:
      - type: container
        element: section
        dataSource:
          table: posts
          filter:
            - { field: status, operator: eq, value: published }
          sort:
            - { field: published_at, direction: desc }
        children:
          - type: text
            element: h2
            content: '$record.title'

  # Collection page with published filter + RSS
  - id: '2'
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - { field: status, operator: eq, value: published }
    rss: true
    meta:
      title: '$record.title - My Blog'
      description: '$record.excerpt'
    components:
      - { type: text, element: h1, content: '$record.title' }
      - { type: text, element: p, content: '$record.body' }

  # Category listing with nested $record.* filter
  - id: '5'
    name: blog-category
    path: /blog/category/:slug
    collection:
      table: categories
      slugField: slug
    meta:
      title: '$record.name - Blog Categories'
      description: '$record.description'
    components:
      - { type: text, element: h1, content: 'Category: $record.name' }
      - type: list
        props: { id: category-posts-list }
        dataSource:
          table: posts
          filter:
            - { field: status, operator: eq, value: published }
            - { field: category, operator: eq, value: '$record.name' }
          sort:
            - { field: published_at, direction: desc }
          pagination: { pageSize: 10, style: numbered }
        children:
          - type: text
            element: h2
            children:
              - type: link
                props: { href: '/blog/$record.slug' }
                content: '$record.title'

  # Tag listing
  - id: '6'
    name: blog-tag
    path: /blog/tag/:slug
    collection:
      table: tags
      slugField: slug
    meta:
      title: 'Tagged: $record.name'
    components:
      - { type: text, element: h1, content: 'Tag: $record.name' }
      - type: list
        props: { id: tag-posts-list }
        dataSource:
          table: posts
          filter:
            - { field: status, operator: eq, value: published }
          sort:
            - { field: published_at, direction: desc }
          pagination: { pageSize: 10, style: numbered }
        children:
          - { type: text, element: h2, content: '$record.title' }
```

#### RSS with Custom Limit

```yaml
pages:
  - id: '2'
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - { field: status, operator: eq, value: published }
    rss:
      limit: 25
```

#### Generated RSS Output

When `rss: true` is set on a collection page, Sovrium generates a `/feed.xml` endpoint with channel metadata driven by the rss page's `meta.title` / `meta.description` (with `$t:` resolved against `app.languages.default`) — falling back to `app.name` / `app.description` when that meta carries a per-record `$record.*` token (meaningless for a shared feed) or the page declares no meta — and one `<item>` per published record (sorted by `published_at desc`, capped at `rss.limit` or the 20-item default).

#### RSS from a single markdown-file page (no collection)

A feed does not require a database table. When `rss` is set on a single `markdown: { file }` page that has **no** `collection` (e.g. a changelog or a release-notes page), Sovrium sources one `<item>` per level-2 (`## `) heading in the markdown file — the changelog/blog convention where each `## vX.Y.Z — date` section is a feed entry.

```yaml
name: my-project
description: Release notes syndicated from a single markdown file.

pages:
  - id: '1'
    name: changelog
    path: /changelog
    components: []
    markdown:
      file: content/changelog/en.md
    rss: true # → /feed.xml, one <item> per `## ` release section
```

Per-item mapping for the markdown source:

| Feed element                      | Value                                                                                                                                                                                                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<title>`                         | The `## ` heading text (e.g. `v0.11.0 — 17 June 2026`)                                                                                                                                                                                                      |
| `<link>` / `<guid>`               | `${baseUrl}${page.path}#${headingSlug}` — `headingSlug` is the SAME slug the on-page anchor uses (`slugify` in `markdown-it-renderer.ts`), so the link jumps to that release                                                                                |
| `<pubDate>`                       | RFC-822 date parsed from the trailing date phrase in the heading (after the `—`/`-`); falls back to the channel build date when the heading has no parseable date                                                                                           |
| `<description>`                   | The section body (markdown between this `##` and the next `##`) as plain text (`markdownToText`), truncated to a sane length                                                                                                                                |
| Channel `<title>`/`<description>` | The page's `meta.title` / `meta.description` (`$t:` resolved against `app.languages.default`), falling back to `app.name` / `app.description` when the meta is absent or carries a `$record.*` token (shared across readers, as with the collection source) |

`rss.limit` caps the number of items (newest first — items in document order, which for a changelog is already newest-first). Where it lives: heading extraction + `slugify` in `src/infrastructure/markdown/markdown-it-renderer.ts`, `markdownToText` in `src/domain/kernel/markdown/markdown-to-text.ts`, `formatRfc822` / `buildRssFeedXml` / `findRssPage` / `resolveRssLimit` in `src/domain/models/app/pages/rss-feed-builder.ts`, and the `markdown.file` resolution (against `SOVRIUM_CONTENT_DIR`) in `src/presentation/render/markdown/markdown-page-resolver.ts`.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                                                           | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PUBLISHING-001                      | Collection page with `filter: status eq published` only serves published records                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PUBLISHING-002                      | Draft records return 404 on collection page in production mode                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-PUBLISHING-003                      | Authenticated users with `admin` or `editor` role can view draft records via preview                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-PUBLISHING-004                      | `published_at` field stores the datetime when status first changed to `published`                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-PUBLISHING-005                      | Setting status back to `draft` removes the record from public listing                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-PUBLISHING-006                      | Slug is auto-generated from title in kebab-case (e.g., "My Post" -> "my-post")                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-PUBLISHING-007                      | Slug uniqueness enforced by table unique constraint                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PUBLISHING-008                      | Slug format validated: lowercase, hyphens, no special characters                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PUBLISHING-009                      | Duplicate slug on insert returns constraint violation error (409 + CONFLICT envelope)                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-PUBLISHING-010                      | Category page uses collection on `categories` table with nested `dataSource` filter                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PUBLISHING-011                      | Nested `dataSource.filter` can reference parent `$record.*` for cross-table filtering                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-PUBLISHING-012                      | Tag listing page follows same pattern with `tags` table collection                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-PUBLISHING-013                      | Category and tag pages support pagination on filtered post lists                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PUBLISHING-014                      | `rss: true` on collection page generates a `/feed.xml` endpoint                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-PUBLISHING-015                      | RSS feed includes title, description, link, pubDate per item from record fields                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-PUBLISHING-016                      | RSS feed respects the collection's published-only filter                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-PUBLISHING-017                      | RSS `<channel>` is populated from app name and description metadata                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PUBLISHING-018                      | `rss.limit` controls the maximum number of items in the feed (default: 20)                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLISHING-019                      | `rss` on a single `markdown: { file }` page (no `collection`) emits one `<item>` per level-2 (`## `) heading: `<title>` = heading text, `<link>`/`<guid>` = `${baseUrl}${page.path}#${headingSlug}` (on-page anchor slug), `<pubDate>` from the heading date, `<description>` = section body as plain text          | ✅     |
| APP-PAGES-PUBLISHING-020                      | RSS `<channel>` `<title>`/`<description>` are driven by the rss page's `meta.title`/`meta.description` (with `$t:` resolved against `app.languages.default`), falling back to `app.name`/`app.description` when the meta carries a `$record.*` token or the page declares no meta                                   | ✅     |
| APP-PAGES-PUBLISHING-021                      | A `$t:`-keyed rss page `meta.title` resolves to the default-locale value in the feed `<channel>` (a shared feed resolves against `app.languages.default`)                                                                                                                                                           | ✅     |
| APP-PAGES-ACCESS-PUBLISHING-REGRESSION        | Consolidated end-to-end regression covering all 18 publishing behaviours across separate server contexts                                                                                                                                                                                                            | ✅     |
| APP-PAGES-PUBLISHING-022                      | A page that declares `rss` and publishes the feed served at its address carries one `<link rel="alternate" type="application/rss+xml">` in its head, whose `href` resolves to that address (`/feed.xml`, or the page's `rss.path`) and whose `title` is the feed's channel title; a page without `rss` carries none | ✅     |
| APP-PAGES-ACCESS-PUBLISHING-REGRESSION-2      | A feed reader discovers the feed from the page that publishes it                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PUBLISHING-023                      | A feed declared only by a page behind `access` answers 404 to an anonymous reader, and none of its items reach the response                                                                                                                                                                                         | ✅     |
| APP-PAGES-PUBLISHING-024                      | The feed is built from the first public page declaring `rss`; a page behind `access` declaring `rss` before it contributes nothing                                                                                                                                                                                  | ✅     |
| APP-PAGES-PUBLISHING-025                      | A signed-in reader who may open the gated page still gets no feed from it: the feed is public-only                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-ACCESS-PUBLISHING-FEED-REGRESSION   | A newsroom publishes only its public collection as a feed                                                                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-PUBLISHING-026                      | `rss.title` and `rss.description` name the feed of a collection page whose title names one record                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-ACCESS-PUBLISHING-REGRESSION-3      | A feed reader subscribes to a publication under its own name                                                                                                                                                                                                                                                        | [ ]    |
| APP-PAGES-PUBLISHING-027                      | The feed leaves out a row the table's row-level read rule hides from an anonymous reader                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-PUBLISHING-028                      | The feed describes an item only with fields an anonymous reader may read                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-PUBLISHING-029                      | The feed leaves out a trashed row                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-PUBLISHING-030                      | The feed of a public page over a table an anonymous reader may not read carries none of its rows                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PUBLISHING-031                      | The feed of a public page over a table whose every field is closed to an anonymous reader carries none of its rows: no item, no address, not an empty item standing for a row she may not list                                                                                                                      | ✅     |
| APP-PAGES-PUBLISHING-032                      | The feed of a collection filtered on a count or a lookup an anonymous reader may not read lists her what the records API answers that filter for her: no item for a row the withheld value alone would select                                                                                                       | ✅     |
| APP-PAGES-PUBLISHING-033                      | The feed of a page served from a folder of articles links each item to an address that exists: the slug resolved, the index article at the bare path, the heading as the anchor                                                                                                                                     | ✅     |
| APP-PAGES-PUBLISHING-034                      | With `BASE_URL` set, the channel link, the feed's own address and every item link are built on it; the address the request came in on is used only when it is unset                                                                                                                                                 | ✅     |
| APP-PAGES-ACCESS-PUBLISHING-FEED-REGRESSION-2 | A public feed carries no row, field or trashed story a guest may not read                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-PUBLISHING-035                      | A page declaring `rss.path` publishes its own feed at that address, `200 application/rss+xml`, named after its `rss.title` and carrying its own items, the feed's `atom:link` naming that address                                                                                                                   | ✅     |
| APP-PAGES-PUBLISHING-036                      | The first public page declaring `rss` without a `path` keeps publishing `/feed.xml`, unchanged by a second feed beside it                                                                                                                                                                                           | ✅     |
| APP-PAGES-PUBLISHING-037                      | Each page declaring `rss` announces its own feed in its head: a page with `rss.path` links that address, the page publishing `/feed.xml` links `/feed.xml`                                                                                                                                                          | ✅     |
| APP-PAGES-PUBLISHING-038                      | The feed address a page behind `access` names answers 404 to every reader, signed in or not, while the public feeds beside it are served                                                                                                                                                                            | ✅     |
| APP-PAGES-PUBLISHING-039                      | `sovrium validate` refuses a `rss.path` another page's feed already uses, `/feed.xml` included, naming both pages and the address; two pages declaring `rss` with no `path` still pass, the first public one building `/feed.xml`                                                                                   | ✅     |
| APP-PAGES-PUBLISHING-040                      | A `markdown: { file }` feed reads a heading date after a dash, a middle dot or a comma, or in parentheses, as `26 October 2026` or `2026-10-26`, and writes that day at 00:00 UTC under any server time zone; an undated heading gets the channel build date                                                        | ✅     |
| APP-PAGES-PUBLISHING-041                      | The feed of a `markdown: { file }` page whose file's real location is outside the project folder answers 404, as when the file does not exist; a link to a file of the project publishes its entries                                                                                                                | ✅     |

### A feed named on its own (`APP-PAGES-PUBLISHING-026`)

The feed of a collection page takes its channel name from the page's `meta.title` — and a collection page's title names one record (`$record.title · Field Notes`), so the feed falls back to the app's `name`, a slug: the blog template's feed is announced as `field-notes`. `rss.title` and `rss.description` name the feed itself, take precedence over the page's meta, and accept a `$t:` key resolved against the default language. Without them, the feed uses the page's meta when it names no record, then the app's `name` and `description`.

### A public feed carries only what a guest may read (`APP-PAGES-PUBLISHING-027` … `-030`)

A public page does not make its table public. The feed is read by visitors with no session, so its
rows pass the gates the records API applies to such a reader: a row the table's row-level read rule
hides from a guest is left out (`-027`), an item is described only with fields a guest may read
(`-028`), a trashed row is never published (`-029`), and a table a guest may not read publishes none
of its rows (`-030`).

### Only public pages feed readers (`APP-PAGES-PUBLISHING-023` … `-025`)

`/feed.xml` is one document per app, served to anyone with
`Cache-Control: public`, and exists to be polled by feed readers that carry no
session. A page a visitor cannot open must not reach it: an item title leaks
that a record exists, and its description publishes text the page's `access`
withholds. The feed is built from the
first page declaring `rss` that everyone may open.

The rule is the one the sitemap, the search index and `/llms.txt` already
share: a page is published only when it is anonymously readable — no `access`,
or an `access` open to everyone. A page requiring a session
(`access: authenticated`) or a role (`access: [editor]`) never builds the feed.
When a public page also declares `rss`, the feed is built from the first such
page (`-024`); when none does, `/feed.xml` answers 404 — never 403, so a reader
cannot learn that a restricted feed exists (`-023`).

The feed stays public-only for a signed-in reader too (`-025`). A session that
may open the gated page is not a reason to serve it a different `/feed.xml`: the
response is publicly cacheable, feed readers do not sign in, and a
session-dependent feed would put restricted items in shared caches. A signed-in
reader reads that collection on the page itself.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: editor
pages:
  - name: draft-story
    path: /drafts/:slug
    access: [admin, editor] # never builds the feed
    collection: { table: drafts, slugField: slug }
    rss: true
  - name: news-story
    path: /news/:slug
    collection: { table: news, slugField: slug }
    rss: true # /feed.xml is built from this page
```

### One feed per page (`APP-PAGES-PUBLISHING-035` … `-039`)

`/feed.xml` is built from the first public page declaring `rss`. A second series (a journal beside
the release notes) needs an address of its own.

`rss.path` gives a page's feed an address of its own. The page that names none keeps `/feed.xml`, so
an app with one feed is unchanged (`-036`). A page naming `/journal/feed.xml` is served there, with
its own items, its own channel name and an `atom:link` naming that address (`-035`), and each page
announces its own feed in its head (`-037`). The access rule is the one `/feed.xml` follows: the
address a page behind `access` names answers 404 to every reader (`-038`). Two pages may not publish
at one address: `sovrium validate` refuses an `rss.path` another feed already uses, `/feed.xml`
included, naming both pages (`-039`). Two pages declaring `rss` with no `path` validate: the first
public one builds `/feed.xml`.

```yaml
pages:
  - name: changelog
    path: /changelog/:slug
    rss: true # /feed.xml
  - name: journal
    path: /journal/:slug
    collection: { table: journal_entries, slugField: slug }
    rss: { path: /journal/feed.xml, title: Yard Journal }
```

Researched against Webflow (one feed per collection, at the collection's own
address), Ghost (a feed per tag and per author, beside the site feed) and
WordPress (the site feed plus one per category). Sovrium keeps the address an
explicit, reviewable line of config rather than deriving it from the page path.

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts`
  - `PageSchema.collection` (table, slugField, filter — reused for posts/categories/tags)
  - `PageSchema.rss` (`src/domain/models/app/pages/rss.ts`: `true | { limit, title, description, path }`)
- **Resolver**: `src/presentation/render/resolve/record-substitution.ts` → `substituteRecordInComponent` (cross-table `$record.*` substitution inside nested `dataSource.filter`)
- **RSS builder**: `src/domain/models/app/pages/rss-feed-builder.ts` (`buildRssFeedXml` / `findRssPage` / `resolveRssLimit` / `formatRfc822`) + `src/presentation/render/page/render-rss-feed.ts` — `/feed.xml` endpoint emits at most 200 items; default limit 20
- **Feed access (APP-PAGES-PUBLISHING-023..025)**: `findRssPage` in `src/domain/models/app/pages/rss-feed-builder.ts` applies `isPublicPage` (`src/domain/models/app/pages/is-public.ts`), so the `/feed.xml` route (`renderRssFeed` in `src/presentation/render/page/render-rss-feed.ts`) and the head autodiscovery link (`resolveFeedTitle` in `page-document-assembly.tsx`) both take the first PUBLIC page declaring `rss`. E2E: `specs/pages/access/publishing.spec.ts`
- **One feed per page (APP-PAGES-PUBLISHING-035..039)**: `findRssPage` in `src/domain/models/app/pages/rss-feed-builder.ts` takes the feed address; `setupRssFeedRoute` in `src/presentation/api/pages/page-routes.ts` mounts one route per address (before the language routes); `resolveFeedTitle` in `src/presentation/render/page/page-alternates.ts` and `HeadAlternateLinks` in `page-head-seo.tsx` announce the page's own address; the uniqueness rule sits on the `pages` array in `page.ts`, beside the page-path one.
- **Feed autodiscovery (APP-PAGES-PUBLISHING-022)**: `HeadAlternateLinks` in `src/presentation/render/page/page-head-seo.tsx` emits `<link rel="alternate" type="application/rss+xml" href="/feed.xml">` on the page `/feed.xml` is built from (`findRssPage`), titled with the channel title the feed itself resolves (APP-PAGES-PUBLISHING-020); `resolveFeedTitle` in `page-document-assembly.tsx` supplies it. Only the page that publishes the feed announces it.

---

## Coverage Summary

| User Story                 | Title               | Spec Count                   | Status |
| -------------------------- | ------------------- | ---------------------------- | ------ |
| US-PAGES-ACCESS-PUBLISHING | Publishing Workflow | 41 (@spec) + 5 (@regression) | ✅     |
