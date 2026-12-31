# Sitemap

> **Feature Area**: Pages - Sitemap Generation & SEO Infrastructure
> **E2E Specs**: `specs/pages/sitemap/`

---

## Overview

Sovrium automatically generates a `/sitemap.xml` and `/robots.txt` from the page configuration. Static pages produce one `<url>` entry each, while collection pages (bound to a table via `collection`) produce one entry per published record. Each page can configure sitemap priority, change frequency, and opt out entirely. Pages with `meta.robots: noindex` are automatically excluded from the sitemap, as are pages that are not anonymously readable (see "Access-gated pages are NOT sitemap-eligible" below).

**Competitive context**: WordPress auto-generates sitemaps via core or Yoast SEO, Webflow generates sitemaps from CMS collections, and Next.js requires a `sitemap.ts` file. Sovrium's approach derives the sitemap entirely from the existing page and table configuration, requiring zero additional code or plugins.

---

## US-PAGES-SITEMAP-001: Sitemap Generation

**As a** developer,
**I want to** have Sovrium auto-generate a sitemap from page configurations,
**so that** search engines can discover and index all public pages and collection records.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    sitemap:
      priority: 1.0
      changefreq: daily
  - id: about
    name: about
    path: /about
    sitemap:
      priority: 0.5
      changefreq: monthly
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
    sitemap:
      priority: 0.8
      changefreq: weekly
  - id: admin-dashboard
    name: admin-dashboard
    path: /admin
    meta:
      robots: noindex
```

**Expected `/sitemap.xml` output:**

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/</loc>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://example.com/about</loc>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>https://example.com/blog/hello-world</loc>
    <lastmod>2025-06-15T10:30:00Z</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://example.com/blog/getting-started</loc>
    <lastmod>2025-06-10T08:00:00Z</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>
```

### What each entry carries

- **Static page (019)**: the engine cannot know when it changed, so it carries no `lastmod`.
- **Content-directory article (018, 037, 038)**: `lastmod` is read from the front matter, `updated`, else `lastmod`, else `dateModified`, as a full ISO 8601 timestamp in UTC. An article declaring none carries no `lastmod`, and a declared value that is not a date is dropped rather than guessed. The file's modification time is not read: a deploy rewrites it, and search engines ignore dates they find inaccurate.
- **Collection page (020..022)**: one entry per record an anonymous visitor may read. A record's `lastmod` is its `updated-at` field; a table without one gives entries without `lastmod`. `resolveSitemapCollectionSource` in `src/domain/models/app/pages/sitemap-builder.ts` resolves what is listed, and the rows are read through the `fetchSitemapRecords` port.
- **Splitting (023)**: the protocol limits a sitemap to 50 000 URLs. Sovrium splits at 5 000, to keep each response small; the child sitemaps are served at `/sitemap-1.xml`, `/sitemap-2.xml` and so on, and the index lists their absolute addresses.
- **What a record needs to be listed, and what a request reads (025..027)**: the field its address is built from is readable by everyone, and the record is live. Rows are read in pages of one child's worth plus one row (5 001), at most 10 pages (`src/application/use-cases/server/sitemap-record-fan-out.ts`), and `seo-routes.ts` keeps each computed document for 60 seconds per app build, so a configuration change starts a fresh cache.
- **One list, two renderings (028)**: the served and the built sitemap agree byte for byte, `lastmod` included, since both read the same rows. The build side is `CLI-COMMANDS-BUILD-009` to `015` of [`sovrium build`](../cli/commands/build.md).

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-SITEMAP-001                     | `/sitemap.xml` is auto-generated from page configurations                                                                                                                                                                      | ✅     |
| APP-PAGES-SITEMAP-002                     | Static pages produce one `<url>` entry with their path                                                                                                                                                                         | ✅     |
| APP-PAGES-SITEMAP-003                     | Collection pages produce one `<url>` per published record                                                                                                                                                                      | ✅     |
| APP-PAGES-SITEMAP-004                     | `lastmod` is set from the record's `updatedAt` field for collection pages                                                                                                                                                      | ✅     |
| APP-PAGES-SITEMAP-005                     | `changefreq` and `priority` are configurable per page                                                                                                                                                                          | ✅     |
| APP-PAGES-SITEMAP-006                     | Pages with `meta.robots: noindex` are excluded from the sitemap                                                                                                                                                                | ✅     |
| APP-PAGES-SITEMAP-015                     | A page whose `access` is not public is excluded from `/sitemap.xml`                                                                                                                                                            | ✅     |
| APP-PAGES-SITEMAP-016                     | A built `sitemap.xml` never advertises a URL the same build refused to emit                                                                                                                                                    | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION   | User can complete full sitemap generation workflow                                                                                                                                                                             | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION-2 | A gated page is absent from both the served and the built sitemap                                                                                                                                                              | ⏳     |
| APP-PAGES-SITEMAP-018                     | A content-directory article's `<lastmod>` is the date its front matter declares (`updated`, else `lastmod`, else `dateModified`) as a full ISO 8601 timestamp in UTC, not its file's modification time                         | ✅     |
| APP-PAGES-SITEMAP-019                     | A static page with no known modification time carries no `<lastmod>` element                                                                                                                                                   | ✅     |
| APP-PAGES-SITEMAP-037                     | A content-directory article whose front matter declares no date carries no `<lastmod>`, whatever its file's modification time                                                                                                  | ✅     |
| APP-PAGES-SITEMAP-038                     | A content-directory article whose front matter date cannot be read as a date carries no `<lastmod>`                                                                                                                            | ✅     |
| APP-PAGES-SITEMAP-020                     | A collection page over an anonymously readable table lists one `<url>` per record at the record's resolved slug                                                                                                                | ✅     |
| APP-PAGES-SITEMAP-021                     | A collection page over a table that anonymous visitors cannot read lists no record URL                                                                                                                                         | ✅     |
| APP-PAGES-SITEMAP-022                     | A record entry's `<lastmod>` is the record's `updated-at` field value as a full ISO 8601 timestamp                                                                                                                             | ✅     |
| APP-PAGES-SITEMAP-023                     | Past 5 000 URLs, `/sitemap.xml` answers a `<sitemapindex>` whose child sitemaps hold at most 5 000 `<url>` entries each and together list every URL                                                                            | ✅     |
| APP-PAGES-SITEMAP-025                     | A record is not listed when the field its address is built from is not readable by everyone, even though the table is                                                                                                          | ✅     |
| APP-PAGES-SITEMAP-026                     | A soft-deleted record is not listed                                                                                                                                                                                            | ✅     |
| APP-PAGES-SITEMAP-027                     | A sitemap request reads at most one child sitemap's worth of records plus one, and repeated requests within a short window under the same configuration are answered from one read                                             | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION-3 | Sitemap entries carry real modification times and list every public record                                                                                                                                                     | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION-4 | The record fan-out lists only what an anonymous visitor could open, and stays cheap                                                                                                                                            | ✅     |
| APP-PAGES-SITEMAP-028                     | For the same configuration and the same records, the `sitemap.xml` a build writes with `SOVRIUM_BASE_URL` is byte-for-byte the `/sitemap.xml` a server with that `BASE_URL` answers, record entries included                   | ✅     |
| APP-PAGES-SITEMAP-029                     | A collection page lists its records exactly when its table's read, resolved through `inherit` and `override`, is open to everyone: an override to signed-in members keeps them out, an inherited `all` lets them in            | ✅     |
| APP-PAGES-SITEMAP-030                     | A collection page over a table whose every field is closed to an anonymous visitor lists no record in the served sitemap, not even by its number, as the records API lists her none                                            | ✅     |
| APP-PAGES-SITEMAP-031                     | A static build of the same app lists no such record in the sitemap it writes, and writes no page for one                                                                                                                       | ✅     |
| APP-PAGES-SITEMAP-032                     | A collection page filtered on a count or a lookup an anonymous visitor may not read lists, in the served sitemap, what the records API answers that filter for her: no address for a row the withheld value alone would select | ✅     |
| APP-PAGES-SITEMAP-033                     | A static build lists no record of a collection page filtered on a count an anonymous visitor may not read, in the sitemap it writes                                                                                            | ✅     |
| APP-PAGES-SITEMAP-034                     | A collection page over a table with a row-level read rule lists, in the served sitemap, the rows an anonymous visitor passes the rule for, and no other                                                                        | ✅     |
| APP-PAGES-SITEMAP-039                     | A collection page filtered with `neq` on a multi-select opens, and lists in the served sitemap, the records holding other values only: never one holding the value among others, nor one holding none                          | ✅     |
| APP-PAGES-SITEMAP-040                     | A record is listed only when a visitor may read the field its address is made from: one read by `authenticated` lists none, with or without sign-in; a slug per language lists the languages she may read                      | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION-5 | The served and the built sitemap agree for the same data                                                                                                                                                                       | ✅     |
| APP-PAGES-SITEMAP-GENERATION-REGRESSION-6 | A collection lists its records exactly when its resolved read is open to everyone                                                                                                                                              | ✅     |

### A row-level read rule is evaluated as the anonymous visitor (`-034`)

A table can be open to everyone and hide some rows through `rowLevelPermissions.read` (a post readable once `status` is `published`). The rule runs the way the records API runs it for an anonymous visitor: a row she passes is listed, a row she does not is not, and a rule only a signed-in reader can meet (one naming the current user) lists nothing.

### Access-gated pages are NOT sitemap-eligible

A page is listed only when it is **anonymously readable**. `access: 'authenticated'`, a role array
such as `['admin']`, and the object form `{ require: 'authenticated' }` all make a page ineligible —
exactly as `isPublicPage` defines it for static HTML emission and the search index.

Both emitters apply it (DEC-098): the live `/sitemap.xml` route and the `sitemap.xml` that `sovrium
build` writes filter through the one `isPageInSitemap` predicate, which gates on `isPublicPage`. A
gated page is absent from the sitemap, and its `access` adds no line to `robots.txt`.

### Implementation References

- **Schema**: Page-level `sitemap` property on `PageSchema`
- **Access predicate**: `src/domain/models/app/pages/is-public.ts` (`isPublicPage`) — the same
  predicate static emission and the search index use. `getPublicPagePaths` is **not** the right
  gate: it returns paths rather than pages, and its extra `/_`-prefix filter is applied
  independently by `isPageInSitemap`.
- **Live route**: `src/domain/models/app/pages/sitemap-builder.ts` (`isPageInSitemap`), reached from
  `src/presentation/api/pages/seo-routes.ts`, the one place `/sitemap.xml`, `/sitemap-N.xml` and
  `/robots.txt` are served.
- **Static build**: `src/application/use-cases/server/static-content-generators.ts`
  (`generateSitemapContent`), reached from `generate-static-helpers.ts` (`generateSitemapFile`).

---

## US-PAGES-SITEMAP-002: Sitemap Configuration

**As a** developer,
**I want to** fine-tune sitemap settings per page and auto-generate a robots.txt,
**so that** I can control which pages search engines prioritize and how they crawl the site.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    sitemap:
      priority: 1.0
      changefreq: daily
  - id: private-page
    name: private-page
    path: /internal
    sitemap: false
  - id: blog-archive
    name: blog-archive
    path: /blog
    sitemap:
      priority: 0.6
      changefreq: weekly
```

**Expected `/robots.txt` output:**

```
User-agent: *
Allow: /

Sitemap: https://example.com/sitemap.xml
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SITEMAP-007                 | `sitemap: false` on a page excludes it from the sitemap                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-SITEMAP-008                 | `sitemap.priority` accepts values from 0.0 to 1.0                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-SITEMAP-009                 | `sitemap.changefreq` accepts: always, hourly, daily, weekly, monthly, yearly, never                                                                                                                                                                                        | ✅     |
| APP-PAGES-SITEMAP-010                 | `/robots.txt` is auto-generated with a reference to the sitemap URL                                                                                                                                                                                                        | ✅     |
| APP-PAGES-SITEMAP-CONFIG-REGRESSION   | User can complete full sitemap configuration workflow                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SITEMAP-017                 | `/robots.txt` emits no `Disallow` line for a page marked `noindex` (by `meta.noindex` or `meta.robots`), while a page whose path starts with `/_` keeps its `Disallow` line                                                                                                | ✅     |
| APP-PAGES-SITEMAP-024                 | `/sitemap.xml` and `/robots.txt` keep their served contract with a single handler each: hreflang alternates and the access filter in the sitemap, the absolute `Sitemap:` line in robots.txt, and, with no `BASE_URL`, `Cache-Control: no-store` with `Vary: Host` on both | ✅     |
| APP-PAGES-SITEMAP-CONFIG-REGRESSION-2 | The crawl policy never hides a `noindex` tag, and each crawler file has one handler                                                                                                                                                                                        | ✅     |

### Implementation References

- **Schema**: Page-level `sitemap` property (boolean `false` or object with priority/changefreq)
- **017**: `generateRobotsContent` in `src/application/use-cases/server/static-content-generators.ts` emits a `Disallow` only for a `/_` page. A crawler that is refused a page never reads its `noindex` tag, and a URL it knows from a link could then stay indexed with no description; `noindex` alone keeps a page out of results.
- **024**: `seo-routes.ts` is the one place `/sitemap.xml` and `/robots.txt` are served.

---

## US-PAGES-SITEMAP-003: Sitemap Language And Content Dir Urls

**As a** developer running a multi-language, content-directory-driven site,
**I want to** have the sitemap emit a single language prefix per URL, one `<url>` per content-directory markdown file, and never a literal `:slug`/`:param` template,
**so that** search engines index the real, resolvable pages instead of un-crawlable route templates or doubly-prefixed URLs.

### Configuration

```yaml
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
    - code: fr
      locale: fr-FR
      label: Français
pages:
  - id: docs
    name: docs
    path: /:lang/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
    markdown:
      layout: docs
```

**Expected `/sitemap.xml` excerpt (no `:lang`/`:slug` templates, one entry per file, single prefix):**

```xml
<url><loc>https://example.com/en/getting-started</loc></url>
<url><loc>https://example.com/fr/getting-started</loc></url>
```

When a collection declares `contentDir.index` (US-PAGES-LAYOUT-MARKDOWN-PAGES-002), its index
article is listed at the collection **base path** `<loc>` (the page path minus its trailing dynamic
segment, e.g. `/docs`) and the slugged index URL is **omitted** — the sitemap only ever lists the
single canonical URL. Non-index entries keep their slugged URLs.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                          | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-SITEMAP-011                         | Language-prefixed page URLs carry exactly one language prefix (never `/en/en/`)                                    | ✅     |
| APP-PAGES-SITEMAP-012                         | A content-directory page fans out to one `<url>` per markdown file                                                 | ✅     |
| APP-PAGES-SITEMAP-013                         | The sitemap never contains a literal `:slug`/`:param` route template                                               | ✅     |
| APP-PAGES-SITEMAP-014                         | An index-bearing collection lists the base path `<loc>` and omits the slugged index URL                            | ✅     |
| APP-PAGES-SITEMAP-LANGUAGE-CONTENT-REGRESSION | User gets clean language + content-directory sitemap URLs end-to-end                                               | ✅     |
| APP-PAGES-SITEMAP-035                         | A content-directory article spells `hreflang` with the declared locale, identically in its head and in the sitemap | ✅     |
| APP-PAGES-SITEMAP-036                         | The index article of a collection declared once per language is listed in the sitemap with its sibling alternates  | ✅     |

### One spelling of each language, and alternates for every article (`-035`, `-036`)

Wherever a page names a language for a crawler — `<link rel="alternate">`, the sitemap, `<html lang>` — it uses the `locale` of the matching `supported` entry, and an index article pairs with the index articles of its sibling collections exactly as a slugged article pairs with its siblings.

### Implementation References

- **Generator**: `src/application/use-cases/server/static-content-generators.ts` (`generateSitemapContent`)
- **Content-dir lister**: `src/presentation/render/resolve/content-dir-lister.ts` (file enumeration source for the per-file `<url>` fan-out)

---

## Coverage Summary

| User Story           | Title                                 | Spec Count | Status |
| -------------------- | ------------------------------------- | ---------- | ------ |
| US-PAGES-SITEMAP-001 | Sitemap Generation                    | 28         | ✅     |
| US-PAGES-SITEMAP-002 | Sitemap Configuration                 | 6          | ✅     |
| US-PAGES-SITEMAP-003 | Sitemap Language And Content Dir Urls | 7          | ✅     |
| **Total**            |                                       | **41**     |        |
