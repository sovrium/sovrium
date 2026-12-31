# Collection Pages

> **Feature Area**: Pages - Collection (Template) Pages
> **Schema**: `src/domain/models/app/pages/page.ts` → `collection` property
> **E2E Specs**: `specs/pages/collection-pages.spec.ts`

---

## Overview

Collection pages are template pages that generate N routes from table records. A single page definition with a `collection` property produces one page per record, with the record's data available via `$record.*` variables in all sections, metadata, and children. This is the core pattern for building blogs, documentation sites, product catalogs, and any content-driven site where each record has its own URL.

**Competitive Context**:

- **Webflow CMS**: Collection pages bind to CMS collections, generating one page per item with dynamic URL slugs — but requires Webflow hosting
- **WordPress**: Template hierarchy with `single.php` for individual posts — but requires PHP and a specific theme system
- **Notion (published)**: Each database page gets a URL via Notion's publishing feature — but limited customization and requires Notion
- **Astro/Next.js**: `getStaticPaths()` and dynamic routes generate pages from data — but requires custom code
- **Baserow/NocoDB**: No built-in page generation from records

**Sovrium Approach**: A `collection` property on any page definition turns it into a template. The `slugField` determines the URL parameter, and an optional `filter` controls which records generate pages. The `$record.*` variable is available everywhere — in components, meta tags, and children. Combined with the existing `dataSource` binding for list pages, this creates a complete blog/CMS system in pure configuration.

---

## US-PAGES-COLLECTION-PAGES: Collection Pages

**As a** developer,
**I want to** declaratively define collection (template) pages that generate one route per table record, paired with listing pages, dynamic per-record SEO metadata, and previous/next navigation,
**so that** I can build complete content-driven sites (blogs, documentation, product catalogs) entirely from YAML/JSON configuration without writing route code.

### Configuration

**Collection Page Definition (one route per record):**

```yaml
tables:
  - name: posts
    fields:
      - name: title
        type: text
      - name: slug
        type: text
      - name: body
        type: richtext
      - name: excerpt
        type: text
      - name: coverImage
        type: url
      - name: status
        type: select
        options:
          - draft
          - published
          - archived
      - name: publishedAt
        type: datetime
      - name: author
        type: text
    permissions:
      read:
        - admin
        - member
    unique:
      - fields: [slug]

pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    meta:
      title: '$record.title - My Blog'
      description: '$record.excerpt'
    components:
      - type: container
        element: article
        props:
          className: max-w-3xl mx-auto px-4 py-12
        children:
          - type: image
            props:
              src: '$record.coverImage'
              alt: '$record.title'
              className: w-full rounded-lg mb-8
          - type: text
            content: '$record.title'
          - type: text
            props:
              className: text-muted-foreground text-sm mb-8
            content: 'By $record.author | Published $record.publishedAt'
          - type: text
            props:
              format: markdown
            content: '$record.body'
```

**Minimal Collection Page:**

```yaml
pages:
  - id: product-detail
    name: product-detail
    path: /products/:slug
    collection:
      table: products
      slugField: slug
    components:
      - type: text
        content: '$record.name'
      - type: text
        content: '$record.description'
```

**Collection Listing (browse all items, link to detail pages):**

```yaml
pages:
  # Listing page
  - id: blog
    name: blog
    path: /blog
    meta:
      title: Blog - My Site
      description: Latest articles and updates
    components:
      - type: container
        props:
          className: max-w-4xl mx-auto px-4 py-12
        children:
          - type: text
            content: Blog
          - type: container
            dataSource:
              table: posts
              filter:
                - field: status
                  operator: eq
                  value: published
              sort:
                - field: publishedAt
                  direction: desc
              pagination:
                pageSize: 10
                style: numbered
            children:
              - type: card
                props:
                  className: mb-8
                children:
                  - type: image
                    props:
                      src: '$record.coverImage'
                      alt: '$record.title'
                      className: w-full h-48 object-cover rounded-t-lg
                  - type: container
                    props:
                      className: p-6
                    children:
                      - type: text
                        children:
                          - type: link
                            props:
                              href: '/blog/$record.slug'
                            content: '$record.title'
                      - type: text
                        props:
                          className: text-muted-foreground text-sm mb-2
                        content: '$record.publishedAt | $record.author'
                      - type: text
                        content: '$record.excerpt'

  # Detail page (collection)
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    components:
      - type: container
        element: article
        children:
          - type: text
            content: '$record.title'
          - type: text
            props:
              format: markdown
            content: '$record.body'
```

**Dynamic SEO for Collections (per-record meta, OpenGraph, JSON-LD, canonical):**

```yaml
pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    meta:
      lang: en-US
      title: '$record.title - My Blog'
      description: '$record.excerpt'
      openGraph:
        title: '$record.title'
        description: '$record.excerpt'
        image: '$record.coverImage'
        type: article
      twitter:
        card: summary_large_image
        title: '$record.title'
        description: '$record.excerpt'
        image: '$record.coverImage'
      canonical: 'https://myblog.example/blog/$record.slug'
      schema:
        '@context': https://schema.org
        '@type': Article
        headline: '$record.title'
        description: '$record.excerpt'
        image: '$record.coverImage'
        datePublished: '$record.publishedAt'
        author:
          '@type': Person
          name: '$record.author'
    components:
      - type: container
        element: article
        children:
          - type: text
            content: '$record.title'
          - type: text
            props:
              format: markdown
            content: '$record.body'
```

The JSON-LD block is written by hand under `schema`, the name for authored Schema.org data, and
every `$record.*` token inside it resolves per record like the rest of `meta`. `structuredData`
is its older name and still accepts the same block, but an object carrying `enabled` there is
read as the content-directory synthesis toggle instead — so a collection page keeps its hand-written
JSON-LD under `schema`.

**Collection Pagination (Prev/Next navigation between adjacent records):**

```yaml
pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    components:
      - type: container
        element: article
        children:
          - type: text
            content: '$record.title'
          - type: text
            props:
              format: markdown
            content: '$record.body'

      # Previous / Next navigation
      - type: container
        element: nav
        props:
          className: flex justify-between border-t pt-8 mt-12
        children:
          - type: link
            props:
              href: '/blog/$collection.previous.slug'
            content: '$collection.previous.title'
          - type: link
            props:
              href: '/blog/$collection.next.slug'
            content: '$collection.next.title'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                           | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-COLLECTION-001                | `collection.table` names the source table for record generation                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-COLLECTION-002                | `collection.slugField` determines which field maps to the URL parameter                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-COLLECTION-003                | Path must contain a dynamic parameter matching the slugField (e.g., `/blog/:slug`)                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-COLLECTION-004                | One page config generates N routes (one per matching record)                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-COLLECTION-005                | `$record.*` variable is available in components, meta, and children                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-COLLECTION-006                | Non-existent slug returns 404 response                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-COLLECTION-007                | `collection.filter` limits which records generate pages                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-COLLECTION-008                | Listing page uses `dataSource` to display all published records                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-COLLECTION-009                | Links to detail pages use `/blog/$record.slug` pattern                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-COLLECTION-010                | Pagination on list page supports `numbered`, `loadMore`, `infinite` styles                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-COLLECTION-011                | Listing respects `dataSource.filter` to show only matching records                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-COLLECTION-012                | Listing respects `dataSource.sort` for record ordering                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-COLLECTION-013                | `meta.title` resolves `$record.*` variables per record                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-COLLECTION-014                | `meta.description` resolves `$record.*` variables per record                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-COLLECTION-015                | `meta.openGraph.image` resolves `$record.*` for social sharing previews                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-COLLECTION-016                | `meta.structuredData` generates JSON-LD Article schema from record fields                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-COLLECTION-017                | `meta.canonical` generates unique canonical URL per record                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-COLLECTION-018                | `$collection.previous` resolves to the previous record in sort order                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-COLLECTION-019                | `$collection.next` resolves to the next record in sort order                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-COLLECTION-020                | First record has `$collection.previous` as null (link not rendered)                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-COLLECTION-021                | Assigned engineer sees the client detail page over a row-level-permissioned table                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-COLLECTION-022                | Unassigned authenticated engineer opening an existing record the read rule hides gets the same 404 page as for an unknown id                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-COLLECTION-023                | Genuinely unknown id still returns 404 for an authenticated engineer (S1 anti-enumeration preserved)                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-COLLECTION-024                | A soft-deleted record's page answers 404, as an unknown slug does                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-COLLECTION-SQLITE-001         | Collection page renders DB-backed record fields ($record.\*) in SSR HTML and applies the status filter under the SQLite engine                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-COLLECTION-SQLITE-002         | Collection page resolves its record when `DATABASE_URL` is unset (the shipped zero-config self-hosted default)                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-COLLECTION-PAGES-REGRESSION   | User can complete full collection-pages workflow                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-COLLECTION-PAGES-REGRESSION-2 | A deleted record is gone from its page                                                                                                                                                                                                                                                                                                                              | [ ]    |
| APP-PAGES-COLLECTION-025                | A `collection.filter` on `isEmpty` publishes a record whose value is missing, empty text, an empty list or an empty object, and answers 404 for one whose object has a key or whose list has an entry, even a null one                                                                                                                                              | ✅     |
| APP-PAGES-COLLECTION-PAGES-REGRESSION-3 | A help centre publishes the articles with no pending edits                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-COLLECTION-026                | A component with its own `dataSource` on a page bound to one record prints its own record in its text and props, while an unbound sibling prints the page record                                                                                                                                                                                                    | ✅     |
| APP-PAGES-COLLECTION-PAGES-REGRESSION-4 | An invoice page names its client from the invoice and its issuer from the company                                                                                                                                                                                                                                                                                   | [ ]    |
| APP-PAGES-COLLECTION-027                | A `$t:` key whose translation carries `$record.*` is filled from the page's record, in every language: `post.byline: 'Written by $record.author'` reads `Written by Alice` on Alice's post and, in French, `Écrit par Alice`; the reference inside a translated heading and a translated `meta.title` resolves too, and no `$record.` survives into the served page | ✅     |
| APP-PAGES-COLLECTION-028                | With `collection.scope`, previous and next stay among the records sharing the current record's scope field, so the last lesson of a course has no next and the first of the next course no previous                                                                                                                                                                 | ✅     |
| APP-PAGES-COLLECTION-029                | `collection.resume` exposes the first record of the scope, in the collection's order, for which the reader has no row, so each reader's Resume leads to her own next lesson and none shows once she has finished the course                                                                                                                                         | ✅     |
| APP-PAGES-COLLECTION-030                | A record the reader may not read is skipped by previous, next and resume within the scope, and its title never reaches the page                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-COLLECTION-031                | A `MIN` or `MAX` rollup over a `date` field prints the same calendar day on a record page on PostgreSQL and on SQLite, as the records API reads it, whatever the server's time zone                                                                                                                                                                                 | ✅     |
| APP-PAGES-COLLECTION-032                | With `slugField` given per language (`{ fr: slug_fr, en: slug_en }`) beside a `path` per language, each language's address finds its record by that language's field: `/fr/cas/<slug_fr>` and `/en/cases/<slug_en>` serve the same record, and the other language's slug in an address answers 404                                                                  | ✅     |
| APP-PAGES-COLLECTION-033                | Each language of such a record lists the other language's address, built from the other field, as its `hreflang` alternate, with `x-default` on the default language, and the language switcher leads to that address                                                                                                                                               | ✅     |
| APP-PAGES-COLLECTION-034                | The sitemap lists each record's two addresses, each with the other as its alternate                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-COLLECTION-035                | A record whose slug is empty in one language has no page in that language: it lists no alternate there, the sitemap leaves that address out, and the record keeps its page in the other language                                                                                                                                                                    | ✅     |
| APP-PAGES-COLLECTION-036                | `sovrium validate` refuses a `slugField` per language that names a language the app does not declare, a field the table does not have, or a field that is not single-line text, naming the page, the language and the field                                                                                                                                         | ✅     |
| APP-PAGES-COLLECTION-037                | `sovrium validate` refuses a `slugField` per language beside a plain `path`, beside a `path` that names other languages, or whose language's path lacks the `:field` segment of that language's field, naming the page and the language                                                                                                                             | ✅     |
| APP-PAGES-COLLECTION-038                | `sovrium validate` accepts a `slugField` per language naming a field that is not `unique`, and prints one warning naming the page, the language and the field                                                                                                                                                                                                       | ✅     |
| APP-PAGES-COLLECTION-039                | With `slugField` naming one translatable `single-line-text` field beside a `path` per language, `/fr/cas/<fr value>` and `/en/cases/<en value>` serve the same record, and the other language's value in an address answers 404                                                                                                                                     | ✅     |
| APP-PAGES-COLLECTION-040                | Such a record pairs its two addresses in its `hreflang` alternates, with `x-default` on the default language, in the language switcher and in the sitemap, exactly as the per-language map form does                                                                                                                                                                | ✅     |
| APP-PAGES-COLLECTION-041                | A record whose translatable slug has no value in one language has no page there, even where the read fallback would give that language another language's value; it lists no alternate there and the sitemap leaves that address out                                                                                                                                | ✅     |
| APP-PAGES-COLLECTION-042                | `sovrium validate` refuses a per-language `slugField` map naming a translatable field, naming the page, the language and the field, accepts one translatable slug field named once, and prints one warning naming the page and the field when that field is not `unique`                                                                                            | ✅     |
| APP-PAGES-COLLECTION-043                | A record value fills the page title, which is text, but is never written into an analytics init script or a custom script or style element the page meta declares: those keep the `$record` reference as written                                                                                                                                                    | ✅     |
| APP-PAGES-COLLECTION-044                | A neighbouring record's values named by `$collection.previous`, `$collection.next` or `$collection.resume` are shown as text: a text template prints the stored characters and builds no element, and an author's markup takes each value as text inside its own tags                                                                                               | ✅     |

### One record, a slug per language (`-032`..`-038`)

A bilingual site keeps one record per item with a slug in each language, `slug_fr` and `slug_en`. `slugField` takes a map of one field per language, beside a `path` per language whose dynamic segment, in each language, is named after that language's field:

```yaml
pages:
  - name: case-study
    path: { fr: /cas/:slug_fr, en: /cases/:slug_en }
    collection:
      table: cases
      slugField: { fr: slug_fr, en: slug_en }
```

`/fr/cas/<slug_fr>` reads the record by `slug_fr`, `/en/cases/<slug_en>` by `slug_en`, and each lists the other as its `hreflang` alternate; the sitemap and the language switcher pair them the same way. A plain string is one field shared by every language, beside either form of `path`.

**An empty slug means no page in that language, never a fallback.** A record whose `slug_en` is empty answers no English address: its French page advertises only itself (as a page written in one language does) and the sitemap omits the English address. Serving the French slug under `/en/` would publish an English URL whose content is French, a duplicate for a search engine, and the URL would change the day the English slug is written. Webflow and Payload make the same call in their own terms: a secondary-locale CMS item without its primary counterpart stays unpaired (Webflow), and a localized slug is its own value in each locale (Payload).

**The refusals are decode-time.** A language `languages.supported` does not declare, a field the table lacks or that is not single-line text, a map beside a plain `path` or beside a `path` naming other languages, and a language path without its `:field` segment are each refused by `sovrium validate`, naming the page, the language and the field. A per-language slug field that is not `unique` is accepted with a warning, because two records sharing one slug make one address serve the first of them and pair it with the wrong alternate; a plain string `slugField` is not checked.

**One translatable slug field (`-039`..`-042`).** A translatable `single-line-text` field holds a value per language in one column, and with `unique` it is unique within each language (ADR-052 amendment A1). The plain string form names it once, beside a `path` per language carrying the same segment:

```yaml
pages:
  - name: case-study
    path: { fr: /cas/:slug, en: /cases/:slug }
    collection:
      table: cases
      slugField: slug
```

In each language the page reads the record by that language's value, and the alternates, the language switcher and the sitemap come from the same address computation as the map form, so the two forms pair a record identically. **The read fallback does not apply to a slug**: a record with no value in a language has no page there, exactly as an empty `slug_en` above, even though a records read in that language would fall back to another language's value. The two forms do not mix: a map entry naming a translatable field is refused, naming the page, the language and the field. A translatable slug field that is not `unique` is accepted with one warning, as a per-language field is. Decisions: [DEC-990](../../decisions.md) and [DEC-1012](../../decisions.md).

### A bound component reads its own record (`-026`)

On a page bound to one record, a component that declares its own `dataSource` is filled by the record that `dataSource` reads — its text, its string children and its `props` alike. The page's record still fills that component's `dataSource` itself, which is how a nested binding follows the page (`filter: [{ field: invoice, value: '$record.id' }]`), and every component without a `dataSource` reads the page's record. See [DEC-440](../../decisions.md).

### Filtering a collection on emptiness (`-025`)

A collection filter reads emptiness by the rule every surface shares: a value is empty when it is missing, NULL, empty text, an empty list (`[]`) or an empty object (`{}`), and nothing else is — `0`, `false`, a blank space, `{"title": null}` and `[null]` are values. Pointer: `isEmptyCell` in `src/presentation/render/resolve/page-collection-resolver.ts`.

### Staying inside a parent, and resuming (`-028`..`-030`)

Without a scope, a lesson page's Previous and Next follow the collection's whole order. `collection.scope: course` keeps `$collection.previous`, `$collection.next` and `$collection.resume` among the records whose `course` equals the current record's. `collection.resume: { table, link, user }` exposes `$collection.resume`: the first record of the scope, in the collection's order, for which the reader has no row of `table` (whose `link` points at the record and whose `user` is the reader) — the first lesson she has not completed. It is empty when she has a row for every record of the scope, so a link to it is not drawn. A record the reader may not read is skipped by all three, and none of its values reaches the page.

```yaml
pages:
  - name: lesson
    path: /lessons/:slug
    collection:
      table: lessons
      slugField: slug
      scope: course
      resume: { table: completions, link: lesson, user: member }
    components:
      - type: link
        props: { href: '/lessons/$collection.resume.slug' }
        content: 'Resume: $collection.resume.title'
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` → `PageSchema.collection`
- **Data Source Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataFilterSchema` (reused for `collection.filter`) and `DataSourceSchema` (reused for listings)
- **Meta Schema**: `src/domain/models/app/pages/meta/index.ts` → `MetaSchema` (supports `$record.*` resolution for title, description, openGraph, twitter, canonical, and the `schema` / `structuredData` JSON-LD)
- **Collection Context Variables**: `$collection.previous` and `$collection.next` for prev/next navigation, scoped by `collection.scope`; `$collection.resume` from `collection.resume`

---

## Complete Blog Example

A full blog application with listing, detail, and category pages:

```yaml
name: my-blog
tables:
  - name: posts
    fields:
      - name: title
        type: text
      - name: slug
        type: text
      - name: body
        type: richtext
      - name: excerpt
        type: text
      - name: coverImage
        type: url
      - name: status
        type: select
        options:
          - draft
          - published
          - archived
      - name: publishedAt
        type: datetime
      - name: author
        type: text
      - name: category
        type: text
    unique:
      - fields: [slug]

  - name: categories
    fields:
      - name: name
        type: text
      - name: slug
        type: text
      - name: description
        type: text
    unique:
      - fields: [slug]

pages:
  # Blog listing
  - id: blog
    name: blog
    path: /blog
    meta:
      title: Blog - My Site
      description: Latest articles and insights
    components:
      - type: container
        props:
          className: max-w-4xl mx-auto px-4 py-12
        children:
          - type: text
            content: Blog
          - type: container
            dataSource:
              table: posts
              filter:
                - field: status
                  operator: eq
                  value: published
              sort:
                - field: publishedAt
                  direction: desc
              pagination:
                pageSize: 10
                style: numbered
            children:
              - type: card
                props:
                  className: mb-6
                children:
                  - type: image
                    props:
                      src: '$record.coverImage'
                      alt: '$record.title'
                      className: w-full h-48 object-cover rounded-t-lg
                  - type: container
                    props:
                      className: p-6
                    children:
                      - type: text
                        children:
                          - type: link
                            props:
                              href: '/blog/$record.slug'
                            content: '$record.title'
                      - type: text
                        props:
                          className: text-muted-foreground text-sm
                        content: '$record.publishedAt | $record.category'
                      - type: text
                        content: '$record.excerpt'

  # Blog post detail (collection page)
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - field: status
          operator: eq
          value: published
    meta:
      title: '$record.title - My Blog'
      description: '$record.excerpt'
      openGraph:
        title: '$record.title'
        image: '$record.coverImage'
        type: article
      canonical: 'https://myblog.example/blog/$record.slug'
    components:
      - type: container
        element: article
        props:
          className: max-w-3xl mx-auto px-4 py-12
        children:
          - type: image
            props:
              src: '$record.coverImage'
              alt: '$record.title'
              className: w-full rounded-lg mb-8
          - type: text
            content: '$record.title'
          - type: text
            props:
              className: text-muted-foreground text-sm mb-8
            content: 'By $record.author | $record.publishedAt'
          - type: text
            props:
              format: markdown
            content: '$record.body'
      - type: container
        element: nav
        props:
          className: max-w-3xl mx-auto px-4 flex justify-between border-t pt-8 mt-12
        children:
          - type: link
            props:
              href: '/blog/$collection.previous.slug'
            content: '$collection.previous.title'
          - type: link
            props:
              href: '/blog/$collection.next.slug'
            content: '$collection.next.title'

  # Category listing
  - id: blog-category
    name: blog-category
    path: /blog/category/:slug
    collection:
      table: categories
      slugField: slug
    meta:
      title: '$record.name - Blog Categories'
      description: '$record.description'
    components:
      - type: container
        props:
          className: max-w-4xl mx-auto px-4 py-12
        children:
          - type: text
            content: '$record.name'
          - type: text
            content: '$record.description'
          - type: container
            dataSource:
              table: posts
              filter:
                - field: status
                  operator: eq
                  value: published
                - field: category
                  operator: eq
                  value: '$record.name'
              sort:
                - field: publishedAt
                  direction: desc
              pagination:
                pageSize: 10
                style: numbered
            children:
              - type: card
                children:
                  - type: text
                    children:
                      - type: link
                        props:
                          href: '/blog/$record.slug'
                        content: '$record.title'
                  - type: text
                    content: '$record.excerpt'
```

---

## Coverage Summary

| User Story                | Title            | Spec Count | Status |
| ------------------------- | ---------------- | ---------- | ------ |
| US-PAGES-COLLECTION-PAGES | Collection Pages | 46         | ✅     |
| **Total**                 |                  | **46**     |        |
