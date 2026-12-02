# Pages Overview

> What a page is: the server-rendered component tree, every page property, and the smallest config that serves a route.

A page is a route plus a tree of components, rendered on the server. `name`, `path` and `components` are required; everything else layers on top.

```yaml
name: my-app
pages:
  - name: Home
    path: /
    meta:
      title: Welcome
      description: The fastest way to ship internal tools.
    components:
      - type: text
        element: h1
        content: Build apps from config
      - type: container
        children:
          - { type: text, content: 'Get started in minutes.' }
```

Each property with a shape of its own has its own article: `path` in **Routing & Paths**, `components` in **The Component Model**, `meta` in **SEO & Metadata**, `access` and `layout` in **Layouts, Sidebars & Access**, `dataSource` and `query` in **Data Binding**, `collection` in **Collection Pages**, `markdown`, `contentDir` and `source` in **Markdown & Content Directories**, and `scripts` in **Scripts**.

## Header, footer and the skip link

Every page opens with a "Skip to main content" link for keyboard users. Rename it with `sovrium.page.skipToContent`. A first container with `element: header` sits before the main content, and a last one with `element: footer` after it, so the skip link lands past the header.

```yaml
- type: container
  element: main
  props: { id: main-content } # names this region as the page's main content
```

Use this in an app shell where the sidebar and header share a layout with the content.

## Languages a page is published in

In an app with several languages, a page is published in all of them, until it lists its own. Every other language is then a draft: it answers `404` and leaves the sitemap, `hreflang`, the language switcher, `llms.txt` and `sovrium build`.

```yaml
pages:
  - name: about
    path: /about
    languages: [en] # the default language must be listed
```

To review drafts, start a copy of the app that is not the published site with `PAGES_PREVIEW_DRAFT_LANGUAGES=true` (see **Environment Variables: Hosting Under a Supervisor**). Drafts are served there, marked not to be indexed.

:::details When `languages` is refused, or a draft still answers

- Refused at load, naming the page: a list in an app with no languages, an undeclared language, a list without the default language, an empty list, or a language listed twice.
- No redirect reaches or leaves a draft address. With `path: { en: /about, fr: /a-propos, de: /ueber-uns }` and `languages: [en, fr]`, `/fr/about` still redirects to `/fr/a-propos`; `/de/about` answers 404.
- A collection page's `languages` apply to every record page it draws.

:::

## App variables

`$app.*` tokens name the app serving the page, anywhere a string goes, including `meta.title` and inside a `$t:` translation.

```yaml
name: my-app
pages:
  - name: Home
    path: /
    meta: { title: '$app.label · Home' }
    components:
      - { type: text, element: h1, content: $app.label }
      - type: text
        content: v$app.version
        visibility:
          condition: { field: $app.version, operator: neq, value: '' } # nothing when no version
```

| Token                | Value                                                               |
| -------------------- | ------------------------------------------------------------------- |
| `$app.name`          | The config `name`, a slug                                           |
| `$app.label`         | `displayName`, else the name title-cased                            |
| `$app.version`       | The declared `version`, or empty                                    |
| `$app.origin`        | The scheme and host this request arrived on                         |
| `$app.basePath`      | Empty at a site root, `/_admin` for a mounted console               |
| `$app.engineVersion` | The Sovrium engine's version                                        |
| `$app.path`          | The path asked for, without the query string (useful on a 404 page) |

:::details When an `$app` token prints as written

A token outside the seven, such as `$app.description`, is left in the page as written, so you can spot the typo. A page using `$app.origin` is never served from the page cache.

:::

## Capability requirements

`requires` lists capabilities the app must declare. Otherwise the page is not registered: its path answers 404 and it leaves the sitemap, the command palette and the sidebar.

```yaml
name: my-app
pages:
  - name: api-keys
    path: /api-keys
    requires: [auth.apiKeys]
    components:
      - { type: text, element: h1, content: 'API keys' }
```

Use it when the pages ship with one config and run inside another app. A sidebar group left empty by it draws no heading.

:::details The capabilities, and the ones that read more than one key

- `auth`, `auth.apiKeys`, `auth.twoFactor`, `auth.groups`, `auth.passkeys`, `auth.magicLink`, `auth.oauth`, `auth.sso`, `auth.signUp`, `auth.passwordReset`, `auth.scopeTables`, `tables`, `forms`, `links`, `automations`, `agents`, `buckets`, `connections`, `analytics`, `analytics.full`, `decisions`, `signatures`, `pages`, `components`, `assets.templates`, `design.brand`, `design.voice`, `data`. Anything else is refused at startup.
- `analytics.full` needs `analytics` with `profile: full`.
- `assets.templates` needs at least one template asset (html, svg, partial, text, docx, xlsx, pptx).
- `design.brand` needs a logo, colour roles, imagery, principles or a zone map.
- `data` needs at least one table, form or bucket. An empty list counts as absent.

:::

## Page properties

<!-- sovrium:options PageSchema depth=1 -->

## Related reading

- **Routing & Paths**: how a `path` resolves.
- **Data Binding**: `dataSource` and reference substitution.
- **The Component Model**: the shared module system every component composes from.
- **SEO & Metadata**: the document head and social cards.
- **Tables Overview**: the data models pages render.
