# Social Sharing Cards

> The card a shared link shows on LinkedIn, X, Slack or iMessage, with `meta.openGraph` and `meta.twitter`.

Use when the person asks: "when I share the link on LinkedIn it shows no picture", "use the dish photo when sharing the menu", "a big image card on X", "each post should share with its cover".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: menu
    path: /menu
    meta:
      title: Spring menu
      openGraph:
        image: /share/spring-menu.png # PNG or JPEG, 1200 by 630, under 8 MB
        imageAlt: Three plates of the spring menu
        siteName: Chez Lucie
      twitter: { card: summary_large_image } # crops to 2:1: keep the subject centred
    components: [{ type: text, element: h1, content: Spring menu }]
```

<!-- sovrium:options OpenGraphSchema depth=2 -->

<!-- sovrium:options TwitterCardSchema depth=2 -->

## Constraints

- A card with no `title` or `description` takes the page's. `twitter.card` is required when `twitter` is set.
- Per record: `openGraph: { type: article, image: $record.cover }`. An attachment field is shared as its file's address.
- `og:locale` follows the language served; other languages are listed as `og:locale:alternate`.
- `openGraph.image` and `openGraph.url` take a `$t:` key, and a path is emitted as a full address.
- Refused: an `openGraph.image` or `twitter.image` ending in `.avif` (query string ignored). X, LinkedIn, Slack and iMessage cannot show AVIF: use PNG, JPEG or WebP.
- An `openGraph.url` from a record that is not `http(s):` or a site path is left out.
- An image that resolves empty emits no image tag; the platform picks its own.
- A `$frontmatter` key the article does not declare leaves its tag out.
- The image's width and height are not emitted yet, so a platform fetches the image before its first preview.

## Prove it live

`curl /menu` holds `og:image` with the full address of `/share/spring-menu.png` and `twitter:card` set to `summary_large_image`.
