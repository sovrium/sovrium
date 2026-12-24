# Structured Data & Favicons

> Describe a page to search engines with Schema.org JSON-LD: written by hand, keyed by type, built from a table's rows, or per article of a content directory.

Use when the person asks: "show our opening hours in Google", "mark the posts as articles for search engines", "list all our apps for Google", "add the organisation's details for search".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: apps
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: slug, type: single-line-text }
      - { id: 3, name: status, type: single-select, options: [draft, published] }
    permissions: { read: all }
pages:
  - name: gallery
    path: /apps
    meta:
      title: Apps
      schema:
        organization: { name: Riverside Studio, url: 'https://riverside.example' }
        itemList: # built from the rows on each request
          dataSource:
            table: apps
            filter: [{ field: status, operator: eq, value: published }]
            sort: [{ field: name, direction: asc }]
          item: { name: $record.name, url: /apps/$record.slug } # url emitted as a full address
    components: [{ type: text, element: h1, content: Apps }]
```

<!-- sovrium:options StructuredDataSchema depth=1 -->

<!-- sovrium:options ItemListSourceSchema depth=2 -->

## Constraints

- `meta.structuredData` (or its newer name `schema`) takes one hand-written JSON-LD object (`'@context'`, `'@type': Article`, `headline: $record.title`…), or blocks keyed by type: `organization`, `person`, `localBusiness`, `product`, `article`, `breadcrumb`, `faqPage`, `educationEvent`, `itemList`. Each becomes its own block.
- Strings resolve `$t:` keys and `$app.*`: `softwareVersion: $app.engineVersion` names the running version.
- `sovrium validate` does not check JSON-LD properties: a misspelled one ships. Test the page with a rich-results tool.
- A `faqPage` block is valid but earns no special listing: Google retired the FAQ rich result in May 2026, and HowTo in 2023.
- `itemList` rows are read as the visitor reads them. A search engine is a signed-out visitor, so a members-only table adds nothing to a public page.
- `itemList`: at most 100 rows; a row whose `name` or `url` field the visitor may not read is left out. Refused by `sovrium validate`: an `item` with no `url`, a `sort` direction other than `asc` or `desc`.

## Constraints on content directories

- On a `contentDir` page, `structuredData: { enabled: true, type: TechArticle, breadcrumbs: true, organization: Sovrium }` builds JSON-LD for every article from its frontmatter: headline, description, `date` and `updated`. `breadcrumbs` names sections as the sidebar does; `organization` is the publisher.
- `enabled` must be exactly `true`. An object without `enabled` is read as hand-written JSON-LD.
- Refused by `sovrium validate`: a `type` other than `TechArticle` or `Article`, a non-boolean `breadcrumbs`, a non-string `organization`.
- Favicons and other head tags: **Favicons and Head Tags**.

## Prove it live

`curl /apps` holds a `<script type="application/ld+json">` whose `ItemList` names every published app.
