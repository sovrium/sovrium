# Open Graph Metadata

> **Feature Area**: Pages - SEO & Metadata - Open Graph Protocol
> **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `open-graph.ts`
> **E2E Specs**: `specs/pages/meta/open-graph.spec.ts`

---

## Overview

Open Graph protocol tags (`og:title`, `og:description`, `og:image`, etc.) control how pages appear when shared on social platforms like Facebook, LinkedIn, Slack, and Discord.

---

## US-PAGES-META-OPEN-GRAPH: Open Graph Metadata

**As a** developer,
**I want to** configure Open Graph tags for pages,
**so that** my content displays properly when shared on social media.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    meta:
      openGraph:
        title: 'My App - Build Amazing Things'
        description: 'A powerful platform for building web applications'
        type: website # website | article | product | profile
        url: https://myapp.example/
        image: https://myapp.example/og-image.png
        imageAlt: My App Preview
        siteName: My App
        locale: en_US
        determiner: the
        video: https://myapp.example/intro.mp4
        audio: https://myapp.example/podcast.mp3
      og:site_name: My App
```

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                    | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-OG-001          | Renders `og:title`, `og:description`, `og:type`, and `og:url` from a minimal Open Graph configuration                                                                                                        | ✅     |
| APP-PAGES-OG-002          | `og:title` content stays within the 90-character social display length                                                                                                                                       | ✅     |
| APP-PAGES-OG-003          | `og:description` content stays within the 200-character social card length                                                                                                                                   | ✅     |
| APP-PAGES-OG-004          | `og:type` renders each content type: website, article, book, profile, video, and music                                                                                                                       | ✅     |
| APP-PAGES-OG-005          | Renders `og:image` with the configured social sharing image URL                                                                                                                                              | ✅     |
| APP-PAGES-OG-006          | Renders `og:image:alt` with the configured alternative text for the social image                                                                                                                             | ✅     |
| APP-PAGES-OG-007          | Renders `og:site_name` so the site is distinguished from the page title                                                                                                                                      | ✅     |
| APP-PAGES-OG-008          | `og:locale` renders the content language in `language_TERRITORY` format                                                                                                                                      | ✅     |
| APP-PAGES-OG-009          | Renders `og:determiner` with the grammatical article placed before the title                                                                                                                                 | ✅     |
| APP-PAGES-OG-010          | Renders `og:video` with the configured video URL for video content sharing                                                                                                                                   | ✅     |
| APP-PAGES-OG-011          | Renders `og:audio` with the configured audio URL for audio content sharing                                                                                                                                   | ✅     |
| APP-PAGES-OG-012          | `og:title`, `og:description`, `og:image`, and `og:site_name` are all attached for an enhanced social sharing card                                                                                            | ✅     |
| APP-PAGES-OG-REGRESSION   | User can complete full Open Graph workflow                                                                                                                                                                   | ✅     |
| APP-PAGES-OG-013          | `sovrium validate` refuses an `openGraph.image` whose path ends in `.avif`, exits 1, and names the key together with PNG, JPEG and WebP as the accepted formats                                              | ✅     |
| APP-PAGES-OG-REGRESSION-2 | An AVIF sharing image is refused before the app is served                                                                                                                                                    | ✅     |
| APP-PAGES-OG-014          | In an app declaring more than one language, a page with `openGraph` emits one `og:locale:alternate` per other declared language, in `language_TERRITORY` form, and never repeats its own `og:locale`         | ✅     |
| APP-PAGES-OG-REGRESSION-3 | A shared link names every language the page exists in                                                                                                                                                        | ✅     |
| APP-PAGES-OG-015          | One page gives each language its own sharing image from a `$t:` key or a `/` path, emitted as a full address on the request host                                                                             | ✅     |
| APP-PAGES-OG-016          | `sovrium validate` accepts a `$t:` key followed by the rest of the address in `openGraph.url`, and each language shares its own resolved address                                                             | ✅     |
| APP-PAGES-OG-017          | A collection page shares the record value behind a `$t:` key in `og:description` and `twitter:description`, as `meta.description` does                                                                       | ✅     |
| APP-PAGES-OG-018          | A sharing card or Twitter card declared without a description falls back to the resolved description, and a declared one is kept                                                                             | ✅     |
| APP-PAGES-OG-019          | A canonical or sharing address that resolves from the record to anything but an http(s) address is left out of the head                                                                                      | ✅     |
| APP-PAGES-OG-020          | An `openGraph.image` or `twitter.image` that resolves to an empty value, such as a record whose cover attachment is blank, emits no `og:image` or `twitter:image` tag, while a written image address is kept | ✅     |
| APP-PAGES-OG-021          | An `openGraph.url` built from `$app.origin` and the record shares the page's full address, as the canonical does                                                                                             | ✅     |
| APP-PAGES-OG-022          | An attachment field used as `openGraph.image` or `twitter.image` is shared as its file address on the request host, never as the stored value                                                                | ✅     |
| APP-PAGES-OG-023          | A `$t:` key whose value names the record resolves in `og:title`, `og:image:alt`, `twitter:title` and `twitter:image:alt`, as `meta.title` does                                                               | ✅     |
| APP-PAGES-OG-024          | A sharing card declared without a locale names the language it is read in as `og:locale`                                                                                                                     | ✅     |
| APP-PAGES-OG-025          | `sovrium validate` accepts a `$t:` key in `openGraph.locale`, and each language shares its own locale                                                                                                        | ✅     |
| APP-PAGES-OG-026          | A sharing card or Twitter card declared without a title takes the resolved page title, in the language it is read in                                                                                         | ✅     |
| APP-PAGES-OG-REGRESSION-4 | A bilingual page shares a card in each language                                                                                                                                                              | [ ]    |

### A sharing card per language, from one page (`-015`)

`openGraph.image` takes an absolute URL, a `$record.<field>` template, a `$t:` key resolved in the language the page is served in, or a path starting with `/`, emitted as a full address on the host the request arrived on — `og:image` is always absolute, as the protocol requires. One bilingual page therefore gives each language its own card.

### Share descriptions follow the page's record (`-017`, `-018`)

On a collection page a translation value may itself be a `$record` reference (`post.tagline: $record.tagline`). `meta.description`, `og:description` and `twitter:description` all resolve the key and then the reference inside it, so the three descriptions agree (`-017`).

When a page declares `openGraph` without a `description`, `og:description` takes the page's resolved `meta.description`; when it declares `twitter` without a `description`, `twitter:description` takes the resolved `openGraph.description` — what X reads in its absence — and otherwise the resolved `meta.description` (`-018`). A declared description is kept as written, and a page that declares neither card gains no tag.

### An address from the record is checked before it is shared (`-019`)

`meta.canonical` and `openGraph.url` may be a whole `$record` value. The resolved address goes through the check the engine applies to every address it writes into a page: an `http:` or `https:` address is emitted as written, anything else leaves the tag out, and the rest of the head is unchanged.

### Every card value resolves as the page's own (`-021` to `-026`)

Every value of `openGraph` and `twitter` that names text or an address resolves in the same passes as `meta.title` and `meta.canonical` — `$t:` in the served language, then `$app.*` and `$record.*` — and an attachment resolves to the address a browser can open (the bucket's files address on a public bucket, a signed link on a private one), made absolute on the request host. A card declared without a `locale` takes the served language's `locale` in Open Graph form (`fr-FR` → `fr_FR`); a card declared without a `title` takes the resolved `meta.title`. Neither fallback creates a card the page did not declare.

### Implementation References

- **Schema**: `src/domain/models/app/pages/meta/index.ts` -> `open-graph.ts`
- **AVIF refusal (OG-013)**: X, LinkedIn, Slack and iMessage do not render an AVIF sharing image. `sharing-image-validation.ts` beside the schema refuses it in validation, so it fails offline. The check reads the URL's path, so `https://cdn.example.com/og.avif?v=2` is refused and a `$record.*` binding is left to render time.
- **Locale alternates (OG-014)**: `OpenGraphMeta` in `src/presentation/render/page/open-graph-meta.tsx` emits one `og:locale:alternate` per other declared language, converting each `locale` (`fr-FR`) to Open Graph's `fr_FR`; the page's own language and `openGraph.locale` are excluded, and a language with no territory is skipped.

### Sharing-image dimensions

Sovrium emits `og:image` and `og:image:alt`, and no `og:image:width` or `og:image:height`: `openGraph.image` is an address the engine does not fetch, so it has no source for the numbers.

---

## Regression Tests

| Spec ID                   | Workflow                                     | Status |
| ------------------------- | -------------------------------------------- | ------ |
| `APP-PAGES-OG-REGRESSION` | Open Graph tags render correctly for sharing | ✅     |

---

## Coverage Summary

| User Story               | Title               | Spec Count | Status   |
| ------------------------ | ------------------- | ---------- | -------- |
| US-PAGES-META-OPEN-GRAPH | Open Graph Metadata | 26         | Complete |
| **Total**                |                     | **26**     |          |
