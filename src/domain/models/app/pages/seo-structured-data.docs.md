# Structured Data & Favicons

> Emit Schema.org JSON-LD by hand or synthesise it per article, declare favicons for every device, and see which resource hints the engine writes for a page.

`meta.structuredData` (or its newer name `schema`) emits Schema.org JSON-LD that describes the page to search engines.

```yaml
name: my-blog
pages:
  - name: Article
    path: /articles/:slug
    meta:
      structuredData:
        '@context': https://schema.org
        '@type': Article
        headline: '$record.title'
        author: { '@type': Person, name: '$record.author' }
        image: '$record.cover'
        datePublished: '$record.published_at'
    components:
      - { type: text, element: h1, content: '$record.title' }
```

Instead of one object, `schema` can key blocks by type: `organization`, `person`, `localBusiness`, `product`, `article`, `breadcrumb`, `faqPage` and `educationEvent`. Each becomes its own block. Strings resolve `$t:` keys and `$app.*`, so `softwareVersion: $app.engineVersion` names the running version.

:::details What `sovrium validate` does not check

- Hand-written JSON-LD and the keyed blocks are emitted as written, not checked. A misspelled property ships. Test the page with a rich-results tool.
- Google retired the FAQ rich result in May 2026 and HowTo in 2023. A `faqPage` block is still valid, but earns no special listing.

:::

<!-- sovrium:options StructuredDataSchema depth=1 -->

## A list built from rows

`schema.itemList` builds an `ItemList` from a table on each request, so it follows the rows as they are published.

```yaml
name: app-gallery
pages:
  - name: gallery
    path: /apps
    meta:
      title: Apps
      schema:
        itemList:
          dataSource:
            table: apps
            filter:
              - { field: status, operator: eq, value: published }
            sort:
              - { field: name, direction: asc }
          item:
            name: $record.name
            url: /apps/$record.slug # emitted as a full address
    components:
      - { type: text, element: h1, content: Apps }
```

Rows are read as the visitor reads them. A search engine is a signed-out visitor, so a members-only table adds nothing to a public page.

:::details When an item list is refused or shorter

- An `item` with no `url`, or a `sort` direction other than `asc` or `desc`, is refused by `sovrium validate`.
- At most 100 rows. A row whose `name` or `url` field the visitor may not read is left out.

:::

<!-- sovrium:options ItemListSourceSchema depth=2 -->

## Article schema for a content directory

`structuredData: { enabled: true }` on a `contentDir` page builds JSON-LD for every article from its frontmatter: headline, description, `date` and `updated`.

```yaml
name: my-docs
pages:
  - name: docs
    path: /docs/:slug
    contentDir: { directory: content/docs, slugFrom: filename }
    meta:
      structuredData:
        enabled: true # exactly true
        type: TechArticle # or Article
        breadcrumbs: true # sections named as the sidebar names them
        organization: Sovrium # the publisher
    components:
      - { type: container, element: main }
```

:::details When the article toggle is refused

A `type` other than `TechArticle` or `Article`, a non-boolean `breadcrumbs`, or a non-string `organization` is refused by `sovrium validate`. An object without `enabled` is read as hand-written JSON-LD.

:::

## `favicons`

`favicons` takes an object (an `icon`, an `appleTouchIcon`, `sizes`) or a list of link tags. A `./` path reads from `public/` on every page.

```yaml
name: my-app
pages:
  - name: Home
    path: /
    meta:
      favicons:
        icon: ./favicon.svg
        appleTouchIcon: ./apple-touch-icon.png
        sizes:
          - { size: '32x32', href: ./favicon-32.png }
          - { size: '16x16', href: ./favicon-16.png }
    components:
      - { type: text, element: h1, content: 'Home' }
```

Without any favicon, `/favicon.ico` answers a neutral default. The list form is the only way to declare Safari's pinned-tab icon; `meta.favicon` takes a single bare path.

```yaml
favicons:
  - { rel: icon, href: ./favicon.svg, type: image/svg+xml }
  - { rel: mask-icon, href: ./mask.svg, color: '#6366f1' }
```

<!-- sovrium:options FaviconsConfigSchema depth=2 -->

<!-- sovrium:options FaviconItemSchema depth=2 -->

## Performance hints

The engine writes a page's resource hints itself. It preloads the built-in font file, fetches the first image first, and connects early to up to four other sites the page loads from.

A hint the engine cannot know, such as a host a script calls once it runs, goes in `customElements`:

```yaml
name: my-app
pages:
  - name: Home
    path: /
    meta:
      customElements: # any other head tag
        - { type: link, attrs: { rel: preconnect, href: 'https://api.example.com' } }
        - { type: meta, attrs: { name: theme-color, content: '#0f172a' } }
    components:
      - { type: text, element: h1, content: 'Home' }
```

:::details Which hints the engine writes

- **Font.** When body text uses the built-in face, its font file is preloaded once.
- **First image.** The `hero` image, otherwise the first image whose `loading` you did not set. Every other image waits until it nears the viewport.
- **Other sites.** Each site the page loads a script, a stylesheet or fonts from, at most four, in page order. An analytics provider or a script waiting for consent is not contacted before consent is given.
- **Low-data mode** writes none of these hints.

:::

:::details Why a page reference stays unfilled in a script

The `content` of a `script` or `style` in `customElements` is sent as written: `$record` and other references are not filled, so no visitor value becomes code. Put a per-page value in an attribute or the page's text.

:::

<!-- sovrium:options CustomElementSchema depth=2 -->

## Related reading

- **SEO & Metadata**: title, description, Open Graph, social cards.
- **Markdown & Content Directories**: the content directories synthesis applies to.
- **Scripts**: loading JavaScript, as opposed to hinting at it.
- **Ecoconception**: the footprint case for fewer, earlier requests.
