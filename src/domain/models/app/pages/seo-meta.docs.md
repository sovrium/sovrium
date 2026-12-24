# SEO & Metadata

> The page `meta` block: title, description, canonical URL, translations and `noindex`, so each page and each record reads right in search results.

Use when the person asks: "change the title Google shows", "each blog post should have its own title in search", "translate the page description into French", "hide this page from search engines".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, label: English }, { code: fr, label: Français }]
tables:
  - name: posts
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: slug, type: single-line-text }
      - { id: 3, name: excerpt, type: long-text }
pages:
  - name: blog-post
    path: /blog/:slug
    collection: { table: posts, slugField: slug }
    meta:
      title: $record.title # at most 60 characters
      description: $record.excerpt # at most 160
      canonical: '$app.origin/blog/$record.slug'
      i18n: { fr: { description: Un article du blog. } } # short code or full locale (fr-FR)
    components: [{ type: text, element: h1, content: $record.title }]
  - name: drafts
    path: /drafts
    meta: { title: Drafts, noindex: true } # also leaves the sitemap
    components: []
```

<!-- sovrium:options MetaSchema depth=1 -->

## Constraints

- `meta` values take `$record.*` and `$frontmatter.*`, so each record or article gets its own title.
- Refused by `sovrium validate`: a `title` over 60 characters or a `description` over 160, so a runaway binding is caught before it reaches search results.
- Each language of a page needs its own canonical, or search engines read the others as duplicates: use a translated key (`canonical: '$t:seo.base/pricing'`). With several languages and the environment variable `BASE_URL` set, a page with no canonical names its own address in each.
- `noindex: true` always wins: beside `robots: follow` it renders `noindex, follow`, and the page leaves the sitemap.
- Refused by `sovrium validate`, naming both keys: a `robots` string asking for indexing (`index` or `all`) beside `noindex: true`.
- A `canonical` from a record that is not `http(s):` or a site path is left out.
- Share cards: **Social Sharing Cards**. JSON-LD: **Structured Data & Favicons**. Icons and head tags: **Favicons and Head Tags**.

## Prove it live

`curl /blog/hello-world` holds `<title>Hello world</title>` and the canonical link; `/drafts` holds `noindex` and is missing from `/sitemap.xml`.
