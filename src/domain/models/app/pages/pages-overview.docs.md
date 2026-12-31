# Pages Overview

> What a page is: a path plus a tree of components drawn on the server, its properties, and the `$app.*` tokens it can print.

Use when the person asks: "add a home page", "make a page that shows our clients", "put the app's name in the title", "add a footer to every page".

## Operation

`add_page` shows a table the app already has as a `list`, `board`, `calendar` or `form` page (`who`: `signed-in` by default, `anyone` for a public form):

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Clients"}'
```

A page of free content (headings, text, images) has no operation yet: edit the config.

## Config

```yaml
pages:
  - name: home
    path: /
    meta: { title: '$app.label · Home', description: Bookings for Riverside Studio. }
    components:
      - type: container
        element: header # drawn before the main content
        children: [{ type: text, element: h1, content: $app.label }]
      - { type: text, content: 'Book a session in two clicks.' }
      - type: container
        element: footer # drawn after it
        children: [{ type: text, content: v$app.version }]
```

<!-- sovrium:options PageSchema depth=1 -->

## Constraints

- `name`, `path` and `components` are required; `components: []` is allowed, a missing key is refused.
- Every page opens with a "Skip to main content" link. A first container with `element: header` sits before the main content, a last one with `element: footer` after it. Rename the link with the translation key `sovrium.page.skipToContent`.
- In an app shell, mark the content region with `{ type: container, element: main, props: { id: main-content } }` so the skip link lands there.
- `$app.*` tokens work anywhere a string goes, `meta.title` and `$t:` translations included.
- Other properties have their own article: `path` in **Routing & Paths**, `meta` in **SEO & Metadata**, `access` and `layout` in **Layouts, Sidebars & Access**, `dataSource` in **Data Binding**, `collection` in **Collection Pages**, `markdown` in **Markdown & Content Directories**, `languages` in **Page Languages and Drafts**, `requires` in **Pages Behind a Capability**, `scripts` in **Scripts**.

## Constraints on `$app` tokens

- `$app.name`: the config `name`, a slug.
- `$app.label`: `displayName`, else the name title-cased.
- `$app.version`: the declared `version`, or empty.
- `$app.origin`: the scheme and host the request arrived on. A page using it is never served from the page cache.
- `$app.basePath`: empty at a site root, `/_admin` for a mounted console.
- `$app.engineVersion`: the Sovrium engine's version.
- `$app.path`: the path asked for, without the query string (useful on a 404 page).
- Any other token, such as `$app.description`, is printed as written, so a typo shows on the page.
- To print nothing when there is no version: `visibility: { condition: { field: $app.version, operator: neq, value: '' } }`.

## Prove it live

`sovrium validate` passes, then `/` shows the app's label as its heading and the browser tab reads "Riverside Studio · Home".
