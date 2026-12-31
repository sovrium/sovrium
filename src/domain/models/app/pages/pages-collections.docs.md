# Collection Pages

> One route per table record with `collection`: neighbours, staying inside a parent, resuming where a reader stopped, and a slug per language.

Use when the person asks: "a page for every blog post", "add Previous and Next links between lessons", "a Resume button to the next unfinished lesson", "French and English addresses for each case study".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: posts
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: slug, type: single-line-text, unique: true }
      - { id: 3, name: body, type: long-text }
      - { id: 4, name: published, type: checkbox }
pages:
  - name: blog-post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug # fills :slug
      filter: [{ field: published, operator: eq, value: true }] # which records get a page
    rss: { limit: 20 }
    meta: { title: $record.title }
    components:
      - { type: text, element: h1, content: $record.title }
      - { type: text, content: $record.body, props: { format: markdown } }
      - { type: text, content: 'Next: $collection.next.title' }
```

## Constraints

- `$record.*` works everywhere on the page, `meta` included, so each record gets its own title and card. `$collection.previous.*` and `$collection.next.*` name its neighbours, also inside `$t:` translations.
- `404`, the same page in every case: a URL matching no record, a deleted record, one the table's `read` refuses, one a row-level `read` rule hides.
- A field the visitor may not read resolves to nothing, in components and `meta`. A neighbour she may not see is skipped for the nearest she may.
- A neighbour's values print as text, even inside HTML: a title holding markup shows its characters.
- A record value never fills an analytics `initScript` or a `customElements` script or style; those keep the `$record` reference as written.
- A `neq` filter leaves out a record whose field is empty and keeps one holding empty text.

## Constraints on scope and resume

- `collection.scope: course` keeps previous and next among records sharing the current record's `course`, so a course's last lesson has no Next.
- `collection.resume: { table: completions, link: lesson, user: member }` exposes `$collection.resume.*`: the first record of the scope the reader has no row for in `completions`. Link it with `href: '/lessons/$collection.resume.slug'`.
- Once she has a row for every record, `$collection.resume` is empty and a link using it is not drawn.

## Constraints on slugs per language

- One field per language: `path: { fr: /cas/:slug_fr, en: /cases/:slug_en }` with `slugField: { fr: slug_fr, en: slug_en }`. A translatable `single-line-text` field holds a slug per language: name it once (`slugField: slug`) beside a `path` per language.
- The two addresses of a record become each other's `hreflang` alternates, in the language switcher and the sitemap.
- A record whose slug is empty in a language has no page there and no alternate; the translation fallback never fills a slug.
- Refused by `sovrium validate`: a slug map naming an undeclared language, a missing or non-text field, or a translatable field; a plain `path`; a path whose segment does not name its language's field.
- A slug field that is not `unique` gets a warning. A translatable `unique` field is unique within each language.

## Prove it live

`/blog/hello-world` shows that post's title as heading and tab title; an unpublished post's address answers `404`.
