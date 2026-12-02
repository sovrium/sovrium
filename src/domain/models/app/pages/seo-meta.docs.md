# SEO & Metadata

> The page `meta` block: title, description and canonical URL, plus Open Graph and social-card metadata for sharing.

`meta` fills the page's document head. Its values take `$record.*` and `$frontmatter.*`, so each record or article gets its own title and card.

```yaml
name: my-blog
tables:
  - name: posts
    fields:
      - { name: title, type: single-line-text }
      - { name: slug, type: single-line-text }
      - { name: excerpt, type: long-text }
      - { name: cover, type: url }
pages:
  - name: Blog Post
    path: /blog/:slug
    collection: { table: posts, slugField: slug }
    meta:
      title: '$record.title' # at most 60 characters
      description: '$record.excerpt' # at most 160
      canonical: '$app.origin/blog/$record.slug'
      openGraph: { type: article, image: '$record.cover' }
      twitter: { card: summary_large_image }
    components:
      - { type: text, element: h1, content: '$record.title' }
```

A `title` over 60 characters or a `description` over 160 fails `sovrium validate`, so a runaway binding is caught before it reaches search results.

## Languages

`meta.i18n` gives each language its own title and description, under the short code (`fr`) or the full locale (`fr-FR`).

```yaml
name: my-app
languages:
  supported: [{ code: en }, { code: fr }]
pages:
  - name: Pricing
    path: /pricing
    meta:
      title: 'Pricing'
      canonical: '$t:seo.base/pricing' # seo.base translated per language
      i18n:
        fr: { title: 'Tarifs', description: 'Des tarifs simples et transparents.' }
    components:
      - { type: text, element: h1, content: 'Pricing' }
```

Each language of a page needs its own canonical, or search engines read the others as duplicates. With several languages and `BASE_URL` set, a page with no canonical names its own address in each.

## `noindex` and `robots`

`noindex: true` always wins: beside `robots: follow` it renders `noindex, follow`, and the page leaves the sitemap.

:::details When `robots` is refused

A `robots` string asking for indexing (`index` or `all`) beside `noindex: true` is refused by `sovrium validate`, naming both keys.

:::

## `openGraph` and `twitter`

`openGraph` controls the card a share shows; `twitter` adds X's card, where `card` is required. A card with no `title` or `description` takes the page's.

```yaml
meta:
  title: Spring menu
  openGraph:
    image: /share/spring-menu.png # PNG or JPEG, 1200 by 630, under 8 MB
    imageAlt: Three plates of the spring menu
    siteName: Chez Lucie
  twitter: { card: summary_large_image } # crops to 2:1: keep the subject centred
```

`og:locale` follows the language served; other languages are listed as `og:locale:alternate`. `openGraph.image` and `openGraph.url` take a `$t:` key, and a path is emitted as a full address. An attachment field is shared as its file's address.

:::details When a sharing tag is refused or left out

- An `openGraph.image` or `twitter.image` ending in `.avif` (query string ignored) is refused: X, LinkedIn, Slack and iMessage cannot show AVIF. Use PNG, JPEG or WebP.
- A `canonical` or `openGraph.url` from a record that is not `http(s):` or a site path is left out.
- An image that resolves empty emits no image tag; the platform picks its own.
- A `$frontmatter` key the article does not declare leaves its tag out.
- Sovrium does not emit the image's width and height yet, so a platform fetches it before its first preview.

:::

<!-- sovrium:options MetaSchema depth=1 -->

<!-- sovrium:options OpenGraphSchema depth=2 -->

<!-- sovrium:options TwitterCardSchema depth=2 -->

JSON-LD, favicons and `customElements` are `meta` properties too, in **Structured Data & Favicons**, beside the resource hints the engine writes.

## Related reading

- **Structured Data & Favicons**: JSON-LD, icons, resource hints.
- **Pages Overview**: `sitemap` and `rss`, which complement `meta`.
- **Collection Pages**: per-record metadata.
- **Markdown & Content Directories**: per-article metadata.
- **Languages**: the language codes `i18n` is keyed by.
- **Media Components**: the images these tags reference.
