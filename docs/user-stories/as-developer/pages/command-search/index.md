# Command Palette Search API

> **Feature Area**: Pages - Command Palette Search (`GET /api/command-search`)
> **Schema**: `src/application/use-cases/search/command-search.ts`
> **E2E Specs**: `specs/pages/command-search/`

---

## Overview

Sovrium exposes a global command-palette search endpoint at `GET /api/command-search?q=<query>`. It powers the `⌘K` palette by searching two distinct sources and merging them: **declared pages** (matched case-insensitively against each page's `meta.title`/`name`) and **table records** (matched against text-typed columns, with the caller's favorites boosted). Page matches surface ahead of record matches so navigable destinations rank first.

A page declaration with a dynamic `:param` segment (e.g. `/blog/:slug`) is a record-detail template, not a navigable destination — those are deliberately excluded from page matching so the palette never offers an un-resolvable `:param` URL.

**Content directories**: When a page is a content-directory collection (`contentDir.directory`), the markdown files in that directory are real navigable destinations (`/en/introduction`, `/fr/guide`, …). Every generated markdown route is found by its frontmatter title and resolves to its real `/lang/slug` URL.

The palette is derived entirely from the page and table configuration plus the content directory: there is no hand-maintained index.

**Scope boundary**: this story owns **what** the palette finds. **How much work the endpoint is allowed to do to find it** — minimum query length, per-client rate limit, response cache window, result caps, and the indexed record search — belongs to the sibling story [Command Palette Search Hardening](./hardening.md) (`US-PAGES-COMMAND-SEARCH-HARDENING`). AC-005's literal-metacharacter contract below holds there too: the escaped `LIKE` is the semantic authority and the index only narrows what it is asked to verify.

---

## US-PAGES-COMMAND-SEARCH-INDEX-001: Command Palette Search Indexing

**As a** developer building a search palette over my app,
**I want to** have `GET /api/command-search` index my declared pages and content-directory markdown pages by title and resolve each to its real URL,
**so that** every navigable destination is discoverable from the `⌘K` palette without a hand-maintained index.

### Configuration

```yaml
pages:
  - id: pricing
    name: pricing
    path: /pricing
    meta:
      title: Pricing Plans
    components:
      - type: text
        element: h1
        content: Pricing
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
    components:
      - type: text
        element: h1
        content: $record.title
  - id: docs
    name: docs
    path: /:lang/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
    markdown:
      layout: docs
```

**Expected `GET /api/command-search?q=pricing` response:**

```json
[
  {
    "entityType": "page",
    "entityId": "/pricing",
    "label": "Pricing Plans",
    "favorited": false,
    "detailPath": "/pricing"
  }
]
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                        | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COMMAND-SEARCH-001              | A declared static page is matched by its `meta.title` and returned as a `page` result                            | ✅     |
| APP-PAGES-COMMAND-SEARCH-002              | A declared page with a dynamic `:param` segment is excluded from page matches                                    | ✅     |
| APP-PAGES-COMMAND-SEARCH-003              | A content-directory markdown page is indexed by its frontmatter title                                            | ✅     |
| APP-PAGES-COMMAND-SEARCH-004              | A content-directory result's `detailPath` is the resolved `/lang/slug` URL (no `:param`)                         | ✅     |
| APP-PAGES-COMMAND-SEARCH-005              | A query containing `%`, `_` or `\` matches those characters as text, not as wildcards                            | ✅     |
| APP-PAGES-COMMAND-SEARCH-006              | A table whose only searchable column is one text field returns its matching records                              | ✅     |
| APP-PAGES-COMMAND-SEARCH-021              | A record is found by a word of any language of a translatable field and labelled with its default-language value | ✅     |
| APP-PAGES-COMMAND-SEARCH-INDEX-REGRESSION | User can search declared pages and contentDir markdown pages from one palette query                              | ✅     |

#### AC-005 — a search term is text, not a pattern

`%`, `_` and `\` typed into the palette are matched as themselves: `50%` finds only rows containing `50%`, `Draft_v2` does not find `Draftxv2`, and `C:\Users` finds the row that contains it. The helper escapes the three characters, the escape character first, and declares `ESCAPE '\'` with the pattern, so PostgreSQL and SQLite answer alike. The trash `contains` filter and the user directory use the same helper.

#### AC-006 — a single-text-column table is searchable

The label of a record result is the first text column holding a value. A table with one text column is searched like any other, on both engines.

### Implementation References

- **Use case**: `src/application/use-cases/search/command-search.ts` (`SearchCommandPalette`, `searchPages`, `searchContentDirPages`)
- **Route**: `src/presentation/api/search/routes.ts` (`GET /api/command-search?q=`)
- **Content-dir lister**: `src/presentation/render/resolve/content-dir-lister.ts` (frontmatter title + slug source for the palette index)
- **Shared LIKE helper (AC-005)**: `containsInsensitive` in `src/infrastructure/database/sql/dialect-sql-helpers.ts`, which takes the raw text, escapes it and wraps the wildcards itself
- **Label expression (AC-006)**: `src/infrastructure/database/repositories/command-search-repository-live.ts`

---

## Coverage Summary

| User Story                        | Title                           | Spec Count | Status |
| --------------------------------- | ------------------------------- | ---------- | ------ |
| US-PAGES-COMMAND-SEARCH-INDEX-001 | Command Palette Search Indexing | 8          | ✅     |
| **Total**                         |                                 | **8**      |        |
