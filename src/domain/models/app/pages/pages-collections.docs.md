# Collection Pages

> One route per table record with `collection`: neighbours, staying inside a parent, resuming where a reader stopped, and a slug per language.

`collection` turns one page into a route per record of a table, with the record's values on the page.

## `collection`

Put a dynamic segment in `path` and name the field that fills it with `slugField`. `filter` limits which records get a page.

```yaml
name: my-blog
tables:
  - name: posts
    fields:
      - { name: title, type: single-line-text }
      - { name: slug, type: single-line-text }
      - { name: body, type: long-text }
      - { name: published, type: checkbox }
pages:
  - name: Blog Post
    path: /blog/:slug
    collection:
      table: posts
      slugField: slug
      filter:
        - { field: published, operator: eq, value: true }
    rss: { limit: 20 }
    components:
      - { type: text, element: h1, content: '$record.title' }
      - { type: text, content: '$record.body', props: { format: markdown } }
```

The record is `$record.*` everywhere on the page, `meta` included, so each record gets its own title and card. `$collection.previous.*` and `$collection.next.*` name its neighbours, also inside a `$t:` translation (`Previous: $collection.previous.title`).

:::details What a visitor sees, and what stays out of the page

- A URL matching no record answers `404`, as does a deleted record, a record the table's `read` refuses, and a record the row-level `read` rule hides. All four give the same page.
- A field the visitor may not read resolves to nothing, in components and in `meta`. A neighbour the visitor may not see is skipped for the nearest one they may.
- A neighbour's values print as text, even inside HTML you wrote: a title holding markup shows its characters.
- A record value is never written into an analytics `initScript` or a `customElements` script or style. Those keep the `$record` reference as written.
- A `neq` filter leaves out a record whose field is empty and keeps one holding empty text.

:::

## Staying inside a parent, and resuming

`collection.scope: <field>` keeps previous and next among records sharing the current record's value, so the last lesson of a course has no Next. `collection.resume` exposes the first record of the scope the reader has no row for in `table`: her next unfinished lesson.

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

Once she has a row for every record, `$collection.resume` is empty and the link is not drawn.

## A slug per language

Give `slugField` one field per language, and write `path` per language with each segment named after its field. The two addresses of a record become each other's `hreflang` alternates, in the language switcher and the sitemap.

```yaml
pages:
  - name: case-study
    path: { fr: /cas/:slug_fr, en: /cases/:slug_en }
    collection:
      table: cases
      slugField: { fr: slug_fr, en: slug_en }
```

A translatable `single-line-text` field already holds a slug per language. Name it once, beside a `path` per language:

```yaml
pages:
  - name: case-study
    path: { fr: /cas/:slug, en: /cases/:slug }
    collection:
      table: cases
      slugField: slug
```

:::details When a per-language slug is refused or has no page

- A record whose slug is empty in a language has no page there, and no alternate. The translation fallback never fills a slug.
- `sovrium validate` refuses a slug map naming an undeclared language, a missing or non-text field, or a translatable field. It also refuses a plain `path`, or a path whose segment does not name its language's field.
- A slug field that is not `unique` gets a warning. Make it `unique`; a translatable field is then unique within each language.

:::

## Related reading

- **Markdown & Content Directories**: pages rendered from markdown files.
- **Routing & Paths**: the dynamic segment a collection fills.
- **SEO & Metadata**: per-record metadata.
- **Pages Overview**: the full page property table.
