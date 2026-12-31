# Creating Pages

> **Feature Area**: Pages - Core Configuration
> **Schema**: `src/domain/models/app/pages/`
> **E2E Specs**: `specs/pages/creating-pages/`

---

## Overview

Pages in Sovrium are defined declaratively in the app schema. Each page has a unique ID, name, path (URL route), and components containing content. Pages support scripts and configurable SEO metadata.

### Comprehensive Page Configuration Reference

```yaml
pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    meta:
      title: Blog Post | My App
      description: Read our latest blog post
      canonical: https://example.com/blog
      openGraph:
        title: Blog Post
        description: Read our latest blog post
        image: https://example.com/og.jpg
        type: article
      twitter:
        card: summary_large_image
        site: '@myapp'
      robots: index, follow
    access:
      require:
        - admin
        - editor
      redirectTo: /login
      redirectTo: /login
    collection:
      table: posts
      slugField: slug
      filter:
        - field: published
          operator: eq
          value: true
    components:
      - type: container
        element: section
        children:
          - { type: text, element: h1, content: $record.title }
      - type: menubar
        menus:
          - label: actions
            items:
              - label: Edit
                action:
                  type: navigate
                  path: /edit
                  onSuccess:
                    toast:
                      message: Opened
                      variant: info
                  onError:
                    toast:
                      message: Failed
                      variant: error
      - type: context-menu
        menuItems:
          - label: Delete
            action:
              type: crud
              operation: delete
              table: posts
              onSuccess:
                toast:
                  message: Deleted
                  variant: success
              onError:
                toast:
                  message: Delete failed
                  variant: error
      - type: badge
        content: Published
        badgeVariant: secondary
      - type: file-upload
        uploadAction:
          type: crud
          operation: create
          table: media
          onSuccess:
            toast:
              message: Uploaded
              variant: success
          onError:
            toast:
              message: Upload failed
              variant: error
      - type: reorderable-list
        reorderable: true
        onReorder:
          type: toast
          message: Reordered
          variant: success
    scripts:
      externalScripts:
        - src: https://cdn.example.com/analytics.js
          defer: true
          module: true
          integrity: sha384-abc123
          position: head
      external:
        - src: https://cdn.example.com/tracking.js
          async: true
          defer: false
          module: false
          integrity: sha256-xyz789
          crossorigin: anonymous
      inlineScripts:
        - code: "console.log('page loaded')"
          position: body-end
      features:
        comments: true
      config:
        apiUrl: https://api.example.com
    allowedTables:
      - posts
      - comments
    vars:
      siteName: My Blog
      year: 2025
    # `toasts` positions and times the page's toast stack; a toast's own text
    # comes from the action that raises it.
    toasts:
      position: top-right
      duration: 3000
    layout:
      sidebar:
        - dataSource:
            table: articles
          template:
            label: $record.title
            href: /blog/$record.slug
    sitemap:
      changefreq: weekly
      priority: 0.8
    markdown:
      file: content/blog-post.md
      toc:
        maxDepth: 3
        position: sidebar
    contentDir:
      directory: content/blog
      slugFrom: filename
      include: '*.md'
      sort:
        field: date
        order: desc
      filter:
        published: true
    source:
      file: content/about.md
    presence: true
  - id: dashboard
    name: dashboard
    path: /dashboard
    components:
      - type: search-input
        publishes: { bindTo: tasks-filter, param: q }
        placeholder: Search...
      - type: filter-bar
        publishes: { bindTo: tasks-filter }
        fieldsFrom: { table: tasks }
      - type: table
        dataSource:
          table: tasks
          bindTo: tasks-filter
          sharedFilter: {}
        autoSave:
        columns:
          - field: name
            label: Name
        selection:
          mode: multiple
        pagination:
          pageSize: 25
          position: bottom
        summary:
          - field: amount
            function: sum
        bulkActions:
          - label: Archive
            action:
              type: crud
              operation: update
              table: tasks
        onRowClick:
          type: navigate
          path: /tasks/$id
```

---

## US-PAGES-CREATING-PAGES-DEFINE-IDENT: Define Pages Array and Page Identifiers

**As a** developer,
**I want to** define an array of pages with unique identifiers in my app schema,
**so that** my application has multiple routes with distinct content that can be referenced reliably.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        element: section
        props:
          id: hero
        children:
          - { type: text, element: h1, content: Welcome to My App }
  - id: about
    name: about
    path: /about
    components:
      - type: text
        props:
          id: about-content
        content: About us content here
  - id: contact
    name: contact
    path: /contact
    components:
      - type: form
        props:
          id: contact-form
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                       | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-001                     | Pages array must contain at least one page                                                                                                                      | ✅     |
| APP-PAGES-002                     | A page carrying only the minimal configuration (`name`, `path`, `meta`, `components`) validates and renders at its path with `meta.title` as the document title | ✅     |
| APP-PAGES-003                     | A complete page configuration adding `id` and `scripts` renders with `data-page-id` set to the declared id                                                      | ✅     |
| APP-PAGES-004                     | A page whose `path` is the root `/` serves the homepage there                                                                                                   | ✅     |
| APP-PAGES-005                     | Nested URL paths such as `/products/pricing` resolve to their page and render its `meta.title`                                                                  | ✅     |
| APP-PAGES-006                     | Direct component definitions inside `components` render inline, without any named component reference                                                           | ✅     |
| APP-PAGES-007                     | Component references substitute their `vars` into the `$variable` placeholders of the referenced component                                                      | ✅     |
| APP-PAGES-009                     | Client-side `scripts.features` and `scripts.external` entries inject the declared external script tag into the page                                             | ✅     |
| APP-PAGES-010                     | Multiple page configurations render at correct paths                                                                                                            | ✅     |
| APP-PAGES-011                     | Components are reusable across pages via $ref                                                                                                                   | ✅     |
| APP-PAGES-ID-001                  | A page `id` such as `home-page-123` is a unique string identifier, exposed on the rendered page as `data-page-id`                                               | ✅     |
| APP-PAGES-ID-002                  | A page `id` drawn from the shared common-definitions pattern, such as `page-1`, renders as `data-page-id`                                                       | ✅     |
| APP-PAGES-ID-003                  | The page `id` is optional: a page omitting it still renders, with the id auto-generated                                                                         | ✅     |
| APP-PAGES-ID-004                  | A UUID such as `550e8400-e29b-41d4-a716-446655440000` is accepted as a page identifier                                                                          | ✅     |
| APP-PAGES-ID-005                  | Numeric string identifiers such as `12345` are accepted as a page `id`                                                                                          | ✅     |
| APP-PAGES-ID-006                  | Page ids stay unique across every entry in the `pages` array, each page rendering its own `data-page-id`                                                        | ✅     |
| APP-PAGES-DEFINE-IDENT-REGRESSION | Developer defines pages array and unique page identifiers                                                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/`
- **E2E Spec**: `specs/pages/creating-pages/define-pages-array-and-page-identifiers.spec.ts`

---

## US-PAGES-CREATING-PAGES-NAME-SCRIPT-TOAST: Page Names, Scripts, and Toast Configuration

**As a** developer,
**I want to** assign human-readable names to pages, configure custom scripts, and control toast notification behavior,
**so that** pages can be identified in navigation, customized with page-specific functionality, and notify users consistently.

### Configuration

```yaml
pages:
  - id: home-page
    name: home-page
    path: /
    toasts:
      position: top-right
      duration: 3000
    scripts:
      externalScripts:
        - src: /js/analytics.js
          async: true
        - src: /js/home-animations.js
          defer: true
      external:
        - src: 'https://cdn.example.com/widget.js'
          position: head
    components: []
  - id: checkout
    name: checkout
    path: /checkout
    toasts:
      position: bottom-center
      duration: 5000
    components: []
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                  | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-NAME-001                     | Page name must be non-empty string                                                                         | ✅     |
| APP-PAGES-NAME-002                     | A page `name` drawn from the shared common-definitions name pattern renders its page                       | ✅     |
| APP-PAGES-NAME-003                     | Simple lowercase page names such as `about` are accepted                                                   | ✅     |
| APP-PAGES-NAME-004                     | Single-word page names such as `pricing` and `contact` are accepted as identifiers                         | ✅     |
| APP-PAGES-NAME-005                     | snake_case page names with underscores are accepted; `home_page` renders as `data-testid="page-home-page"` | ✅     |
| APP-PAGES-NAME-006                     | Typical page names (home, about, pricing, contact) are accepted as the documented examples                 | ✅     |
| APP-PAGES-NAME-007                     | Empty page name returns validation error                                                                   | ✅     |
| APP-PAGES-NAME-008                     | A page `name` is an internal identifier separate from the URL `path`, exposed as `data-page-name`          | ✅     |
| APP-PAGES-012                          | Scripts are injected into page HTML                                                                        | ✅     |
| APP-PAGES-013                          | Script async attribute is respected                                                                        | ✅     |
| APP-PAGES-014                          | Script defer attribute is respected                                                                        | ✅     |
| APP-PAGES-015                          | Scripts load in specified order                                                                            | ✅     |
| APP-PAGES-016                          | External script URLs are validated                                                                         | ✅     |
| APP-PAGES-017                          | Inline scripts are supported                                                                               | ✅     |
| APP-PAGES-TOASTS-001                   | Page toast position is configurable                                                                        | ✅     |
| APP-PAGES-TOASTS-002                   | Page toast duration is configurable                                                                        | ✅     |
| APP-PAGES-NAME-SCRIPT-TOAST-REGRESSION | Developer configures page names, scripts, and toast notifications                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/`, `src/domain/models/app/pages/toasts.ts`
- **E2E Spec**: `specs/pages/creating-pages/page-names-scripts-and-toast-configuration.spec.ts`

---

## US-PAGES-CREATING-PAGES-004: Page Paths (Routing)

**As a** developer,
**I want to** define URL paths for each page,
**so that** users can navigate to pages via their browser.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: / # Root path
    components: []
  - id: about
    name: about
    path: /about # Static path
    components: []
  - id: blog-post
    name: blog-post
    path: /blog/:slug # Dynamic parameter
    components: []
  - id: user-profile
    name: user-profile
    path: /users/:id/profile # Multiple segments
    components: []
  - id: not-found
    name: not-found
    path: /404 # Error page
    components: []
  - id: server-error
    name: server-error
    path: /500 # Server error page
    components: []
```

### Acceptance Criteria

| Spec ID                                                                                   | Criterion                                                                                                                                                                                                                                                           | Status |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PATH-001                                                                        | The root `/` is valid as the homepage path and serves the home page                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PATH-002                                                                        | A page `path` drawn from the shared common-definitions path pattern resolves at that URL                                                                                                                                                                            | ✅     |
| APP-PAGES-PATH-003                                                                        | Single-level paths with a leading slash such as `/about` and `/pricing` are accepted                                                                                                                                                                                | ✅     |
| APP-PAGES-PATH-004                                                                        | Multi-level URL paths such as `/products/pricing` and `/blog/article` are accepted                                                                                                                                                                                  | ✅     |
| APP-PAGES-PATH-005                                                                        | kebab-case URL segments such as `/our-team` and `/contact-us` are accepted                                                                                                                                                                                          | ✅     |
| APP-PAGES-PATH-006                                                                        | Typical URL patterns (`/`, `/about`, `/pricing`, `/contact`) serve as the documented examples                                                                                                                                                                       | ✅     |
| APP-PAGES-PATH-007                                                                        | `path` is required: a page omitting it fails validation and the server refuses to start                                                                                                                                                                             | ✅     |
| APP-PAGES-PATH-008                                                                        | Distinct paths give every page unique routing, each rendering at its own URL                                                                                                                                                                                        | ✅     |
| APP-PAGES-PATH-009                                                                        | A requested URL maps to its page configuration, rendering that page and its `meta.title`                                                                                                                                                                            | ✅     |
| APP-PAGES-PATH-010                                                                        | Dynamic route parameters such as `/blog/:slug` and `/products/:id` match concrete URLs and expose the captured segment                                                                                                                                              | ✅     |
| APP-PAGES-PATH-011                                                                        | With no `pages` declared, the default home page displays the app name, version, and description, and renders no components                                                                                                                                          | ✅     |
| APP-PAGES-PATH-012                                                                        | When pages exist but none declares the `/` path, the default home page displays at `/` while the declared routes still resolve                                                                                                                                      | ✅     |
| APP-PAGES-PATH-013                                                                        | A custom page declared at the `/` path renders instead of the default home page                                                                                                                                                                                     | ✅     |
| APP-PAGES-PATH-014                                                                        | The default home page does not render app-level components, only the app name, version, and description                                                                                                                                                             | ✅     |
| APP-PAGES-PATH-015                                                                        | A custom `/` page renders the components declared in its own sections, and the default home page is not shown                                                                                                                                                       | ✅     |
| APP-PAGES-PATH-016                                                                        | A page declared at the `/404` path renders as the custom 404 page for any unmatched URL                                                                                                                                                                             | ✅     |
| APP-PAGES-PATH-017                                                                        | With no custom 404 page declared, the default not-found page renders, titled `404 - Not Found`                                                                                                                                                                      | ✅     |
| APP-PAGES-PATH-018                                                                        | A page declared at the `/500` path renders as the custom 500 error page                                                                                                                                                                                             | ✅     |
| APP-PAGES-PATH-019                                                                        | With no custom 500 page declared, the default error page renders, titled `500 - Internal Server Error`                                                                                                                                                              | ✅     |
| APP-PAGES-PATH-020                                                                        | Default 404 page uses app theme tokens (bg-background / text-foreground / text-foreground-muted / text-primary), not hard-coded gray/blue, so it inherits the theme and renders correctly in dark mode                                                              | ✅     |
| APP-PAGES-PATH-032                                                                        | A page declared at `/` that refuses to render, its page-level record binding unreadable for the caller, answers the ordinary 404, never the default home page with the app's name, version and description; a caller who can read the record gets the declared page | ✅     |
| APP-PAGES-PATH-033                                                                        | `sovrium validate` refuses two pages declaring the same path, naming both pages and the path, and passes a static path beside a dynamic one under it                                                                                                                | ✅     |
| APP-PAGES-PATH-034                                                                        | `sovrium validate` refuses a page at `/menu` beside a page at `/menu/`, since the router serves both at one address                                                                                                                                                 | ✅     |
| APP-PAGES-PATH-035                                                                        | A duplicate path reached through a `$ref` page file is refused with a message naming that file                                                                                                                                                                      | ✅     |
| APP-PAGES-PATH-036                                                                        | A page whose path is written out answers its address wherever it is declared, before a page whose path has a parameter there; a path that captures the rest of the address comes last                                                                               | ✅     |
| The `APP-PAGES-ROUTING-REGRESSION` workflow for this story is tracked in the              |
| [Regression Tests](#regression-tests) table below rather than as a row here, matching how |
| [`US-PAGES-REDIRECTS`](./redirects.md) lists its own regression.                          |

> **Declaration and spelling are two stories.** This one answers "which page does this declared
> `path` resolve to, and what is served when none is declared". "Which URL is the canonical spelling
> of that path" belongs to
> [`US-PAGES-CREATING-PAGES-TRAILING-SLASH`](#us-pages-creating-pages-trailing-slash-trailing-slash-normalization)
> below (`021`..`031`, [DEC-079](../../decisions.md)).
>
> **The default home page (`032`).** It is the answer for an app that declares NO `/`, and only for
> that app: an app that declares a `/` page which refuses to render answers 404.
>
> **One address, one page (`033`..`035`).** The router compares paths with the trailing slash
> ignored, so `/menu` and `/menu/` are one address and only one of two pages declaring it is ever
> served. `sovrium validate` refuses the configuration instead, naming both pages and the address
> (`Pages "menu" and "seasonal-menu" both claim /menu`), and names the page file when the second
> page comes through a `$ref`. A static path beside a dynamic one under it (`/menu` and
> `/menu/:slug`) is not a duplicate and still passes. Which of two overlapping static and dynamic
> paths wins (`/menu/new` beside `/menu/:slug`) is a routing precedence question, outside these
> criteria.

### Implementation References

- **Schema**: `src/domain/models/app/pages/`
- **Route matching**: `src/domain/kernel/matching/route-matcher.ts`
- **E2E Spec**: `specs/pages/creating-pages/page-paths-routing.spec.ts`

---

## US-PAGES-CREATING-PAGES-TRAILING-SLASH: Trailing-Slash Normalization

**As a** developer,
**I want to** have a trailing slash on a URL resolve to the same page as the slash-free form,
**so that** a visitor arriving on `/docs/` from a link, a bookmark, or a search result reaches the
page instead of a 404.

### Configuration

Normalization is engine behaviour, not a configurable option — there is no schema key to turn it on.
What a config controls is which paths exist to normalize toward, and whether a locale prefix is in
play:

```yaml
pages:
  - id: manifesto
    name: manifesto
    path: /manifesto # `/manifesto/` 301s here
    components: []
  - id: docs-index
    name: docs-index
    path: /docs/ # authored WITH a slash: served in place, never stripped
    components: []
languages:
  default: en
  supported:
    - code: en # `/en/` keeps its slash — stripping it loops against APP-LANGUAGES-030
      locale: en-US
      label: English
      direction: ltr
```

### Acceptance Criteria

| Spec ID                                                                                            | Criterion                                                                                                                                   | Status |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PATH-021                                                                                 | A trailing-slash URL 301-redirects to the slash-free path in an app declaring no languages                                                  | ✅     |
| APP-PAGES-PATH-022                                                                                 | A trailing-slash URL whose page exists only under a locale prefix 301-redirects to the slash-free path                                      | ✅     |
| APP-PAGES-PATH-023                                                                                 | A locale-prefixed trailing-slash URL 301-redirects to the slash-free path under the same locale                                             | ✅     |
| APP-PAGES-PATH-024                                                                                 | The bare language root keeps its trailing slash and is served 200, never redirected                                                         | ✅     |
| APP-PAGES-PATH-025                                                                                 | A path carrying no trailing slash is served in place and never redirected                                                                   | ✅     |
| APP-PAGES-PATH-026                                                                                 | A trailing-slash URL that resolves under no page stays a clean 404 with no `Location`                                                       | ✅     |
| APP-PAGES-PATH-027                                                                                 | Reserved asset and API namespaces are never normalized by the trailing-slash redirect                                                       | ✅     |
| APP-PAGES-PATH-028                                                                                 | The trailing-slash redirect preserves the incoming query string byte-identically                                                            | ✅     |
| APP-PAGES-PATH-029                                                                                 | Repeated trailing slashes collapse to the slash-free path in a single redirect hop                                                          | ✅     |
| APP-PAGES-PATH-030                                                                                 | A page authored with a trailing slash in its `path` is served at that URL, not redirected                                                   | ✅     |
| APP-PAGES-PATH-031                                                                                 | A trailing-slash URL whose page is not anonymously readable stays a clean 404 with no `Location`, indistinguishable from an undeclared path | ✅     |
| Both regression workflows for this story — `APP-PAGES-ROUTING-REGRESSION-2` (the canonicalization  |
| workflow) and `APP-PAGES-ROUTING-REGRESSION-3` (the access gate on it) — are tracked in the        |
| [Regression Tests](#regression-tests) table below rather than as rows here, matching how           |
| [`US-PAGES-REDIRECTS`](./redirects.md) lists its own regression. They keep the                     |
| `APP-PAGES-ROUTING-REGRESSION-<n>` family name they were authored under: renumbering them would    |
| rewrite IDs that [DEC-079](../../decisions.md) names, and regression coverage is checked           |
| COLLECTIVELY per spec FILE, so both siblings landing in this file is all the family ordinal has to |
| mean.                                                                                              |

### Notes

**Trailing-slash normalization (`APP-PAGES-PATH-021..031`).** See [DEC-079](../../decisions.md). The
router compares paths exactly, so the normalizer is what brings `/en/docs/` or `/en/manifesto/` to
its page. The bare language root is carved out of the normalizer rather than handled by it.

**This is page routing, not i18n.** It holds in a monolingual app declaring no `languages` block at
all, which is why `APP-PAGES-PATH-021` boots exactly that app. Only the two-hop composition
(`/docs/` → `/docs` → `/en/docs`) and the root `Vary` header are language concerns; those live in
`US-I18N-MULTI-LANGUAGE-APPS-004` as `APP-LANGUAGES-050..052`.

**Direction: strip toward the slash-free form.** Sovrium page paths are authored without a trailing
slash, the `contentDir.index` 301 canonicalizes that way, and every internal link the engine emits
is slash-free.

**The bare language root is exempt.** `APP-LANGUAGES-030` answers `/en` with a 301 **to** `/en/`, so
stripping `/en/` would loop. `APP-PAGES-PATH-024` holds that exemption and `APP-PAGES-PATH-026`
holds the resolve gate.

**The resolve gate.** A stripped path is redirected only when it resolves directly OR via the DEC-078 language fallback; any other trailing-slash URL answers a plain 404 with no redirect. Both halves are needed: on a multilingual site `/docs` resolves to nothing by itself (only `/en/docs` does).

**The redirect target is public (`APP-PAGES-PATH-031`).** A redirect is emitted only toward a page
anyone may read ([`isPublicPage`](../../../../src/domain/models/app/pages/is-public.ts), the
predicate that filters static emission and the search index), through both resolution branches. Any
other trailing-slash URL answers the same clean 404 as an undeclared path. A path that resolves WITH
its slash is served in place and emits no redirect, so the gate does not apply to it.

**Server mode only**, matching DEC-078: `sovrium build` emits no redirects at all.

### Implementation References

- **Schema**: `src/domain/models/app/pages/`
- **Path pattern** (permits authoring `path: '/docs/'`, which `APP-PAGES-PATH-030` exercises):
  `src/domain/kernel/identity/definitions.ts` (`PathSchema`)
- **Route matching** (exact string equality): `src/domain/kernel/matching/route-matcher.ts`
- **Normalizer**: `src/presentation/api/pages/url-canonicalization-routes.ts`
- **Mount point** (between `setupContentDirIndexRedirectRoutes` and `setupLanguageRoutes`:
  `/:lang/*` is terminal, so the normalizer is mounted before it):
  `src/presentation/api/pages/page-routes.ts`
- **Access gate**: `src/domain/models/app/pages/is-public.ts` (`isPublicPage`)
- **E2E Spec**: `specs/pages/creating-pages/trailing-slash-normalization.spec.ts`

---

## US-PAGES-CREATING-PAGES-005: Page Components

**As a** developer,
**I want to** define components within each page,
**so that** I can compose page content from reusable components.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: container
        element: section
        props:
          id: hero
        children:
          - { type: text, element: h1, content: Welcome }
          - { type: text, element: p, content: Build amazing apps }
          cta:
            text: Get Started
            link: /signup
      - type: container
        element: section
        props:
          id: features
        children:
          - type: text
            element: h2
            content: Features
          - type: text
            content: Fast and Secure
      - type: container
        element: section
        props:
          id: testimonials
        children:
          - type: text
            element: h2
            content: What our users say
```

**Sheet-trigger actions** — an interactive component placed inside a page's `components` array can carry the `openSheet` action (discriminated by `action: openSheet`, with a per-trigger `props.width` override) instead of a `crud`/`navigate` action. This lets a page open a slide-in record-detail sheet from a button click, table row/bulk/column action, kanban card click, gallery card click, calendar event or date click, dropdown-menu or menubar item, or file upload, without a full page navigation. One action slot does not accept it: `onReorder` (a toast action). The example below wires every context on a single page:

```yaml
pages:
  - id: drawer-trigger-showcase
    name: drawer-trigger-showcase
    path: /records
    components:
      # Generic button — bare `action` field opens the drawer on click
      - type: button
        content: View details
        action:
          action: openSheet
          component: record-detail
          props:
            width: 560
      # Data-table — row click, bulk action, and column action
      - type: table
        dataSource:
          table: contacts
        columns:
          - field: name
            label: Name
          - type: actions
            actions:
              - label: Quick view
                action:
                  action: openSheet
                  component: record-detail
                  props:
                    width: 520
        onRowClick:
          action: openSheet
          component: record-detail
          props:
            width: 600
        bulkActions:
          - label: Review selected
            action:
              action: openSheet
              component: record-detail
              props:
                width: 600
        autoSave:
          saveMode: onBlur
      # Kanban — card click
      - type: kanban
        dataSource:
          table: tasks
        card:
          onClick:
            action: openSheet
            component: record-detail
            props:
              width: 500
        drag:
          enabled: true
      # Gallery — card click
      - type: gallery
        dataSource:
          table: products
        galleryCard:
          onClick:
            action: openSheet
            component: record-detail
            props:
              width: 520
      # Calendar — event click and date click
      - type: event-calendar
        dataSource:
          table: events
        dateField: start
        labelField: title
        calendarEvent:
          onEventClick:
            action: openSheet
            component: record-detail
            props:
              width: 580
        calendarInteraction:
          onDateClick:
            action: openSheet
            component: record-detail
            props:
              width: 460
      # Dropdown-menu — menu item
      - type: dropdown-menu
        triggerLabel: Actions
        menuItems:
          - label: Quick view
            action:
              action: openSheet
              component: record-detail
              props:
                width: 480
      # Menubar — nested menu item
      - type: menubar
        menus:
          - label: Record
            items:
              - label: Open detail
                action:
                  action: openSheet
                  component: record-detail
                  props:
                    width: 520
      # File-upload — uploadAction
      - type: file-upload
        accept: image/*
        uploadAction:
          action: openSheet
          component: record-detail
          props:
            width: 500
      # Reorderable-list — `onReorder` is a toast action, so a reorder confirms
      # in place rather than opening a drawer.
      - type: reorderable-list
        reorderable: true
        onReorder:
          type: toast
          message: Order saved
          variant: success
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                           | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SECTIONS-001          | A direct component definition renders as its `element`, carrying the `props.id` and `className` it declares         | ✅     |
| APP-PAGES-SECTIONS-002          | Generic component properties in `props` (`id`, `className`, `style`, arbitrary `data-*`) reach the rendered element | ✅     |
| APP-PAGES-SECTIONS-003          | The component tree nests to unlimited depth, rendering the text at the bottom of a four-level `children` chain      | ✅     |
| APP-PAGES-SECTIONS-004          | A `text` component renders its `content` into the declared `element`, keeping its `className`                       | ✅     |
| APP-PAGES-SECTIONS-005          | Interactive behaviors declared in `interactions` apply at runtime: a `hover` scale becomes a CSS transform          | ✅     |
| APP-PAGES-SECTIONS-006          | A component declaring `responsive` overrides for different screen sizes renders                                     | ✅     |
| APP-PAGES-SECTIONS-007          | A reusable component reference is instantiated with its `vars`, substituting `$title` and `$subtitle`               | ✅     |
| APP-PAGES-SECTIONS-008          | Hybrid composition holds: one `components` array mixes direct definitions with component references                 | ✅     |
| APP-PAGES-SECTIONS-009          | Complex layouts compose through nested container, flex, grid, and card levels down to the innermost heading         | ✅     |
| APP-PAGES-SECTIONS-010          | `interactions` and `responsive` features combine on a single component, which still renders                         | ✅     |
| APP-PAGES-SECTIONS-011          | Form building holds: a `form` component with `input` children and a submit `button` renders a working form          | ✅     |
| APP-PAGES-SECTIONS-012          | Rich media content renders: `image`, `video`, `audio`, and `iframe` components each appear with their `src`         | ✅     |
| APP-PAGES-COMPONENTS-REGRESSION | Developer composes pages from typed and nested components                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/`, `src/domain/models/app/pages/components/`
- **E2E Spec**: `specs/pages/creating-pages/page-components.spec.ts`

---

## US-PAGES-CREATING-PAGES-QUERY-PROPS: Query Props

**As a** developer,
**I want to** declare which URL query parameters a page accepts, each with a closed set of values and a default,
**so that** a shareable link changes what the page shows, without a query string ever being able to break it.

### Configuration

`page.query` opens one URL parameter per entry, referenceable anywhere `$var` substitution runs as `$query.<name>`: a dashboard's period selector changes what the page shows through its address.

```yaml
pages:
  - name: dashboard
    path: /dashboard
    query:
      period:
        default: 7d
        enum: [24h, 7d, 30d]
    components:
      - type: text
        props:
          id: period-label
        content: Showing the last $query.period
```

`/dashboard` renders `7d`; `/dashboard?period=30d` renders `30d`.

The **closed allow-list is the point**, and it buys three things. A query string is attacker-controlled, so an open string would put arbitrary input into every substitution site. A stale bookmark is not an error condition, so an unknown value falls back to `default` and the page answers **200** — never 400. And bounding the accepted set makes the response space finite (`enum.length` renderings rather than one per arbitrary string), which is what keeps a rendered page cacheable per value rather than per URL.

Two things are checked at decode time: `default` and `onUnknown` must each be one of their own `enum` values, and each property name must be lowercase kebab-case so it is usable as a URL key.

#### Telling "omitted" apart from "unknown"

`default` answers both questions at once, and for a period selector that is right: a stale `?period=90d` should show the same dashboard a bare `/dashboard` shows. For a **filter** it is wrong in a way the page cannot repair — `?category=nonsense` clamps to `all` and renders the unfiltered grid, so the page confidently answers a question nobody asked. A config page has no `if`, so the only way it can say "no such category" is for the two cases to arrive as two different values.

```yaml
query:
  category:
    default: all
    enum: [all, buttons, forms, unknown]
    onUnknown: unknown
```

`onUnknown` names an **`enum` member**, and does not pass the supplied string through. Three reasons, all pointing the same way: keeping the raw value would unbound the response space (the resolved values are the page-cache dimension, so any visitor could mint unbounded cache entries out of one URL); it would put attacker-controlled text into every `$query.<name>` substitution site, which is the hazard the allow-list removes; and `visibility.query` values are checked at decode against this same `enum`, so a resolved value outside it would name a state no gate could ever match. Naming a member costs one declared value and keeps all three properties.

Omitted, an unknown value falls back to `default`. `?category=` — the key present with an empty value — counts as **unknown**: the empty string can never be an `enum` member, so "supplied, and not accepted" is the only true reading of it.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                   | Status |
| ------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-QUERY-PROPS-001 | A page with no query string renders its declared default                                    | ✅     |
| APP-PAGES-QUERY-PROPS-002 | A permitted value in the URL changes what the page renders                                  | ✅     |
| APP-PAGES-QUERY-PROPS-003 | A value outside the allow-list falls back to the default and still answers 200              | ✅     |
| APP-PAGES-QUERY-PROPS-004 | Two permitted values render differently within one session                                  | ✅     |
| APP-PAGES-QUERY-PROPS-005 | A default outside its own enum is refused at boot, naming the property                      | ✅     |
| APP-PAGES-QUERY-PROPS-006 | An unknown value resolves to `onUnknown` while an omitted one still resolves to the default | ✅     |
| APP-PAGES-QUERY-PROPS-007 | An `onUnknown` outside its own enum is refused at boot, naming the key it came from         | ✅     |

**A record id travels in the path (DEC-466).** A query parameter accepts only a closed set of values, so a link cannot carry a free value such as a record id (`/issues?selected=42`). A page at `/issues/:id` bound with `dataSource: { table, mode: single, param: id }` reads the row as the reader, and the record pages answer 404 for a row she may not read.

### Implementation Notes

- `-004` holds the page cache to the query: two values of one property never share a rendered copy.
- The property-name rule is enforced by `collectPageBindingViolations`, not by refining the record's key schema. Effect 4's `Schema.Record` silently DROPS an entry whose key fails its key schema, so a typo'd `Period:` would become a property that simply does not exist — no error, and a `$query.Period` that never resolves.
- The request query reaches the render pipeline as `PageRequestContext.requestQuery`; `$query.<name>` resolution joins the `$var` walker.

### Implementation References

- **Schema**: `src/domain/models/app/pages/query.ts` → `PageQuerySchema`, `PageQueryPropSchema`
- **Schema**: `src/domain/models/app/pages/page.ts` → `query`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **Substitution**: `src/domain/models/app/pages/vars.ts`, `src/presentation/render/elements/component-renderer.tsx`
- **E2E Spec**: `specs/pages/creating-pages/query-props.spec.ts`

---

## US-PAGES-CREATING-PAGES-APP-VARS: App Variables

**As a** developer,
**I want to** reference the serving app's own name, version and address — and the version of the engine under it — in any page string,
**so that** a page can print what is serving it instead of hardcoding a copy that goes stale.

### Configuration

`$app.*` prints what is serving the page, with a closed set of tokens. `vars` are fixed at author time, `$query.*` reads the URL and `$t:` reads the translation catalogue; none of them says "the name of this app" or "the address this instance answers on".

```yaml
pages:
  - name: home
    path: /
    components:
      - type: text
        element: h1
        content: $app.label
      - type: text
        content: Version $app.version, served from $app.origin
```

| Token                | Value                                                    |
| -------------------- | -------------------------------------------------------- |
| `$app.name`          | the config `name` — an npm-style slug (`acme-console`)   |
| `$app.label`         | that name in display form, title-cased (`Acme Console`)  |
| `$app.version`       | the declared `version`, or nothing when none is declared |
| `$app.origin`        | the scheme + host THIS request arrived on                |
| `$app.basePath`      | the base this app is being SERVED at (`''`, `/_admin`)   |
| `$app.engineVersion` | the version of the SOVRIUM ENGINE running this instance  |

Two name tokens, because a config `name` is a slug: right in a URL or an element id, wrong in page chrome.

The set is **closed**, for the same reason `page.query`'s is. An open path expression over the config would put any config value one typo away from a rendered page. A token outside the set is left verbatim, so the omission is visible rather than silently blank.

`$app.version` is the ONE exception to "left verbatim", and always resolves — to the empty string when the app declares none. It is the only name in the set whose absence is a legal, permanent property of a **valid** config. Inside a **structured** value, such as `data-island-props='{"appVersion":"$app.version"}'`, a surviving literal would read as a real version.

#### `$app.engineVersion`: the engine under the app

Operator chrome names the app and then the engine under it: `$app.label v$app.version (Sovrium v$app.engineVersion)`. `$app.version` is the SERVING app's declared version, which under a mount is the **operator's**; `$app.engineVersion` is the Sovrium engine running the instance.

**It is in `$app.*`** because `$app.*` means _the app SERVING the page_, and the engine version, like `origin`, is a fact about the serving rather than about the config. The three tokens of the sentence above resolve in one pass.

**It follows `origin`'s rule, not `version`'s.** The engine always HAS a version (`getSovriumVersion()` falls back to `'0.0.0'` and never throws), so a surviving literal can only mean the caller was not threaded one.

**It is threaded, not read.** `resolveAppVarValues` is domain-pure, and the version comes from a build-time `__SOVRIUM_VERSION__` define or a `package.json` read, both infrastructure.

**It needs no page-cacheability signal.** It varies with the binary, not with the request: two renders from one process cannot disagree, and a new binary is a new process with a cold cache.

#### `$app.basePath`: printing a route, where linking one already works

A page can already LINK mount-portably. `mount-hrefs.ts` rewrites the head of every NAVIGATION key — `href`, `navigate`, `to`, `url`, `hrefTemplate` — so a mount-relative `/design-system/ui-kit/button` becomes the right URL wherever the app is mounted. What it deliberately never rewrites is `content`: a path a page PRINTS as text is not a link, and a walk that prefixed every string would corrupt prose that merely contains a slash.

So a page that shows a reader the route it is on prints `$app.basePath` before it, and reads true wherever the app is mounted.

**It is in `$app.*`** because `origin` is exactly as much a fact about the serving as the base path is. They are two halves of one address: `$app.origin$app.basePath/x` composes an absolute URL.

**It follows `origin`'s rule, not `version`'s.** ABSENT means the caller has no mount context and the token survives verbatim. An empty base is a legitimate ANSWER for a standalone app, so it is not used as the default for "unknown".

**It needs no page-cacheability signal.** `$app.origin` trips one because it varies with the `Host` header, which the path-keyed cache cannot see. `$app.basePath` varies only with the mount, and a mounted render never reaches that cache.

#### In the head: `meta.title` and `meta.description` (`-014`)

`meta.title` and `meta.description` resolve `$app.*` (and `$param.*`, `APP-PAGES-PARAM-BEYOND-ROWS-006`), whether the reference is spelled in the page or arrives inside the translation a `$t:` title names, so an embedded app's tab names the app serving it:

```yaml
languages:
  translations:
    en: { meta.records: $app.label — Records }
    fr: { meta.records: $app.label — Enregistrements }
pages:
  - name: records
    path: /records
    meta: { title: $t:meta.records }
```

Every channel a title reaches the reader by agrees: the server's `<title>` and `<meta name="description">`, the page metadata the client repaints the tab from after a language switch, and the title an in-place navigation adopts. `$query.*` stays out of the head — a reader-typed value has no business being echoed into an indexed title.

#### `$app.path`: the address the visitor asked for (`-010`)

`$app.path` is the path of the current request, decoded, without its query string: a missing-route page can print "Nothing at /about yet."

**It is in `$app.*`**, for the reason `basePath` and `origin` are: `$app.origin$app.path` composes the full address in one pass. **It is text a visitor chose**: it is escaped like any other substituted value, never interpreted as markup. **Every missing address answers with its own path**: the page that answers a missing route is rendered per request, so two misses never share one rendered copy.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-APP-VARS-001 | `$app.label` and `$app.name` print the app serving the page                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-APP-VARS-002 | `$app.version` prints the declared version, and resolves to nothing when there is none                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-APP-VARS-003 | `$app.origin` prints the address this request arrived on                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-APP-VARS-004 | An undeclared `$app` token is left verbatim                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-APP-VARS-005 | Substitution reaches props and hrefs, not only text content                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-APP-VARS-006 | A page referencing `$app.origin` is never served from another host's cached copy                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-APP-VARS-007 | An undeclared `$app.version` leaves a structured island prop parseable, not poisoned by the literal                                                                                                                                                                                                      | ✅     |
| APP-PAGES-APP-VARS-008 | `$app.basePath` resolves to the empty string for an app served at the root                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-APP-VARS-009 | `$app.engineVersion` prints the running engine's version, and not the app's own                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-APP-VARS-010 | `$app.path` prints the address the visitor asked for, on the page that answers a missing route, per request, as text                                                                                                                                                                                     | ✅     |
| APP-PAGES-APP-VARS-011 | `$app.path` inside an author HTML template prints an address carrying markup as text: no element is built from it and no script runs                                                                                                                                                                     | ✅     |
| APP-PAGES-APP-VARS-012 | A forwarded scheme carrying markup never turns `$app.origin` into an element, even behind a declared proxy: the printed origin is only ever an `http` or `https` address                                                                                                                                 | ✅     |
| APP-PAGES-APP-VARS-013 | `$app.label` prints the declared `displayName` while `$app.name` keeps the identifier                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-APP-VARS-014 | `$app.*` resolves in a page's `meta.title` and `meta.description`, including inside the `$t:` translation they name, in every language: the server's `<title>` and description, the live tab, and the tab after an in-place language switch all print the app, and no reference survives in the document | ✅     |
| APP-PAGES-APP-VARS-015 | `$app.engineVersion` and `$app.label` resolve on the `/404` page exactly as on a page that exists                                                                                                                                                                                                        | ✅     |

> The oracle of `-009` is `GET /api/admin/config/version`, which is why it is the one `$app.*`
> criterion that signs in. The endpoint is admin-gated; the TOKEN is not, and resolves server-side on
> a public page like every other `$app.*`.
>
> | APP-PAGES-APP-VARS-REGRESSION-2 | A page composes the full `<app> v<ver> (Sovrium v<engine>)` identity line (regression) | ⏳ |
> | APP-PAGES-APP-VARS-REGRESSION-3 | A missing route tells the developer which address it was (regression) | [ ] |
> | APP-PAGES-APP-VARS-REGRESSION-4 | A request header never writes markup into a page (regression) | [ ] |

### Implementation Notes

- **No schema field.** `$app.*` is a render-time substitution, resolved by a resolver over `components` and `layout`, BEFORE data-source resolution, so a token works anywhere a string does.
- **`$app.origin` makes a page DYNAMIC.** It embeds the request host in the HTML, so the page is not stored in the path-keyed page cache (`DYNAMIC_PAGE_SIGNALS` in `domain/models/app/pages/page-cacheability.ts`). `-006` asserts it through `X-Forwarded-Host`.
- **There is no `$app.language`.** `$t:` localises copy and `meta.lang` sets the document language.
- **An embedded app needs it most.** A console mounted into an operator's app prints the OPERATOR's name and origin, neither of which its own config can contain; `breadcrumb.home: { label: $app.label }` is one use.

### Implementation References

- **Substitution**: `src/presentation/render/resolve/app-vars-resolver.ts`
- **Display form**: `src/domain/models/app/admin/admin-data-nav.ts` → `brandLabel`
- **Origin**: `resolveRequestBaseUrl` (X-Forwarded-Host / X-Forwarded-Proto aware)
- **Markup in a substituted value (`-011`, `-012`)**: `src/presentation/render/resolve/app-vars-resolver.ts` and `src/presentation/render/elements/html-element-renderer.tsx`: a substituted value is drawn as text, and the scheme of the printed origin is `http` or `https` (`src/domain/kernel/url/request-base-url.ts`).
- **Cacheability**: `src/domain/models/app/pages/page-cacheability.ts` → `DYNAMIC_PAGE_SIGNALS`
- **Engine version**: `getSovriumVersion()` (`src/infrastructure/process/version.ts`) → build-time define, `package.json` fallback, `'0.0.0'` last resort; reported by `GET /api/admin/config/version`
- **Threading**: `src/presentation/render/resolve/app-vars-resolver.ts` → `src/presentation/render/page/page-collection-resolver.ts` → `src/presentation/render/page/render-page.tsx` (`renderPageByPath` and `renderPage`) → `src/presentation/api/admin/mounted-app-routes.ts`, the same chain `basePath` already travels
- **E2E Spec**: `specs/pages/creating-pages/app-variables.spec.ts`

---

## US-PAGES-CREATING-PAGES-REQUIRES: Page Capability Requirements

**As a** developer,
**I want to** declare the capabilities a page needs from the app serving it,
**so that** a page that has nothing to operate on is absent rather than reachable and empty.

### Configuration

```yaml
pages:
  - name: api-keys
    path: /api-keys
    requires: [auth.apiKeys]
    components:
      - type: text
        element: h1
        content: API keys
```

A page whose requirements are not ALL met is **not registered**: the path 404s, and the page appears in no sitemap, no command-palette page list and no derived navigation.

The vocabulary is a closed set, so a typo is a decode error naming every accepted value rather than a page that silently never appears:

`auth`, `auth.apiKeys`, `auth.twoFactor`, `auth.groups`, `auth.organizations`, `auth.passkeys`, `auth.magicLink`, `auth.oauth`, `auth.sso`, `auth.signUp`, `auth.passwordReset`, `auth.scopeTables`, `tables`, `forms`, `links`, `automations`, `agents`, `buckets`, `connections`, `analytics`, `analytics.full`.

`decisions`, `signatures`, `pages`, `components`, `assets.templates`, `design.brand`, `design.voice` and `data` close the set for an operator console that shows a row only for what the host declares:

- `assets.templates` holds when at least one `assets` entry is a template (html, svg, partial, text, docx, xlsx or pptx). A font, a picture or a data file is an asset but renders nothing to preview.
- `design.brand` holds when `design` declares its identity half — a logo, colour roles, imagery, principles or a zone map. Colour, type and radius tokens alone are a theme, not a brand.
- `data` holds when the app stores something whose readers can be granted: at least one table, form or bucket. The list is AND, so this one capability is how a page asks for "any of the three".

A page's `requires` also governs the way TO it: a sidebar entry whose destination is a page the host does not meet is dropped with that page, and a sidebar group left with no entry draws no heading. A link to a path that is no page of the app is untouched.

A declared-but-empty collection counts as absent — `tables: []` is not "this instance has tables", and a page that lists them would have nothing to list.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                      | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-REQUIRES-001 | A page whose requirement is met is served normally                                                             | ✅     |
| APP-PAGES-REQUIRES-002 | A page whose requirement is unmet is not registered at all                                                     | ✅     |
| APP-PAGES-REQUIRES-003 | An unmet page is absent from the sitemap                                                                       | ✅     |
| APP-PAGES-REQUIRES-004 | Every listed capability must hold, not merely one                                                              | ✅     |
| APP-PAGES-REQUIRES-005 | A declared-but-empty collection does not satisfy its capability                                                | ✅     |
| APP-PAGES-REQUIRES-006 | A capability outside the closed set is refused at boot                                                         | ✅     |
| APP-PAGES-REQUIRES-007 | An explicitly disabled capability does not satisfy it                                                          | ✅     |
| APP-PAGES-REQUIRES-008 | A capability turned ON by the same key still satisfies it                                                      | ✅     |
| APP-PAGES-REQUIRES-009 | Decisions and component templates each gate a page on the host declaring them                                  | ✅     |
| APP-PAGES-REQUIRES-010 | A template asset meets `assets.templates`; fonts and data files alone do not                                   | ✅     |
| APP-PAGES-REQUIRES-011 | The identity half of `design` meets `design.brand`, tokens alone do not; a declared voice meets `design.voice` | ✅     |
| APP-PAGES-REQUIRES-012 | Any one of a table, a form or a bucket meets `data`                                                            | ✅     |
| APP-PAGES-REQUIRES-013 | A sidebar entry leading to an unmet page is dropped, and a group left with no entry draws no heading           | ✅     |

#### "Declared" has to mean ENABLED

Three capabilities are named by a key whose schema admits a literal `false`: `auth.apiKeys`, `auth.twoFactor` and `analytics`. A `false` leaves the feature's routes unregistered, so it counts as unmet (`-007`), and the key turned on counts as met (`-008`). `analytics` is read through `analyticsIsEnabled`, the predicate the analytics endpoints use.

The other capabilities are arrays, where `[]` counts as absent, or a Struct, which cannot be `false`.

### Implementation Notes

- **"Host app" means the app the page is SERVED FOR.** Standalone it is the page's own config. For an EMBEDDED app, a console mounted into an operator's app ships pages whose usefulness depends on config it does not own, and `requires` is evaluated against the OPERATOR's app.
- **Every predicate is a plain read of the decoded config — no I/O, no env, no database.** That is the entry criterion for the closed set, and it keeps registration a boot-time decision.
- **`AND`, not `OR`.** A page needing either of two capabilities is two pages, or one page whose components carry their own `visibility`.
- **`auth.organization` is NOT in the set.** There is no `auth.organization` key in `AppSchema`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/requires.ts` → `PAGE_CAPABILITIES`, `PageCapabilitySchema`, `PageRequiresSchema`
- **Schema**: `src/domain/models/app/pages/page.ts` → `requires`
- **Predicates**: `src/domain/models/app/pages/page-requires.ts` → `isCapabilityMet`, `pageRequirementsMet`
- **E2E Spec**: `specs/pages/creating-pages/page-capability-requirements.spec.ts`
- **E2E Spec (mount)**: `specs/admin/dashboard/page-requires.spec.ts`

---

## US-PAGES-CREATING-PAGES-ROUTE-PARAM-ALLOW-LIST: Route Param Allow List

**As a** developer,
**I want to** constrain a `:segment` to the set of values a read endpoint supplies,
**so that** a mistyped URL answers 404 instead of rendering a page-shaped emptiness.

### Configuration

A `:segment` matches anything. `/kinds/settee` renders `/kinds/:kind` and the reader gets a page built around a value nothing supplied — so a dead link looks live, and an author cannot tell a wrong URL from an empty record.

`params` closes that: the page names the read endpoint that supplies the permitted values, and a segment it does not supply answers 404. A `$param`-bound `table` naming no declared table answers the same way.

```yaml
pages:
  - name: Component type
    path: /design-system/ui-kit/:type
    params:
      type:
        system:
          endpoint: /api/admin/schema/component-types
        valueKey: type
```

| Key                      | Meaning                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| `params.<name>`          | the `:segment` being constrained — must be declared by this page's own `path` |
| `params.<name>.system`   | the shared rows envelope: `endpoint`, `rowsKey`, `idKey`, a static `query`    |
| `params.<name>.valueKey` | row key holding each permitted value (default: the envelope's `idKey`)        |

Declaring the map narrows the parameters it names and **no others** — a two-segment path may constrain one segment and leave the other open.

### 404, never a default

A path segment is part of a resource's identity where a query parameter is one view of it. That is why `page.query` clamps an unknown value to its `default` and this refuses outright.

**Failure is closed.** A source that cannot be read answers 404 rather than serving every segment: an allow-list is the page's statement of which URLs exist, so a page that cannot evaluate it does not know that this URL exists — and the alternative lets an unreachable endpoint silently unlock every segment.

### There is deliberately no `limit`

A truncated option list offers fewer choices. A truncated **allow-list** answers 404 for URLs that exist, silently, on whichever entries happened to sort last — and looks exactly like those pages never having been built. An endpoint that genuinely pages is narrowed through the envelope's own `query`, where the author states the bound.

### Three envelope keys are refused

Each because it cannot mean anything before the route is known to exist: `param` (the set deciding whether a segment is real would itself be chosen by an unvouched segment), `bindTo` and `sharedFilter` (no page exists yet to carry a filter control).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                 | Status |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ROUTE-PARAMS-001 | A segment the source supplies is served; one it does not answers 404                      | ✅     |
| APP-PAGES-ROUTE-PARAMS-002 | The page follows the source, so a segment that 404s starts answering when its row appears | ✅     |
| APP-PAGES-ROUTE-PARAMS-003 | The permitted values come from `valueKey`, not from the row identity                      | ✅     |
| APP-PAGES-ROUTE-PARAMS-004 | Only the named parameters are constrained; the others stay open                           | ✅     |
| APP-PAGES-ROUTE-PARAMS-005 | A source that cannot be read answers 404 rather than serving every segment                | ✅     |

### Implementation Notes

- **`-002` holds the page to its source.** The same URL, the same session, the same config: 404, then a row appears, then 200.
- **`-003` holds `valueKey`.** Its negative half tells it from the envelope's `idKey`.
- **The check sits where the other route 404s live**: `render-page.tsx` returns `undefined` and the route layer answers 404, exactly as it does for an unmatched path, an undeclared route-bound table, a missing collection slug and an unresolvable specimen subject.
- **This is not a rows binding.** It supplies no record, so `$record.` scope is unchanged and nothing joins the record-binding walk.
- **A specimen page without `params` decides for itself.** `APP-PAGES-DESIGN-PRIMITIVES-014` 404s a refused specimen type by name: its page declares no `params`, so the specimen is the authority on which URLs it serves. `APP-PAGES-DESIGN-PRIMITIVES-023` pins the other polarity. See DEC-120.

### Implementation References

- **Schema**: `src/domain/models/app/pages/params.ts` → `PageParamsSchema`, `PageParamPropSchema`
- **Schema**: `src/domain/models/app/pages/page.ts` → `params`
- **Envelope**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Source shape mirrored**: `src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts` → `SelectSystemOptionSourceSchema`
- **Decode rules**: `src/domain/models/app/pages/route-param-allow-list-validation.ts` → family 16
- **Precedent**: `src/presentation/render/resolve/route-bound-table-resolver.ts`
- **Decision**: `docs/user-stories/decisions.md` → DEC-120
- **E2E Spec**: `specs/pages/creating-pages/route-param-allow-list.spec.ts`

---

## Regression Tests

| Spec ID                                  | Workflow                                                            | Status |
| ---------------------------------------- | ------------------------------------------------------------------- | ------ |
| `APP-PAGES-DEFINE-IDENT-REGRESSION`      | Developer defines pages array and unique page identifiers           | `[x]`  |
| `APP-PAGES-NAME-SCRIPT-TOAST-REGRESSION` | Developer configures page names, scripts, and toast notifications   | `[x]`  |
| `APP-PAGES-ROUTING-REGRESSION`           | Developer configures static, dynamic, wildcard, and reserved paths  | `[x]`  |
| `APP-PAGES-ROUTING-REGRESSION-2`         | Trailing-slash URLs reach their canonical path (DEC-079)            | `[x]`  |
| `APP-PAGES-ROUTING-REGRESSION-3`         | Trailing-slash normalization never discloses a gated page (DEC-079) | `[x]`  |
| `APP-PAGES-COMPONENTS-REGRESSION`        | Developer composes pages from typed and nested components           | `[x]`  |
| `APP-PAGES-QUERY-PROPS-REGRESSION`       | A declared query property drives the render and falls back safely   | `[ ]`  |
| `APP-PAGES-APP-VARS-REGRESSION`          | An app prints its own name, version and address across a page       | `[ ]`  |
| `APP-PAGES-REQUIRES-REGRESSION`          | A capable host serves the gated page, an incapable one does not     | `[ ]`  |
| `APP-PAGES-ROUTE-PARAMS-REGRESSION`      | An operator's own rows decide which URLs a page serves              | `[ ]`  |

---

## Coverage Summary

| User Story                                     | Title                                        | Spec Count              | Status   |
| ---------------------------------------------- | -------------------------------------------- | ----------------------- | -------- |
| US-PAGES-CREATING-PAGES-DEFINE-IDENT           | Define Pages Array and Page Identifiers      | 16                      | Complete |
| US-PAGES-CREATING-PAGES-NAME-SCRIPT-TOAST      | Page Names, Scripts, and Toast Configuration | 16                      | Complete |
| US-PAGES-CREATING-PAGES-004                    | Page Paths (Routing)                         | 25                      | Complete |
| US-PAGES-CREATING-PAGES-TRAILING-SLASH         | Trailing-Slash Normalization                 | 11                      | Complete |
| US-PAGES-CREATING-PAGES-005                    | Page Components                              | 12                      | Complete |
| US-PAGES-CREATING-PAGES-QUERY-PROPS            | Query Props                                  | 7                       | Complete |
| US-PAGES-CREATING-PAGES-APP-VARS               | App Variables                                | 15                      | Complete |
| US-PAGES-CREATING-PAGES-REQUIRES               | Page Capability Requirements                 | 13                      | Complete |
| US-PAGES-CREATING-PAGES-ROUTE-PARAM-ALLOW-LIST | Route Param Allow List                       | 5                       | Complete |
| **Total**                                      |                                              | **120 + 16 regression** |          |
