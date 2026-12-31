# Markdown Pages

> **Feature Area**: Pages - File-Based Markdown Authoring & Content Directory Collections
> **Extends**: `content-blocks.md` (existing `type: content` with `format: markdown`)
> **Schema**: `src/domain/models/app/pages/page.ts`
> **E2E Specs**: `specs/pages/layout/markdown-pages/`

---

## Overview

Inline markdown renders via `type: text` with `props.format: markdown` (see `content-blocks.md`). This specification adds two capabilities:

1. **Markdown authoring** (file-based loading + full-page markdown mode): Load `.md` files from the filesystem into any content component, with frontmatter extraction. Define an entire page from a single `.md` file — frontmatter becomes page metadata, body becomes content.
2. **Content directory collections**: Scan a folder of `.md` files to auto-generate routes, like Astro's content collections.

These features bridge the gap between Sovrium's configuration-driven approach and the developer-native file-based authoring workflow that frameworks like Astro, Hugo, and Next.js provide. Content lives in `.md` files in the project directory, managed with Git, authored in any editor — but rendered and served by Sovrium with full theming, SEO, i18n, and authentication support.

**Competitive Context**:

- **Astro**: Content Collections with type-safe frontmatter schemas, file-based routing, MDX components
- **Hugo**: File-based content in `content/` directory, YAML/TOML frontmatter, shortcodes
- **Next.js**: MDX integration via `@next/mdx`, dynamic imports, file-based routing
- **Docusaurus**: Docs and blog from `docs/` and `blog/` directories with frontmatter
- **Gatsby**: GraphQL-powered file sourcing with transformer plugins

**Sovrium Approach**: Markdown files are a content source alongside database tables. A page-level `source.file` property loads a page's body from a `.md` file. A page-level `markdown` property turns an entire page into a markdown-rendered document. A `contentDir` collection option scans a folder to generate routes — like Astro's content collections but with Sovrium's authentication, theming, and SEO infrastructure included.

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-001: Markdown Authoring

**As a** developer,
**I want to** author markdown content as `.md` files in my project directory and either embed it in pages or render entire pages from a single file,
**so that** I can create documentation, blog posts, and articles with minimal configuration while keeping content under Git tracking.

### Configuration

```yaml
pages:
  # Load markdown from a file into a content component
  - id: about
    name: about
    path: /about
    source:
      file: content/about.md
    components:
      - type: container
        props:
          className: max-w-3xl mx-auto px-4 py-12

  # Load markdown with frontmatter extraction
  - id: docs-page
    name: docs-page
    path: /docs/getting-started
    source:
      file: content/docs/getting-started.md
    meta:
      title: '$frontmatter.title'
      description: '$frontmatter.description'
    components:
      - type: container
        element: article
        props:
          className: prose max-w-3xl mx-auto
        children:
          - type: text
            content: '$frontmatter.title'

  # Full page from markdown file
  - id: privacy-policy
    name: privacy-policy
    path: /privacy
    markdown:
      file: content/privacy-policy.md
      layout: prose
      toc: true

  # Markdown page with custom wrapper components
  - id: changelog
    name: changelog
    path: /changelog
    markdown:
      file: content/changelog.md
      layout: prose
      toc:
        maxDepth: 3
        position: sidebar
    meta:
      title: '$frontmatter.title - Sovrium'
      description: '$frontmatter.description'

  # Inline markdown page (no external file)
  - id: terms
    name: terms
    path: /terms
    markdown:
      content: |
        ---
        title: Terms of Service
        ---

        # Terms of Service

        By using our service, you agree to these terms...
      layout: prose
```

#### Example Markdown File (`content/about.md`)

```markdown
---
title: About Us
description: Learn about our mission and team
author: Alice Johnson
publishedAt: 2025-06-15
---

# About Our Company

We build tools that empower teams to **own their data**.

## Our Mission

Digital sovereignty means you control your information...

![Team photo](/images/team.jpg)
```

#### Inline vs File-Based (Both Supported)

```yaml
components:
  # Inline markdown (existing — from content-blocks.md)
  - type: text
    props:
      format: markdown
    content: |
      # Inline Content
      Written directly in YAML config.

  # Data-bound markdown (existing — from content-blocks.md)
  - type: text
    props:
      format: markdown
    content: '$record.body'
```

### Layout Options

| Layout  | Description                                                                  | Rendered Structure                                                                      |
| ------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `prose` | Centred reading column, body set with Typeset at the inherited size          | `<article class="mx-auto max-w-3xl …">` holding `<div class="typeset">`                 |
| `docs`  | Collection sidebar, article and outline; body set with Typeset's docs preset | Three columns; the article holds `<div class="typeset typeset-docs">` beside its header |
| `full`  | Full-width content, no reading measure and no Typeset                        | `<article class="w-full …">`                                                            |
| `none`  | No wrapper — raw markdown HTML output                                        | `<div data-component="markdown" data-layout="none">` with the markdown HTML             |

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-001                  | A page's `source.file` loads its markdown body from the specified file path                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-002                  | File path is resolved relative to the project root (where `app.yaml` lives)                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-003                  | YAML frontmatter (between `---` delimiters) is parsed and available as `$frontmatter.*`                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-004                  | `$frontmatter.*` variables resolve in `meta`, `components`, and `children`                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-MARKDOWN-005                  | Markdown body (after frontmatter) is rendered as HTML with the same rules as inline markdown                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-006                  | Relative image paths in markdown are resolved relative to the `.md` file location                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-007                  | Non-existent file path produces a clear error at startup (not runtime 500)                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-MARKDOWN-008                  | A page's `source.file` and `markdown.content` are mutually exclusive (validation error if both specified)                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-009                  | HTML in markdown is sanitized to prevent XSS (consistent with content-blocks)                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-010                  | `markdown` property on a page definition renders the entire page from markdown                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-MARKDOWN-011                  | `markdown.file` loads from filesystem; `markdown.content` uses inline markdown                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-MARKDOWN-012                  | Frontmatter is parsed and available as `$frontmatter.*` in `meta` and sibling properties                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-MARKDOWN-013                  | `markdown.layout` controls the wrapper element (`prose`, `docs`, `full`, `none`)                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-014                  | Default layout is `prose` when not specified                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-015                  | `markdown.toc: true` generates a table of contents from headings (h2-h4 by default)                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-016                  | `markdown.toc.maxDepth` controls the deepest heading level included (default: 3)                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-017                  | `markdown.toc.position` supports `'top'` (inline before content) and `'sidebar'` (sticky sidebar)                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-018                  | Markdown page inherits theme tokens (typography, colors, spacing) from app theme                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-019                  | `markdown` and `components` are mutually exclusive on the same page (validation error)                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-031                  | A markdown link with a `javascript:` (or `data:`) scheme is neutralized to a harmless `#`; `http`/`https`/`mailto`/`tel` and relative links are preserved                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-149                  | A page with `layout: prose` renders its article with the same typographic styling as the docs layout: headings keep their spacing, lists keep their bullets                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-150                  | A page with `layout: docs` keeps that typographic styling unchanged                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-166                  | A page with `layout: prose` sets its rendered body with Typeset: on a wide screen the text keeps the inherited size at a 1.75 line height, each block opens 1.25em below the one before and keeps no margin below it, a section heading is 1.25 times the text, the block under a heading starts 1em below it, lists are indented 1.5em with markers in the muted colour, and inline code is 0.85em | ✅     |
| APP-PAGES-MARKDOWN-167                  | A page with `layout: docs` sets its rendered body with Typeset's docs preset: 15px text and 1.5em between blocks on a wide screen                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-168                  | On a phone, narrower than 48rem, the Typeset text is set 1.125 times the inherited size                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-169                  | A fenced code block in the flow keeps its own frame: it opens the same space below the paragraph before it as one paragraph opens below another, and a diff line's background reaches both inner edges of the block                                                                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-AUTHORING-REGRESSION | User can load file-based markdown and render full markdown pages (regression)                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-PROSE-REGRESSION     | The prose and docs layouts share the typographic styling end-to-end (regression)                                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-MARKDOWN-210                  | A `markdown.file` or `source.file` that is absolute (a leading `/`, a drive letter, `~`, a backslash) or holds a `..` segment is refused when the config loads, naming the value and what to write; a leading `./` is accepted                                                                                                                                                                      | ✅     |
| APP-PAGES-MARKDOWN-211                  | A `markdown.file` or `source.file` whose real location, links followed, is outside the project folder is served as a missing file: the page without a body or a date; a link to a file of the project is followed                                                                                                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-215                  | A `markdown.file` or `source.file` below a name starting with a dot, at any depth and in any letter case, or in the data directory, links followed, is served as a missing file; one of an ordinary folder is served                                                                                                                                                                                | ✅     |

### Typeset (APP-PAGES-MARKDOWN-166 … -169)

Per [DEC-644](../../../decisions.md), the reading layouts set their prose with shadcn/ui's Typeset (<https://ui.shadcn.com/docs/typeset>): one vendored stylesheet, unchanged from upstream, plus two presets of our own (`typeset-docs`, `typeset-chat`). `layout: prose` takes `typeset`, `layout: docs` takes `typeset typeset-docs`; `full` and `none` stay unstyled. `-149` and `-150` read only that lists are indented and headings spaced.

The specs read Typeset's contract off computed styles, as ratios of the text size wherever the value is relative, never off pixels of a screenshot: `-166` the base rhythm on a wide screen, `-167` the docs preset, `-168` the phone size bump (Typeset's own `48rem` breakpoint), `-169` a component in the flow. Typeset leaves every `data-slot` component to its own styles, so for `-169` the code block's padding and the bleed of its highlighted lines agree with each other.

### Implementation References

- **Extends**: `src/domain/models/app/pages/components/index.ts` → Existing `content` component type
- **Schema**: `src/domain/models/app/pages/markdown.ts` → `MarkdownSchema`
- **Schema**: `src/domain/models/app/pages/page.ts` → `markdown` property of `PageSchema`
- **Layouts**: `src/presentation/render/markdown/`
- **TOC generation**: Extract headings from parsed markdown AST
- **Frontmatter parsing**: the native `Bun.YAML.parse` API, fed by a `---`-delimiter splitter

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-002: Content Directory Collection

**As a** developer,
**I want to** point Sovrium at a directory of `.md` files and have it auto-generate routes,
**so that** I can manage a blog or documentation site by simply adding/removing markdown files — like Astro's content collections.

### Configuration

```yaml
pages:
  # Auto-generate routes from content directory
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    contentDir:
      directory: content/blog
      slugFrom: filename # URL slug derived from filename (default)
      filter:
        draft: false # Exclude files with frontmatter `draft: true`
      sort:
        field: publishedAt
        direction: desc
    markdown:
      layout: prose
      toc: true
    meta:
      title: '$frontmatter.title - My Blog'
      description: '$frontmatter.description'
      openGraph:
        title: '$frontmatter.title'
        image: '$frontmatter.coverImage'
        type: article

  # Documentation with nested directory structure
  - id: docs
    name: docs
    path: /docs/:path*
    contentDir:
      directory: content/docs
      slugFrom: filepath # Nested paths: content/docs/guides/setup.md → /docs/guides/setup
      sort:
        field: order
        direction: asc
    markdown:
      layout: docs
      toc:
        position: sidebar
```

#### Directory Structure Example

```
content/
├── blog/
│   ├── hello-world.md          → /blog/hello-world
│   ├── astro-comparison.md     → /blog/astro-comparison
│   └── sovrium-v1.md           → /blog/sovrium-v1
└── docs/
    ├── getting-started.md      → /docs/getting-started
    ├── guides/
    │   ├── setup.md            → /docs/guides/setup
    │   └── deployment.md       → /docs/guides/deployment
    └── api/
        ├── overview.md         → /docs/api/overview
        └── authentication.md   → /docs/api/authentication
```

#### Blog File Example (`content/blog/hello-world.md`)

```markdown
---
title: Hello World
description: Our first blog post
author: Alice Johnson
publishedAt: 2025-06-15
coverImage: /images/hello-world.jpg
tags: [announcement, getting-started]
draft: false
---

# Hello World

Welcome to our blog! This is our first post...
```

#### Index article (`contentDir.index`)

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: content/docs
      slugFrom: filename
      index: introduction # ← this article ALSO serves the collection base path /docs
      sort:
        field: order
        direction: asc
    markdown:
      layout: docs
```

When `index` names one of the collection's slugs, the page **also serves the collection
base path** (the page `path` minus its trailing dynamic segment — here `/docs`), rendering
that article with the full docs shell (sidebar, TOC, breadcrumb, prev/next, markdown
chrome) instead of the empty shell. Hitting `/docs` lands directly on the introduction —
the bun.com/docs model (VitePress `index.md`, Docusaurus `slug: /`, but explicit config,
no magic filename). Semantics:

- **Single canonical URL (server mode)**: the article's slugged URL (`/docs/introduction`)
  **301-redirects** to the base path, so old links keep working while search engines see
  one URL. Static builds (`sovrium build`) emit the index article's HTML at the base path
  and **omit** the slugged HTML entirely (a static host cannot emit a 301; the sitemap
  never lists the slugged URL either way).
- **Sidebar + prev/next**: the index article's sidebar entry links to the base path (and
  is active there); the article keeps its `contentDir.sort` position, so its prev/next
  neighbors link to/from the base-path href.
- **SEO surfaces**: the canonical link, sitemap `<loc>`, `/llms.txt` deep link, and search
  index all use the base path; hreflang alternates pair the per-locale base paths.
- **`.md` twins follow the canonical URL**: `<basePath>.md` (e.g. `/docs.md`) and
  `Accept: text/markdown` on the base path serve the raw index Markdown; the slugged
  `.md` twin (`/docs/introduction.md`) **keeps serving 200** for existing raw links.
- **Missing file**: an `index` slug matching no file behaves exactly like the slugged
  path (tri-state: filter active → 404; directory exists but file missing → 404;
  directory missing → graceful empty article).
- **Conflict validation**: config decode fails when ANOTHER page declares the exact base
  path — explicit conflict beats silent precedence (`PagesSchema` cross-page filter,
  error message names both pages).
- **No trailing dynamic segment**: `index` degenerates gracefully — the base path IS the
  page path, so the index article renders there instead of the empty shell.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-020                          | `contentDir.directory` scans a folder for `.md` files and generates one route per file                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-021                          | `slugFrom: 'filename'` uses the filename (without `.md`) as the URL slug                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-022                          | `slugFrom: 'filepath'` preserves nested directory structure in the URL path                                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-023                          | `contentDir.filter.draft: false` excludes files with `draft: true` in frontmatter                                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-024                          | `contentDir.sort` orders generated routes by a frontmatter field                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-025                          | `$frontmatter.*` variables from each file's frontmatter resolve in `meta` and components                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-026                          | `$contentDir.previous` and `$contentDir.next` provide prev/next navigation (like collection pages)                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-027                          | Adding a new `.md` file to the directory creates a new route (watch mode in development)                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-028                          | Static build (`sovrium build`) generates HTML for all content directory pages                                                                                                            | ✅     |
| APP-PAGES-MARKDOWN-029                          | Non-existent directory produces a clear error at startup                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-030                          | Empty directory produces zero routes (no error)                                                                                                                                          | ✅     |
| APP-PAGES-MARKDOWN-114                          | `contentDir.index` serves the named article at the collection base path with the full docs shell                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-115                          | The index article's slugged URL 301-redirects to the collection base path (server mode)                                                                                                  | ✅     |
| APP-PAGES-MARKDOWN-116                          | An `index` slug matching no file in an existing directory returns 404 at the base path                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-117                          | Config decode fails when another page declares the exact base path of an index-bearing collection                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-REGRESSION        | User can create routes from a content directory (regression)                                                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-161                          | An article whose frontmatter declares `access` is served, listed in the sidebar and linked by previous/next only to the roles it names; anyone else gets 404 and never sees it listed    | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-ACCESS-REGRESSION | A member reads the handbook without the managers' folder, an admin reads all of it (regression)                                                                                          | [ ]    |
| APP-PAGES-MARKDOWN-162                          | An article whose `access` the front matter cannot read (empty, `[]` or a YAML block list) is gated to an unrestricted admin, never published; an article naming no `access` stays public | ✅     |
| APP-PAGES-MARKDOWN-204                          | `$frontmatter.*` resolves, in the HTML the server sends, in a content-directory page's components and in the `vars` of a template it places, with or without `markdown.layout`           | ✅     |
| APP-PAGES-MARKDOWN-205                          | A `$frontmatter` key the article does not declare renders as nothing, never as the token                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-212                          | A `contentDir.directory` that is absolute or holds a `..` segment is refused when the config loads, naming the value and what to write; a leading `./` and a trailing `/` are accepted   | ✅     |

### `$frontmatter` in the page's components (`-204`, `-205`)

A content-directory page's components read the article's front matter as variables, the way `meta` does: a text node, the same node on a page without `markdown.layout`, and a template placed with `vars: { sheet: $frontmatter.title }`, whose `vars` resolve before the template is drawn (`-204`). A key the article does not declare resolves to nothing, so a reader never sees `$frontmatter.author` (`-205`). Pointers: `src/presentation/render/page/page-main.tsx` (the sections around the article), `src/presentation/render/markdown/markdown-page-meta.ts` (where `meta` reads the front matter).

### An article's own access fails closed (`-162`, `-163`)

An article whose front matter writes its `access` in a form the front-matter reader cannot read (an empty value, `[]`, or a YAML block list) is gated: only an unrestricted admin reads it (`-162`). The Markdown twin of an article gated by its front matter answers the readers its page admits, with a private cache policy, and `sovrium build` never writes it (`-163`).

### A folder for managers (`-161`)

One handbook can hold a managers' folder only managers read, without being split into two collections. An article may declare `access` in its frontmatter, with the page `access` grammar (`authenticated` or a list of roles); a folder is gated by gating its articles. A reader outside it gets the ordinary 404, and the article leaves their sidebar, their previous/next links, their session search and every public artefact — the static index, `llms.txt`, a markdown twin. The collection's own `access` still applies first (DEC-205). Pointers: `src/presentation/render/resolve/content-dir-lister.ts` (filter per reader), the collection route's access check, and `src/application/use-cases/search/page-search-corpus.ts`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` → `contentDir` property of `PageSchema`
- **File scanning**: Bun's `Glob` API for `.md` file discovery
- **Frontmatter**: the `Bun.YAML.parse`-backed frontmatter parser of US-PAGES-LAYOUT-MARKDOWN-PAGES-001
- **Watch mode**: Bun's file watcher in development

---

## Rich Markdown Rendering & Docs Chrome (shared context for US-003–US-007)

The five stories below (US-003 through US-007) turn the file-based authoring surface of US-001/US-002 into a docs and marketing rendering pipeline. Each capability has its own spec file.

**Shared user-need framing**

As a developer authoring a documentation or marketing site, I want to write GFM markdown with syntax-highlighted code, embedded Sovrium components, inline `$t:` translations, and an auto-generated docs sidebar, so that I can build a bilingual docs and marketing site entirely in `.md` files + the existing theming system, without hand-composing component trees.

### Overview

US-001 and US-002 cover file-based authoring (frontmatter, `markdown.file`/`content`, content directories). The stories below cover its **rendering**, a CommonMark + GFM engine (`markdown-it`), and the capabilities a docs and marketing site needs:

1. **GFM content** — tables, ordered/nested lists, blockquotes, fenced code, images, autolinks. Author raw HTML and HTML comments are dropped at parse (`markdown-it` runs with `html: true` plus a rule that removes every raw-HTML token, so nothing leaks as text); the link-scheme allowlist and HTML-escaping rules of US-001 apply.
2. **Code highlighting** — Shiki SSR highlighting driven by the language tag, in shadcn/ui's default code colours (`github-light` in the light scheme, `github-dark` in the dark one; `design.codeBlock` is deprecated and ignored). Shiki emits **class / CSS-variable** output (never inline `style`) so the highlighted HTML survives the canonical `sanitizeRichTextHTML` allowlist (which drops `style` but keeps `class` on `pre`/`code`/`span`). Unknown languages degrade gracefully to a plain `<pre><code>`.
3. **Component directives** — container-directive syntax (`::: callout … :::`) resolves to existing Sovrium components (`callout`→alert, `code-block`→code chrome, `cta`→button, `icon`→icon). Inner markdown is rendered and sanitized; components are themed by existing tokens; SSR-only (no islands).
4. **Inline i18n** — `$t:some.key` tokens in the markdown body resolve against `app.languages.translations` (reusing `resolveTranslation`), with fallback-language support, per the active request language.
5. **Collection navigation** — `contentDir.nav` builds a grouped docs sidebar; `$contentDir.previous` / `$contentDir.next` provide prev/next links; ordering follows `contentDir.sort`; drafts excluded from the nav; chrome styled by existing theme tokens. The `none` layout emits markdown HTML with no wrapper.

### Architecture Note

The domain renderer (`src/domain/kernel/markdown/markdown-renderer.ts`) stays **pure and synchronous** — it returns block HTML plus `codeBlocks[]` / `directives[]` placeholder metadata. All async/I-O work (Shiki highlighting, `$t:` interpolation, directive→component resolution, sanitization, content-dir scanning) lives in the presentation/infrastructure layer (`markdown-page-resolver.ts` + helpers), preserving the `eslint-plugin-boundaries` "domain is pure" invariant.

### Sanitization Boundary (critical)

Output passes through the **single** canonical `sanitizeRichTextHTML` (security rule S2 — never add a second sanitizer). Because the allowlist drops `style` but permits `class` on every tag, Shiki **must** emit class/CSS-variable-based markup; the actual colors are delivered by the code-block CSS generator (the default light/dark pair). The allowlist is never widened to admit `style`.

### Configuration

```yaml
design:
  # Code blocks follow the scheme: github-light in light, github-dark in dark
  colorScheme: system

languages:
  default: en
  fallback: en
  supported:
    - code: en
      locale: en-US
      label: English
      direction: ltr
    - code: fr
      locale: fr-FR
      label: Français
      direction: ltr
  translations:
    en:
      docs.cta: Get Started
      docs.note: Note
    fr:
      docs.cta: Commencer
      docs.note: Remarque

pages:
  # Bilingual documentation collection with a grouped sidebar + prev/next chrome
  - id: docs
    name: docs
    path: /docs/:path*
    contentDir:
      directory: content/docs
      slugFrom: filepath
      filter:
        draft: false
      sort:
        field: order
        direction: asc
      # Derive a grouped docs sidebar from the collection
      nav:
        enabled: true
        groupBy: category
        labelFrom: title
    markdown:
      layout: docs
      toc:
        position: sidebar
    meta:
      title: '$frontmatter.title - Docs'
      description: '$frontmatter.description'

  # Raw markdown HTML with no wrapper (embed in a custom shell)
  - id: embed
    name: embed
    path: /embed/changelog
    markdown:
      file: content/changelog.md
      layout: none
```

#### Rich Markdown Example (`content/docs/getting-started.md`)

```markdown
---
title: Getting Started
description: Install and run Sovrium
category: Introduction
order: 1
draft: false
---

# Getting Started

Sovrium supports the full **GFM** feature set.

| Feature | Supported |
| ------- | --------- |
| Tables  | Yes       |
| Code    | Yes       |

1. Install the binary
2. Author your `app.yaml`
   1. Add a `pages` entry
   2. Point it at a `.md` file
3. Run `sovrium start`

> $t:docs.note: code blocks are highlighted server-side.

\`\`\`typescript
export const greet = (name: string): string => `Hello, ${name}!`
\`\`\`

::: callout
This renders as a themed **alert** component.
:::

::: cta
$t:docs.cta
:::
```

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-003: Rich Markdown Rendering

**As a** developer authoring docs/marketing markdown,
**I want to** render the full GFM feature set (tables, ordered/nested lists, blockquotes, fenced code, images, autolinks) through a CommonMark+GFM engine with author HTML stripped,
**so that** my `.md` files render to semantic HTML without me composing component trees by hand.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                              | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-040                       | GFM table syntax (header row plus separator row, both using the `pipe` column delimiter) renders as semantic `<table>`/`<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>` markup | ✅     |
| APP-PAGES-MARKDOWN-041                       | Ordered lists (`1.`/`2.`) render as `<ol><li>` with correct item order                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-042                       | Nested lists (indented bullets/numbers) render with nested `<ul>`/`<ol>` structure                                                                                     | ✅     |
| APP-PAGES-MARKDOWN-043                       | Blockquotes (`>`-prefixed lines) render as `<blockquote>`                                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-044                       | Fenced code (` ``` `) renders as `<pre><code>` (plain, no highlight) preserving content verbatim                                                                       | ✅     |
| APP-PAGES-MARKDOWN-045                       | Image syntax (`![alt](src)`) renders an `<img>` with `alt` and a scheme-allowed `src`                                                                                  | ✅     |
| APP-PAGES-MARKDOWN-046                       | GFM autolinks (bare `https://…` URLs) render as clickable `<a>` with the matching `href`                                                                               | ✅     |
| APP-PAGES-MARKDOWN-047                       | Raw author HTML and comments are dropped at parse by the renderer's raw-HTML rule, leaving no text; the canonical sanitiser still runs; no live `<script>` survives    | ✅     |
| APP-PAGES-MARKDOWN-181                       | An HTML comment in a `markdown.file` page leaves no text in the rendered article, escaped or not                                                                       | ✅     |
| APP-PAGES-MARKDOWN-182                       | An HTML comment in a content-directory article is invisible in the article, its table of contents and the sidebar                                                      | ✅     |
| APP-PAGES-MARKDOWN-183                       | Raw HTML in a markdown page is dropped or sanitised: never printed as text with its angle brackets, never executable                                                   | ✅     |
| APP-PAGES-MARKDOWN-RICH-RENDERING-REGRESSION | User can author a GFM page with tables, lists, blockquotes, fenced code, images, and autolinks (regression)                                                            | ✅     |

### Implementation References

- **Domain renderer**: `src/domain/kernel/markdown/markdown-renderer.ts` → `markdown-it` (`html: true` + a raw-HTML-dropping core rule), with `codeBlocks[]` placeholder metadata beside `body`/`html`/`headings`/`frontmatter`
- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` → composes block HTML through the 5-stage pipeline
- **Sanitizer (reused, unchanged)**: `src/domain/kernel/sanitize/html-sanitization.ts` → `sanitizeRichTextHTML`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-004: Code Highlighting

**As a** developer authoring documentation with code samples,
**I want to** have fenced code blocks server-side syntax-highlighted by Shiki (in the default `github-light`/`github-dark` pair) with class/CSS-variable output (no inline `style`),
**so that** highlighted code renders correctly through the canonical HTML sanitizer and themes per app, including from the compiled binary.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                  | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-MARKDOWN-050                          | A fenced block with a known language (e.g. `typescript`) is syntax-highlighted server-side into tokenized `<span>` spans                   | ✅     |
| APP-PAGES-MARKDOWN-051                          | An unknown language tag degrades gracefully to a plain escaped `<pre><code>` (no 500)                                                      | ✅     |
| APP-PAGES-MARKDOWN-052                          | Shiki output survives `sanitizeRichTextHTML`: highlighted `<span class>` tokens are retained (class-based, no `style`)                     | ✅     |
| APP-PAGES-MARKDOWN-053                          | No inline `style` attribute appears on highlighted code (CSS-injection guard upheld; coloring is class/variable-based)                     | ✅     |
| APP-PAGES-MARKDOWN-054                          | A fence is highlighted with the default pair, `github-light` and `github-dark`                                                             | ✅     |
| APP-PAGES-MARKDOWN-055                          | Highlighted code renders correctly from a compiled binary (Shiki grammars/themes embed) in a clean temp dir                                | ✅     |
| APP-PAGES-MARKDOWN-CODE-HIGHLIGHTING-REGRESSION | Shiki highlighting, fallback, sanitizer survival, the default theme pair, and binary readiness end-to-end (regression)                     | ✅     |
| APP-PAGES-MARKDOWN-056                          | A docs fence is drawn on the same shadcn/ui Code Block anatomy as a `code` component, its tokens kept inside one line part per source line | ✅     |
| APP-PAGES-MARKDOWN-057                          | A `diff` fence draws its `+` lines as added and its `-` lines as removed, with the sign as a drawn marker rather than doubled text         | ✅     |

> **One anatomy for fences and components (-056, -057).** A fence is drawn by
> the same frame as a `type: code` component (US-PAGES-LAYOUT-CONTENT-BLOCKS-002,
> -060 … -067). The sanitizer strips every `data-*` attribute, so the line parts
> and their variants are added where the frame is spliced in, after the
> sanitizer, never by widening it.

### Implementation References

- **Shiki**: `src/infrastructure/markdown/shiki-highlighter.ts` → lazy, process-cached, class/CSS-variable output, `isCompiled`-aware grammar/theme embedding
- **Default pair**: `src/domain/models/app/design/code-block-service.ts` (no config key chooses it; `design.codeBlock` is refused from 0.41)
- **Sanitizer (reused, unchanged)**: `src/domain/kernel/sanitize/html-sanitization.ts` → `sanitizeRichTextHTML`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-005: Markdown Directives

**As a** developer authoring rich documentation pages,
**I want to** embed Sovrium components into markdown via container-directive syntax (`::: callout … :::`, `::: cta … :::`, `::: icon … :::`),
**so that** I can compose themed alerts, buttons, and icons inside `.md` files without leaving the authoring surface.

A callout takes an optional `type` attribute — `::: callout type="warning"` — naming its kind: `info` (the default), `note`, `tip`, `warning` or `danger`. An unknown type falls back to `info`.

A `:::details <summary>` block folds an edge case out of the reader's way: the page draws it closed, under a summary line that reads the rest of the opening line as plain text ("Details" when the line names none), and the reader opens it with a click or from the keyboard. Its body is ordinary markdown, rendered and sanitized like any directive body. The words stay in the source, so every reader of the raw markdown (`sovrium docs`, a page's markdown twin, an agent) still reads them; only a page that renders the markdown folds them.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-060                      | `::: callout … :::` resolves to a themed `alert` component rendered inside the article                                                                   | ✅     |
| APP-PAGES-MARKDOWN-061                      | `::: code-block … :::` resolves to a code-block chrome wrapper around the inner code                                                                     | ✅     |
| APP-PAGES-MARKDOWN-062                      | `::: cta … :::` resolves to a `button` component with the inner content as its label                                                                     | ✅     |
| APP-PAGES-MARKDOWN-063                      | `::: icon name="check" :::` resolves to an `icon` component                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-064                      | Inner markdown of a directive is rendered (emphasis/links) and sanitized before reaching the component                                                   | ✅     |
| APP-PAGES-MARKDOWN-065                      | Directive components adopt theme tokens (e.g. callout/alert uses `bg-info`/`text-info` family)                                                           | ✅     |
| APP-PAGES-MARKDOWN-066                      | Directives are SSR-only: no client island is mounted for a directive component                                                                           | ✅     |
| APP-PAGES-MARKDOWN-067                      | An unknown directive name degrades gracefully (rendered as its inner markdown, no 500)                                                                   | ✅     |
| APP-PAGES-MARKDOWN-151                      | A callout declaring `type="warning"` renders as a warning (`data-type="warning"`) and looks different from a plain callout                               | ✅     |
| APP-PAGES-MARKDOWN-152                      | Callouts declaring `type="note"`, `type="tip"` and `type="danger"` each carry their declared type, and a danger callout looks different from a plain one | ✅     |
| APP-PAGES-MARKDOWN-153                      | A callout that declares no type renders as the informational kind (`data-type="info"`)                                                                   | ✅     |
| APP-PAGES-MARKDOWN-154                      | A callout declaring a type the renderer does not know falls back to the informational kind without breaking the page                                     | ✅     |
| APP-PAGES-MARKDOWN-206                      | A `:::details` block renders closed under its summary, and opens onto its body rendered as markdown (emphasis, lists, fenced code, links)                | ✅     |
| APP-PAGES-MARKDOWN-207                      | A `:::details` block's summary is reached with Tab and opens and closes with Enter and Space                                                             | ✅     |
| APP-PAGES-MARKDOWN-208                      | A `:::details` block whose opening line names no summary is summarised as "Details"                                                                      | ✅     |
| APP-PAGES-MARKDOWN-209                      | A `:::details` block's summary is plain text and its body is sanitized: HTML written in either never runs                                                | ✅     |
| APP-PAGES-MARKDOWN-DIRECTIVES-REGRESSION    | callout/code-block/cta/icon directives render themed components SSR-only end-to-end (regression)                                                         | ✅     |
| APP-PAGES-MARKDOWN-CALLOUT-TYPES-REGRESSION | Callouts carry their declared type, default to info, and fall back on an unknown type end-to-end (regression)                                            | [ ]    |

### Implementation References

- **Directives**: `src/presentation/render/markdown/markdown-directives.ts` → `directiveToComponent` map (callout→alert, code-block, cta→button, icon)
- **Domain renderer**: `src/domain/kernel/markdown/markdown-renderer.ts` → `markdown-it-container`, with `directives[]` placeholder metadata
- **Component renderers (reused)**: `src/presentation/render/registry/interactive-components.ts` → `alert`/`button`/`icon`
- **Details block (`-206`..`-209`, DEC-1681)**: `markdown-directives.ts` resolves `details` to a native `<details><summary>` spliced after the sanitiser; the summary is the opening line's remainder taken verbatim (never parsed as `key="value"` attributes), HTML-escaped. The manual pipeline (`src/application/use-cases/admin/docs-markdown.ts`) keeps `:::details` lines verbatim in every output and still expands `sovrium:options` inside one; `renderManualArticle` (`docs-manual.ts`) refuses an unclosed or nested block through `docs-details-blocks.ts` with a typed `MalformedDocsDetailsError` naming the fragment (unit level: `docs-markdown.test.ts`, `src/docs/docs-structure.test.ts`)

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-006: Markdown I18n Body

**As a** developer authoring a bilingual docs/marketing site,
**I want to** embed `$t:` translation tokens directly in markdown body text and have them resolve against `app.languages.translations` for the active request language,
**so that** the same `.md` source renders the right language at `/en/...` and `/fr/...` without duplicating files.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                               | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-070                  | `$t:key` in the markdown body resolves against `languages.translations` for the active request language | ✅     |
| APP-PAGES-MARKDOWN-071                  | A `$t:key` missing in the active language falls back to the fallback/default language translation       | ✅     |
| APP-PAGES-MARKDOWN-072                  | The same source page renders the correct language at `/en/...` vs `/fr/...`                             | ✅     |
| APP-PAGES-MARKDOWN-073                  | `$t:key` inside emphasis/list items resolves (interpolation runs before block parsing)                  | ✅     |
| APP-PAGES-MARKDOWN-I18N-BODY-REGRESSION | `$t:` tokens resolve per active language with fallback inside arbitrary markdown structure (regression) | ✅     |

### Implementation References

- **i18n pre-pass**: `src/presentation/render/markdown/markdown-i18n.ts` → `$t:` regex pre-pass delegating to `resolveTranslation` (`src/domain/models/app/languages/translation-resolver.ts`)
- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` → invokes the i18n pre-pass before block parsing

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-007: Collection Nav

**As a** developer building a docs site from a content directory, **I want to** auto-generate a grouped sidebar (`contentDir.nav`), prev/next chrome (`$contentDir.previous`/`next`), and the `layout: none` raw-output mode, **so that** I get a complete docs navigation without hand-composing per-page link lists.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-080                         | `contentDir.nav.enabled` builds a sidebar of links to every (non-excluded) collection page                                                                                                                                               | ✅     |
| APP-PAGES-MARKDOWN-081                         | `contentDir.nav.groupBy` buckets sidebar entries by the named frontmatter field into sections                                                                                                                                            | ✅     |
| APP-PAGES-MARKDOWN-082                         | `contentDir.nav.labelFrom` uses the named frontmatter field as each sidebar link's label                                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-083                         | `$contentDir.previous` / `$contentDir.next` resolve to the adjacent pages in collection order                                                                                                                                            | ✅     |
| APP-PAGES-MARKDOWN-084                         | Sidebar / prev-next ordering follows `contentDir.sort`                                                                                                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-085                         | Draft files (excluded by `contentDir.filter`) do not appear in the sidebar nav                                                                                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-086                         | `markdown.layout: none` emits the markdown HTML with no article wrapper (raw output mode)                                                                                                                                                | ✅     |
| APP-PAGES-MARKDOWN-118                         | The index article's sidebar entry links to the collection base path and is `aria-current` there                                                                                                                                          | ✅     |
| APP-PAGES-MARKDOWN-119                         | Prev/next around the index article use the base-path href; the index keeps its `contentDir.sort` position                                                                                                                                | ✅     |
| APP-PAGES-MARKDOWN-129                         | On a zoned docs collection the docs-article breadcrumb root is the zone tab (label + first-entry href), not "Home"                                                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-130                         | The redundant middle section crumb collapses when the section label equals the zone tab (never "Tables / Tables / …")                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-131                         | A non-zoned collection falls back to the "Home" breadcrumb root (generic docs degrade gracefully)                                                                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-132                         | On the zone's first article the self-linking breadcrumb root collapses (no breadcrumb link back to the current page)                                                                                                                     | ✅     |
| APP-PAGES-MARKDOWN-155                         | On the last page of a sidebar group, Next leads to the first page of the next group as the sidebar lists it, not to the next file in `contentDir.sort` order                                                                             | ✅     |
| APP-PAGES-MARKDOWN-156                         | On the first page of a sidebar group, Previous leads to the last page of the group before it as the sidebar lists it                                                                                                                     | ✅     |
| APP-PAGES-MARKDOWN-157                         | Previous and next skip a page the sidebar excludes (a draft filtered out by `contentDir.filter`) and land on the neighbour the sidebar lists                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-158                         | The first page of the collection has no Previous link and the last page has no Next link                                                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-159                         | On a phone a docs page shows a menu button that opens the documentation navigation, with its groups, as a drawer                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-NAV-REGRESSION   | User can author a content-dir docs page with sidebar groups, prev/next, draft exclusion, and `layout: none` (regression)                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-ORDER-REGRESSION | Previous and next walk the sidebar order across groups end-to-end (regression)                                                                                                                                                           | [ ]    |
| APP-PAGES-MARKDOWN-DRAWER-REGRESSION           | A reader on a phone opens the docs navigation from its menu button (regression)                                                                                                                                                          | [ ]    |
| APP-PAGES-MARKDOWN-160                         | The docs layout stamps its sidebar, outline, breadcrumb and previous/next links with the component types `sidebar`, `toc`, `breadcrumb` and `pagination`                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION      | A structure report finds the four parts of a docs page by their types (regression)                                                                                                                                                       | [ ]    |
| APP-PAGES-MARKDOWN-164                         | On a phone, the panel the docs navigation folds into names its type `sheet` on the element that hosts it, and no other element on the page names a sheet                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION-2    | On a phone a structure report finds the docs navigation fold by its type (regression)                                                                                                                                                    | [ ]    |
| APP-PAGES-MARKDOWN-165                         | On a phone, the docs navigation fold draws a bar across the column holding the menu button; the bar is named `container`, the button `button`, and the fold keeps its `sheet` name, the same three names as a folded `sidebar` component | ✅     |
| APP-PAGES-MARKDOWN-DOCS-STAMPS-REGRESSION-3    | On a phone a structure report finds the docs fold bar by its type (regression)                                                                                                                                                           | [ ]    |
| APP-PAGES-MARKDOWN-170                         | The sidebar and previous/next of a `contentDir` with `include` list only the files `include` matches, while a `contentDir` with no `include` still lists every file recursively                                                          | ✅     |

### The docs layout names its parts (`-160`)

The docs layout stamps its sidebar, outline, breadcrumb and previous/next links with their catalogued types, in the surface vocabulary of the other stamps (DEC-205); the `data-component` hooks stay. Pointers: `src/presentation/render/markdown/docs-sidebar-nav.tsx`, `src/presentation/render/page/markdown-article.tsx` (outline, breadcrumb) and the previous/next chrome.

### The navigation fold names its type (`-164`)

The fold of `-159` is the same frame a `sidebar` component's `drawer` key draws, and it names `sheet` on its host exactly as that one does (`APP-DESIGN-SYSTEM-ISLAND-HOST-048`, DEC-211). It is named at every width, as a closed record drawer is: the fold exists whether or not the viewport lets it open. Pointer: `SidebarDrawerFrame` in `src/presentation/render/registry/sidebar-drawer.tsx`, which both callers share — the stamp is a literal there, since the frame receives no element props.

### The fold draws a bar, and names it (`-165`)

The docs fold gets the same bar and the same three names as a folded `sidebar` component (`APP-DESIGN-SYSTEM-ISLAND-HOST-065`): below `lg`, a `container` as wide as the column and one row tall holding the `button`, with the `sheet` name kept (DEC-211). At `lg` and above the navigation is the column. Pointer: `DocsSidebarNav` in `src/presentation/render/markdown/docs-sidebar-nav.tsx` and `SidebarDrawerFrame` in `src/presentation/render/registry/sidebar-drawer.tsx`.

### `include` scopes the sidebar (`-170`)

One file set, the files `contentDir.include` matches, decides the article route, the sidebar, the previous/next links and what `sovrium bundle` carries. With `include: '*.md'` a file under a sub-folder is neither listed nor linked, so the sidebar never points at an article the page does not serve, and a bundled app shows the sidebar its source shows (`CLI-BUNDLE-025`). With no `include`, the default still lists every `.md` file under the directory, sub-folders included.

### Implementation References

- **Content-dir lister**: `src/presentation/render/resolve/content-dir-lister.ts` → `Bun.Glob` scan + frontmatter parse + `include`/`filter`/`sort`; backs sidebar + prev/next
- **Chrome**: `src/presentation/render/markdown/docs-sidebar-nav.tsx`, `DocsPrevNext.tsx` → styled only by existing tokens
- **Phone drawer (`-159`)**: below `lg` the docs nav folds into the same drawer the `sidebar` component's `drawer` key draws (`US-PAGES-NAVIGATION-SIDEBAR-DRAWER`), unconditionally: there is no key to set. The button label belongs to the docs chrome label set (`docs-chrome-labels.ts`), "Menu" in English
- **Schema**: `src/domain/models/app/pages/content-dir.ts` (`ContentDir.nav`), `src/domain/models/app/pages/markdown.ts` (`layout: 'none'`)
- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` → attaches `previous`/`next`/`collectionNav`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-008: Collection Not Found

**As a** developer serving a content-directory docs site,
**I want to** have an unknown content-directory slug return a real HTTP 404 not-found page (carrying `noindex`),
**so that** mistyped or removed pages do not return a stale 200 article shell or get indexed by search engines.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                       | Status |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-087                             | An unknown content-directory slug returns HTTP 404 with a not-found page                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-MARKDOWN-088                             | The content-directory 404 response carries a `noindex` robots directive                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-178                             | Every slug under a `contentDir` page whose directory does not exist answers the not-found page with HTTP 404, as it does once the directory exists                                                                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-179                             | The index address of a `contentDir` page whose directory does not exist answers the not-found page with HTTP 404                                                                                                                                                                                | ✅     |
| APP-PAGES-MARKDOWN-180                             | A content directory created while `sovrium start --watch` runs is served without a restart                                                                                                                                                                                                      | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-NOT-FOUND-REGRESSION | User gets a real 404 + noindex for an unknown content-directory slug (regression)                                                                                                                                                                                                               | ✅     |
| APP-PAGES-MARKDOWN-213                             | An article, or a whole content directory, whose real location is outside the project folder answers 404 as a page, as `.md` and as negotiated Markdown, and is not in the sitemap; an article linked to a file of the project is served                                                         | ✅     |
| APP-PAGES-MARKDOWN-214                             | An address whose slug, once decoded, holds a `.` or `..` segment, an empty segment or a backslash, or a `/` with `slugFrom: filename`, names no article and answers 404 as a page, as `.md` and as negotiated Markdown, even when the path would come back to an article                        | ✅     |
| APP-PAGES-MARKDOWN-216                             | An article, or a whole content directory, below a name starting with a dot or in the data directory, links followed, answers 404 as a page, as `.md` and as negotiated Markdown, and is in neither the sidebar nor the sitemap; the ordinary articles of the same folder stay served and listed | ✅     |

### An article has one address (`-213`, `-214`)

A content directory publishes the files below it, each at the one address its slug gives. An address that names an article any other way names none: the rule is on the slug as written, not only on where the path ends, so no article has a second address. With `slugFrom: filename` the slug is a file name, so one holding a `/` names none; with `slugFrom: filepath` the `/` is part of the path ([DEC-2005](../../../decisions.md)).

### A hidden file is no article (`-216`)

A file or a folder whose name starts with a dot is a draft or a setting, and the data directory holds the app's own data: none of it is an article, wherever it sits below the content directory. The rest of the folder is served.

### Implementation References

- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` (an unknown slug takes the 404 path when it is not in the collection)
- **Meta**: the 404 response sets `meta.robots: noindex`
- **Missing directory** (APP-PAGES-MARKDOWN-178 … -180): `loadContentDirSource` in `src/presentation/render/markdown/markdown-page-source.ts` answers a directory that does not exist exactly as an existing one with no such file (not-found); `sovrium validate` and `sovrium bundle` warn about it beside the missing-`markdown.file` warning (CLI-COMMANDS-VALIDATE-019, CLI-BUNDLE-029)

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-009: Collection Nav Group Labels

**As a** developer building a grouped docs sidebar,
**I want to** render group labels as non-heading elements, map raw `groupBy` keys to display labels via `nav.groupLabels`, and humanize unmapped kebab-case keys to Title Case,
**so that** the sidebar groups read cleanly without competing with the article's own `<h1>` for document outline or accessibility.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
      nav:
        enabled: true
        groupBy: category
        groupLabels:
          getting-started: Getting Started
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                 | Status |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-089                                    | Sidebar group labels render as non-heading elements (no `<h3>` before the article `<h1>`) | ✅     |
| APP-PAGES-MARKDOWN-090                                    | `nav.groupLabels` maps a raw `groupBy` key to its display label                           | ✅     |
| APP-PAGES-MARKDOWN-091                                    | An unmapped kebab-case group key is humanized to Title Case                               | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-NAV-GROUP-LABELS-REGRESSION | User gets clean, labeled, non-heading sidebar groups (regression)                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/content-dir.ts` (`ContentDirNav.groupLabels`, a map of `groupBy` key → display label)
- **Chrome**: `src/presentation/render/markdown/docs-sidebar-nav.tsx` (group labels are non-heading elements; `groupLabels` first, then the kebab→Title Case humanize fallback)

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-010: Collection SEO Meta

**As a** developer running a content-directory docs site,
**I want to** have each generated markdown page emit a canonical link, per-locale hreflang alternates, and Open Graph tags derived from its frontmatter,
**so that** every article is correctly canonicalized, language-targeted, and rich when shared.

### Configuration

```yaml
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
    - code: fr
      locale: fr-FR
      label: Français
pages:
  - id: docs
    name: docs
    path: /:lang/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                     | Status |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-092                            | A content-directory page emits a `<link rel="canonical">` to its own resolved URL             | ✅     |
| APP-PAGES-MARKDOWN-093                            | A content-directory page emits `<link rel="alternate" hreflang>` per configured locale        | ✅     |
| APP-PAGES-MARKDOWN-094                            | OG title/description/image are derived from the markdown frontmatter                          | ✅     |
| APP-PAGES-MARKDOWN-123                            | A base-path render emits a canonical link pointing at the base path itself                    | ✅     |
| APP-PAGES-MARKDOWN-124                            | Hreflang alternates at the base path pair the per-locale base paths; frontmatter OG applies   | ✅     |
| APP-PAGES-MARKDOWN-171                            | A declared Open Graph title and description resolve `$frontmatter` references                 | ✅     |
| APP-PAGES-MARKDOWN-172                            | A declared Twitter title and description resolve `$frontmatter` references                    | ✅     |
| APP-PAGES-MARKDOWN-173                            | A frontmatter key the article lacks leaves its sharing tag out, never the literal token       | ✅     |
| APP-PAGES-MARKDOWN-174                            | A declared page without frontmatter renders its sharing cards as written                      | ✅     |
| APP-PAGES-MARKDOWN-175                            | A content-directory page carries an `og:url` equal to its canonical address                   | ✅     |
| APP-PAGES-MARKDOWN-176                            | A per-language content-directory page names its served `og:locale` and its canonical `og:url` | ✅     |
| APP-PAGES-MARKDOWN-177                            | A declared `openGraph.url` and `openGraph.locale` win over the synthesised ones               | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-SEO-META-REGRESSION | User gets canonical, hreflang, and OG tags on content-directory pages (regression)            | ✅     |

### Implementation References

- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` (derive canonical/hreflang/OG from the resolved route + frontmatter)
- **Meta**: `src/domain/models/app/pages/meta/index.ts` (canonical + hreflang + Open Graph emission for content-directory routes)

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-011: Code Copy

**As a** developer publishing code-heavy docs,
**I want to** have every code fence render in a headed frame whose header holds a copy button,
**so that** readers can see which file a snippet belongs in and grab it without manual text selection.

### Configuration

````markdown
```yaml
name: hello-world
```

```yaml title=partial.yaml
pages:
  - path: /
```
````

A fence with no `title=` gets its header filename **derived from the fence
language** — `yaml` → `app.yaml`, `ts`/`typescript` → `app.ts`, `bash`/`sh` → a
terminal marker rather than a filename (a shell command is something to run, not
a file to save). `title=` overrides the derived default, which is how an author
says a fence is a YAML _fragment_ the reader should merge rather than a whole
`app.yaml` they should replace.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                  | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-095                  | A docs fence renders inside a code frame whose header holds the copy button                                                                                                | ✅     |
| APP-PAGES-MARKDOWN-096                  | Clicking the header copy button copies the fence source to the clipboard                                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-141                  | A fence header names the file from the fence language, and `title=` overrides it                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-142                  | The docs fence frame is server-rendered, and hydration leaves exactly one copy button                                                                                      | ✅     |
| APP-PAGES-MARKDOWN-CODE-COPY-REGRESSION | User can copy a highlighted code block via its copy button (regression)                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-058                  | A fence's copy button is the Code Block copy button: it carries `data-copied` while confirming, and the copied text is the fence source with no title and no drawn markers | ✅     |

> **Same chrome as a config `code` component.** A docs fence and a `type: code` component are the same
> artifact to a reader, so they render the same `<figure data-code-frame>` with the same header and the
> same icon-only copy button (US-PAGES-LAYOUT-CONTENT-BLOCKS-002, -044 … -047). Both surfaces resolve
> their default header through **one** shared pure helper.
>
> **The frame is spliced in after the sanitiser.** The canonical `sanitizeRichTextHTML` allowlist strips
> `<button>` and every `data-*` attribute (one sanitiser, no widening), so the frame is added by the same
> seam as `spliceMarkdownDirectives`, on the server. No client script appends a second control
> (APP-PAGES-MARKDOWN-142, APP-PAGES-CONTENT-043).

### Implementation References

- **Fence meta**: `src/infrastructure/markdown/markdown-it-renderer.ts` → the `fence` rule carries the `title=` attribute of the info string (`ts {1,5-7} title=foo.ts`) onto the `MarkdownCodeBlock`
- **Shared default**: `src/domain/models/app/pages/code-frame-defaults.ts` → `resolveDefaultCodeFrame(language)` + `parseFenceInfo(info)` (pure, unit-tested; consumed by BOTH the docs splice and the config `code` renderer)
- **Splice seam**: `src/presentation/render/markdown/markdown-page-resolver.ts` → `composeMarkdownHtml` (splices the frame AFTER `sanitizeRichTextHTML`, as `spliceMarkdownDirectives` does; the fence index crosses the sanitiser as a `class`, never a `data-*` — the allowlist keeps `class` and drops `data-*`)
- **Copy handler**: `src/presentation/render/page/page-body-scripts.tsx` → the delegated `copyCodeScript` (keyed on `[data-copy-code]` / `[data-code-copy-scope]`), shared by the docs frame

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-012: Collection Nav Section Icons

**As a** developer building a grouped docs sidebar, **I want to** set a decorative leading icon per
nav section through config (a `nav.groupIcons` map of `groupBy` key → Lucide icon name), **so that**
any docs-layout app can give its sidebar sections (and the zone-tab groups) leading icons of its
own.

### Behavior

- `nav.groupIcons` maps a raw `groupBy` value (the section slug) to a Lucide icon name
  (kebab-case, e.g. `compass`, `table-2`, `shield-check`).
- The lister surfaces the resolved icon name on each `CollectionNavEntry` (`groupIcon`, alongside
  `groupLabel`), so `CollectionNavData` carries it to the SSR sidebar.
- `DocsSidebarNav` renders the configured icon as a decorative, `aria-hidden` leading glyph on
  the group label (flat/expanded mode) and within each zone tab's group sections (tabbed mode).
  The label always carries the accessible meaning — the icon is never the sole label.
- An unmapped section (no `groupIcons` entry) or an icon name that does not resolve to a real Lucide
  component renders **label-only** (graceful fallback).
- The platform ships no section→icon table of its own.
- Setting the icon does not change the document outline — the icon is decorative SVG, not a
  heading — so the single-`<h1>` invariant (APP-PAGES-MARKDOWN-089) still holds.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: specs/fixtures/content/docs
      slugFrom: filename
      nav:
        enabled: true
        groupBy: section
        groupIcons:
          tables: compass # Lucide icon name (kebab-case)
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                                        | Status |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-097                                     | A `nav.groupIcons` entry renders the configured Lucide icon (`svg.lucide-<name>`) as the section's leading glyph | ✅     |
| APP-PAGES-MARKDOWN-098                                     | A section with no `groupIcons` entry renders label-only (no leading section icon), preserving the single `<h1>`  | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-NAV-SECTION-ICONS-REGRESSION | A configured section icon renders while an unmapped section falls back to label-only (regression)                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/content-dir.ts` (`ContentDirNav.groupIcons`)
- **Lister**: `src/presentation/render/resolve/content-dir-lister.ts` (`CollectionNavEntry.groupIcon`, `resolveGroupIcon`)
- **Chrome**: `src/presentation/render/markdown/docs-sidebar-nav.tsx` (draws the configured icon)
- **Icon resolver**: `src/presentation/render/elements/icon-renderer.tsx` (kebab→PascalCase Lucide lookup)
- **E2E Spec**: `specs/pages/layout/markdown-pages/collection-nav-section-icons.spec.ts`

---

## AI-Era Docs Chrome (shared context for US-013–US-015)

The three stories below make each article's raw Markdown an addressable resource (for both humans
copying content and agents fetching it), and stamp each article with its freshness — all as
**automatic behavior of the `docs` layout and `contentDir` collections**, with no key to set. They
are the per-page twin of the default-on whole-site `/llms-full.txt` surface.

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-013: Per-Page Markdown Export

**As a** developer publishing a docs site consumed by both humans and AI agents,
**I want to** have every content-directory article automatically served as raw
Markdown at its own `.md` URL (with an optional `Accept: text/markdown` form),
**so that** an agent (or a reader) can fetch the exact source of a single page
without scraping HTML or downloading the whole-site `/llms-full.txt` bundle.

### Behavior

- **Primary — `.md` URL suffix**: `GET <article-url>.md` (e.g. `/docs/getting-started.md`,
  or `/{lang}/docs/:slug.md` under a language prefix) returns the article's raw
  Markdown body with `Content-Type: text/markdown`. The interceptor strips the
  `.md` suffix, resolves the matching `contentDir` page + slug, and serves the body
  via the existing `readMarkdownFile` / `loadContentDirSource` machinery.
- **Automatic + default-on**: applies to every `contentDir`/`docs` article with no
  opt-in property — the per-page twin of the whole-site `/llms-full.txt` exposure.
- **Honest default — frontmatter stripped**: the served body is the Markdown with
  its YAML frontmatter block removed (starts at the article's `# H1`), consistent
  with how `/llms-full.txt` concatenates frontmatter-stripped bodies. Humans copying
  the page and agents ingesting it both get clean content, not YAML metadata.
- **Unknown slug → 404**: `GET /docs/<unknown>.md` returns a genuine HTTP 404
  (anti-enumeration), consistent with the article path's collection-not-found contract.
- **`Accept: text/markdown`**: a request to the canonical article URL carrying `Accept:
text/markdown` serves the same raw body instead of the HTML shell (content negotiation).
- **Access**: the `.md` surface exposes exactly the content the article URL exposes and inherits the
  article's access — a page-access-restricted article's `.md` returns **404** for an unauthorized
  request (never 403), the same gate the article itself applies.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                       | Status |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-099                            | `GET /docs/:slug.md` serves the article's frontmatter-stripped Markdown body with `Content-Type: text/markdown`                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-100                            | `GET /docs/:slug.md` for an unknown slug returns HTTP 404 (anti-enumeration)                                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-101                            | `Accept: text/markdown` on the canonical article path serves the raw Markdown (optional secondary form)                                                                                                         | ✅     |
| APP-PAGES-MARKDOWN-120                            | `GET <basePath>.md` serves the index article's frontmatter-stripped Markdown as `text/markdown`                                                                                                                 | ✅     |
| APP-PAGES-MARKDOWN-121                            | `Accept: text/markdown` on the base path serves the raw index Markdown                                                                                                                                          | ✅     |
| APP-PAGES-MARKDOWN-122                            | The slugged `.md` twin of the index article keeps serving 200 (compat with existing raw links)                                                                                                                  | ✅     |
| APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION   | The per-page `.md` surface serves raw Markdown, 404s unknown slugs, and honors `Accept` negotiation (regression)                                                                                                | ✅     |
| APP-PAGES-MARKDOWN-143                            | A content-directory article's HTML head carries `<link rel="alternate" type="text/markdown">` whose `href` is that article's own `.md` address                                                                  | ✅     |
| APP-PAGES-MARKDOWN-144                            | `sovrium build` writes each content-directory article's Markdown twin at the same address the server answers, so `docs/getting-started.md` sits beside the article's HTML with the frontmatter-stripped body    | ✅     |
| APP-PAGES-MARKDOWN-145                            | The `.md` twin of an article on a `noindex` page answers with `X-Robots-Tag: noindex`                                                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-146                            | An `Accept: text/markdown` response for an article on a `noindex` page answers with `X-Robots-Tag: noindex`                                                                                                     | ✅     |
| APP-PAGES-MARKDOWN-147                            | Both representations of a negotiable article URL (the HTML and the `Accept: text/markdown` response) carry `Vary: Accept`                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-148                            | The Markdown twin and the negotiated Markdown response of a page restricted by `access` carry the same `private, no-cache` policy as its HTML, never a shared-cache one                                         | ✅     |
| APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION-2 | The Markdown twin is announced, built, kept out of the index when its page is, and cached per representation (regression)                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-163                            | The Markdown twin of an article gated by its own front matter answers the readers its page admits, with `Cache-Control: private, no-cache`, answers 404 to anyone else, and is never written by `sovrium build` | ✅     |
| APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION-3 | A restricted page or article Markdown never reaches a shared cache (regression)                                                                                                                                 | ✅     |

### Implementation References

- **Route**: `src/presentation/api/pages/markdown-export-routes.ts` (with the index twins in
  `src/presentation/api/pages/content-dir-index-redirect-routes.ts`) — a `.md`-suffix route
  registered BEFORE the language routes and the dynamic-page catch-all so it wins the match; strips
  `.md`, matches the `contentDir` page, derives the slug, serves the raw body.
- **Resolver reuse**: `src/presentation/render/markdown/markdown-page-resolver.ts`
  (`readMarkdownFile` / `loadContentDirSource`) — strips frontmatter via `splitFrontmatter`,
  consistent with `readContentDirBodies` / `/llms-full.txt`.
- **E2E Spec**: `specs/pages/layout/markdown-pages/per-page-markdown-export.spec.ts`
- **143, discovery**: the article's head carries `<link rel="alternate" type="text/markdown">` pointing at its own twin, derived from the article's canonical URL (`HeadAlternateLinks` in `src/presentation/render/page/page-head-seo.tsx`). The link follows the convention llmstxt.org describes. It is a convenience for agents, not a search signal.
- **144, static parity**: `generateSupportingFiles` in `src/application/use-cases/server/generate-static.ts` calls `generateMarkdownTwinFiles` (`generate-markdown-twins.ts`), which writes each public article's frontmatter-stripped body at `<article-url>.md`, so a statically hosted docs site answers the `.md` addresses the live server serves. A `:lang`-templated collection has no single address per file and is skipped.
- **145..146, indexing**: a `noindex` meta tag lives in HTML, so a Markdown response says it in a header. `markdown-export-routes.ts` adds `X-Robots-Tag: noindex` to both the `.md` twin and the `Accept: text/markdown` response when `isNoindexPage` (`sitemap-builder.ts`) holds for the article's page — the HTTP form search engines read for non-HTML resources.
- **147, caching**: the canonical article URL answers two different bodies depending on `Accept`, so `markdown-export-routes.ts` marks both the negotiated Markdown and the HTML answer of a negotiable article URL `Vary: Accept`; the `.md` address has one representation and carries none.
- **148, private Markdown**: both Markdown forms of a page that is not public answer with the HTML path's `PRIVATE_CACHE_CONTROL` (`private, no-cache`, from `page-cache-decision.ts`). `markdownResponseHeaders` in `markdown-export-routes.ts` sets it.

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-014: Copy / View as Markdown

**As a** reader of a documentation article (human or an agent operator),
**I want to** copy the page's Markdown to my clipboard with one click, and open the
page's raw `.md`,
**so that** I can paste the exact source into a chat/editor or link an agent straight
at the raw content — the human-facing twin of the per-page `.md` route.

### Behavior

- The docs-article header holds a compact pair:
  1. a **"Copy as Markdown"** button — client-side, copies the page's raw Markdown to
     the clipboard; the label flips to a copied-confirmation, then reverts.

2. a **"View as Markdown"** link to THIS article's per-page `.md` (US-013).

- Both reuse the same per-page raw-Markdown source.
- **Accessible + graceful degradation**: the copy button carries an accessible name
  (distinct from the per-code-block "Copy" button so they never collide); without JS,
  the "View as Markdown" link still works (the copy button is the enhancement).
- The affordance adds no heading — the single-`<h1>` document-outline invariant
  (APP-PAGES-MARKDOWN-089) is preserved.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                      | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-MARKDOWN-102                         | The docs header "View as Markdown" link points at the article's per-page `.md` (not `/llms-full.txt`); single `<h1>` preserved | ✅     |
| APP-PAGES-MARKDOWN-103                         | The "Copy as Markdown" button copies the page's raw Markdown to the clipboard                                                  | ✅     |
| APP-PAGES-MARKDOWN-COPY-AS-MARKDOWN-REGRESSION | The header repoints View-as-Markdown to the per-page `.md` and copies raw Markdown to the clipboard (regression)               | ✅     |

### Implementation References

- **Renderer**: `src/presentation/render/page/markdown-article.tsx` (`renderDocsArticleHeader`) —
  the "View as Markdown" `<a>` and the "Copy as Markdown" `<button>`, with a tiny inline clipboard
  script (no island). The button reads the per-page raw Markdown and writes it to the clipboard; the
  label flips to a copied-confirmation.
- **Accessibility**: accessible name distinct from the code-block copy button; the
  no-JS fallback is the "View as Markdown" link.
- **E2E Spec**: `specs/pages/layout/markdown-pages/copy-view-as-markdown.spec.ts`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-015: Last Updated

**As a** reader of a documentation article,
**I want to** see when the page was last updated,
**so that** I can gauge how current the content is without digging into Git history.

### Behavior

- A muted **"Last updated &lt;human date&gt;"** stamp renders at the docs article
  **FOOT** (near/above the prev/next chrome — the top header band stays uncrowded).
- **Source precedence (no-maintenance, honest)**: an explicit `updated` (or `date`)
  frontmatter field WINS; otherwise the stamp falls back to the content file's
  modification time (mtime) read at serve time.
- **Automatic** on the `docs` layout for every `contentDir` article.
- The display format is an absolute human date (e.g. "March 14, 2025"), not a relative "N days ago".
- The stamp is decorative body text, not a heading — the single-`<h1>` invariant holds.

### Configuration

```yaml
# No config needed — automatic on the docs layout. Optionally set the source
# explicitly per file via frontmatter:
# ---
# title: Release Notes
# updated: 2025-03-14   # (or `date:`) — wins over the file mtime
# ---
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                           | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-104                     | A docs article renders a "Last updated" stamp with a date; with no frontmatter date it falls back to the file mtime | ✅     |
| APP-PAGES-MARKDOWN-105                     | An explicit `updated` (or `date`) frontmatter date wins over the file mtime                                         | ✅     |
| APP-PAGES-MARKDOWN-LAST-UPDATED-REGRESSION | The docs article foot stamps a last-updated date, frontmatter winning over mtime (regression)                       | ✅     |

### Implementation References

- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` — the `lastUpdated`
  field on `ResolvedMarkdownPage`, resolved from the `updated` / `date` frontmatter first, else
  `stat(filePath).mtime`.
- **Renderer**: `src/presentation/render/page/markdown-article.tsx` — a
  `[data-component="docs-last-updated"]` element at the docs article foot (near/above
  `DocsPrevNext`) with muted styling and an absolute human date.
- **Frontmatter recognition**: `updated` (primary) / `date`, the key precedence `parseDatePublished`
  uses in `content-dir-structured-data.ts` (JSON-LD `datePublished`).
- **E2E Spec**: `specs/pages/layout/markdown-pages/last-updated.spec.ts`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-016: Edit This Page

**As a** developer publishing a documentation site backed by Git,
**I want to** configure an "Edit this page" link per content collection via a
`contentDir.editUrl` URL template,
**so that** readers can jump straight to the source file in my repository's web
editor — the standard docs affordance offered by Docusaurus, VitePress, and
Starlight.

### Behavior

- `contentDir.editUrl` is an **optional** URL template (opt-in per collection, default off — absent
  ⇒ no link). When set, each docs-layout article renders an "Edit this page" link.
- **Placeholders** interpolated into the template:
  - `{slug}` — the resolved article slug (e.g. `installation`, or `guides/setup`
    for `slugFrom: 'filepath'` collections).
  - `{path}` — the source file path relative to `directory` (i.e. `{slug}.md`).
  - `{lang}` — the active request language (`en` / `fr` / …); empty when the
    request carries no `/:lang/` prefix. The language comes from the resolver's
    `currentLang`, NOT from the nav `href` (which carries no `/:lang/` prefix).
- **Safe external link**: the link carries `rel="noopener noreferrer"`.
- The affordance is an `<a>`, not a heading — the single-`<h1>` document-outline
  invariant (APP-PAGES-MARKDOWN-089) is preserved.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:path*
    contentDir:
      directory: content/docs
      slugFrom: filepath
      nav:
        enabled: true
        labelFrom: title
      # "Edit this page" link template (opt-in; placeholders {slug}/{path}/{lang})
      editUrl: https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                            | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-106                       | `contentDir.editUrl` renders an "Edit this page" link with the interpolated `{slug}` and `rel="noopener noreferrer"` (single `<h1>` preserved)       | ✅     |
| APP-PAGES-MARKDOWN-107                       | With no `editUrl` on the contentDir, no "Edit this page" link renders (Copy/View affordances still render)                                           | ✅     |
| APP-PAGES-MARKDOWN-108                       | The `{lang}` placeholder interpolates per active locale (`/fr/…` → `/fr/`, `/en/…` → `/en/`)                                                         | ✅     |
| APP-PAGES-MARKDOWN-125                       | The docs contribution footer renders the edit link, the issue link (`contentDir.issueUrl`), and the `contributionNote` when all three are configured | ✅     |
| APP-PAGES-MARKDOWN-126                       | No contribution footer renders when none of `editUrl` / `issueUrl` / `contributionNote` is set (opt-in, default off)                                 | ✅     |
| APP-PAGES-MARKDOWN-127                       | `contentDir.issueUrl` interpolates the `{slug}` placeholder; a bare (no-placeholder) issue URL passes through verbatim                               | ✅     |
| APP-PAGES-MARKDOWN-128                       | The "Report an issue" label localizes per active locale ("Signaler un problème" on `/fr/…`)                                                          | ✅     |
| APP-PAGES-MARKDOWN-EDIT-THIS-PAGE-REGRESSION | `contentDir.editUrl` renders a per-locale "Edit this page" link, absent when unset (regression)                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/content-dir.ts` (`ContentDirSchema.editUrl` — optional URL template)
- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` — interpolates `editUrl` into a resolved `editUrl` on `ResolvedMarkdownPage` using the derived slug + `currentLang`; `{path}` = `{slug}.md`
- **Renderer**: `src/presentation/render/page/markdown-article.tsx` — renders the "Edit this page" `<a rel="noopener noreferrer">` only when the resolved `editUrl` is present
- **Comparable options**: Docusaurus `editUrl`, VitePress `editLink.pattern`, Starlight `editLink.baseUrl`
- **E2E Spec**: `specs/pages/layout/markdown-pages/edit-this-page.spec.ts`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-017: Docs Chrome I18n

**As a** reader of a bilingual documentation site,
**I want to** see the docs-article chrome (breadcrumb, table of contents,
prev/next, copy/view/edit affordances, last-updated stamp) in my active
language,
**so that** the whole page reads in one language rather than mixing localized
content with hardcoded English chrome.

### Behavior

- The docs-article chrome follows the active language: `currentLang` (from the `/:lang/` prefix) is
  carried on `ResolvedMarkdownPage`, and the chrome LABELS are localized through a per-locale label
  map.
- **Label set (EN → FR)**: "Home" → "Accueil"; "Previous" → "Précédent",
  "Next" → "Suivant" (the ←/→ arrows stay); "On this page" → "Sur cette page";
  "View as Markdown" → "Voir en Markdown", "Copy as Markdown" → "Copier en
  Markdown"; "Edit this page" → "Modifier cette page"; "Last updated" →
  "Dernière mise à jour".
- **Graceful fallback**: a locale with no map entry (or an absent lang prefix)
  falls back to the English labels (default English).
- **Labels and date value**: APP-PAGES-MARKDOWN-109..111 localize the chrome LABELS;
  APP-PAGES-MARKDOWN-112/113 localize the last-updated DATE VALUE ("July 11, 2026" → "11 juillet
  2026"). `formatHumanDate` takes the active `currentLang` (through `resolveLastUpdated`) and
  formats via `Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', day: 'numeric', timeZone:
'UTC' })`, defaulting to English when no locale is active.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                   | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-109                         | The French route localizes the full docs-article chrome (breadcrumb, TOC, prev/next, copy/view/edit, last-updated label)                                                                                                                    | ✅     |
| APP-PAGES-MARKDOWN-110                         | The English route keeps the English chrome labels                                                                                                                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-111                         | A supported locale with no label-map entry falls back to English labels                                                                                                                                                                     | ✅     |
| APP-PAGES-MARKDOWN-112                         | The French route localizes the last-updated DATE VALUE ("11 juillet 2026", not "July 11, 2026")                                                                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-113                         | The English route keeps the English last-updated DATE VALUE ("July 11, 2026")                                                                                                                                                               | ✅     |
| APP-PAGES-MARKDOWN-200                         | An app renames the docs sidebar search's placeholder and accessible name with `sovrium.docs.search`, in each language                                                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-201                         | On a French docs page the search field reads « Rechercher », and the outline, the breadcrumb and a fence's copy button are named in French (« Table des matières », « Fil d’Ariane », « Copier »); the English page keeps its English words | ✅     |
| APP-PAGES-MARKDOWN-202                         | An app renames the docs breadcrumb, the outline and a fence's copy button with `sovrium.breadcrumb.label`, `sovrium.docs.outline` and `sovrium.code.copy`                                                                                   | ✅     |
| APP-PAGES-MARKDOWN-203                         | An app renames the pager's two links with `sovrium.docs.pager.previous` and `sovrium.docs.pager.next`, so a newest-first collection can read « Newer » and « Older »                                                                        | ✅     |
| APP-PAGES-MARKDOWN-DOCS-CHROME-I18N-REGRESSION | The docs chrome localizes per active locale with an English fallback (regression)                                                                                                                                                           | ✅     |

### The docs chrome's words are engine strings (`-200`..`-203`)

The chrome follows the page language, and an app can rename its words: the sidebar search's placeholder, the pager's « Previous » and « Next » (which read the wrong way round on a newest-first changelog), the outline, the breadcrumb and a fence's copy button.

Each word comes from the engine's interface strings, which an app overrides per language under `languages.translations[<lang>]['sovrium.<key>']` like any other engine word:

| Key                           | English           | French             | Where                                                                   |
| ----------------------------- | ----------------- | ------------------ | ----------------------------------------------------------------------- |
| `docs.search`                 | Search the docs   | Rechercher         | the sidebar search's placeholder and accessible name                    |
| `docs.outline`                | Table of contents | Table des matières | the outline's `nav` name                                                |
| `docs.pager.previous`         | Previous          | Précédent          | the pager's link to the previous article                                |
| `docs.pager.next`             | Next              | Suivant            | the pager's link to the next article                                    |
| `breadcrumb.label`            | Breadcrumb        | Fil d’Ariane       | the docs breadcrumb's `nav` name, as for the `breadcrumb` component     |
| `code.copy` and `code.copied` | Copy, Copied      | Copier, Copié      | a fence's copy button and its confirmation, as for the `code` component |

The search field's key is `docs.search`, not the `search-input` component's `search.placeholder`, so renaming one leaves the other alone. The pager keeps its arrows around the word. There is no `contentDir.pager.labels` option per page: the keys cover the newest-first case per language.

### Implementation References

- **Resolver**: `src/presentation/render/markdown/markdown-page-resolver.ts` — the `lang` field on `ResolvedMarkdownPage`, set from `currentLang` (the `/:lang/` prefix)
- **Label map**: `src/presentation/render/markdown/docs-chrome-labels.ts`; default English for any locale without an entry
- **Chrome components**: `src/presentation/render/page/markdown-article.tsx` (`renderToc`, `renderDocsArticleHeader`, `renderDocsMarkdownAffordances`, the last-updated stamp) + `src/presentation/render/markdown/docs-prev-next.tsx`
- **Depends on**: US-PAGES-LAYOUT-MARKDOWN-PAGES-016 (the "Edit this page" → "Modifier cette page" label needs `contentDir.editUrl`)
- **Date VALUE localization (APP-PAGES-MARKDOWN-112/113)**: `resolveLastUpdated` → `formatHumanDate` (`src/presentation/render/markdown/markdown-page-resolver.ts`)
- **E2E Spec**: `specs/pages/layout/markdown-pages/docs-chrome-i18n.spec.ts`

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-018: Collection Nav Tabs

**As a** developer building a documentation site on the `docs` markdown layout, **I want to**
declare my own docs tabs (zones) — their ids, labels, landing links, and which sidebar sections each
owns — in `contentDir.nav.tabs`, **so that** my documentation has ITS OWN information architecture.

### Behavior

- `nav.tabs` is an ordered array of tab declarations. Each has a required `id` and non-empty
  `sections`, plus an optional `label` and `href`.
- **`id`** is surfaced verbatim as `data-docs-active-zone` on the docs sidebar wrapper. The app can
  own its own tab-strip markup and match on this value (via `[data-docs-zone-link]` +
  `docsSubnavScript`); that is the default.
- **`tabsPlacement`** (`header` | `sidebar`, default `header`) says where the zones are drawn. With
  `header` the engine draws no zone list and the app's own header carries the zone links. `sidebar`
  makes the engine draw the zone list at the top of the docs sidebar: every tab as a link to its
  landing (its `href`, else its first article), in declared order, the active zone's link marked
  `aria-current="true"` and `data-active`, and ONLY the active zone expanded with its groups
  (collapsed or not). `aria-current="true"` rather than `"page"`: the article being read already
  carries `"page"` in the same navigation. `tabsPlacement: sidebar` without `tabs` is refused at
  load (DEC-1150).
- **`search`** (`sidebar`, absent by default) draws the docs search field in the sidebar
  header, above the zones and groups. It is the existing page search (the `search-input`
  island), answering per request like `index: session`, so it reaches the collection's articles
  and honours their front-matter access; its placeholder is a docs chrome label in the request
  language. It needs no `tabs`.
- Both keys keep the docs sidebar in shadcn's sidebar anatomy (`sidebar-header`, `sidebar-menu`,
  `sidebar-menu-item`, `sidebar-menu-button`), and both fold into the phone drawer with the rest of
  the navigation. Previous and next walk the articles tab by tab whatever the placement.
- **`label`** is the tab's display name and doubles as the docs-article breadcrumb ROOT-crumb name.
  Supply an **already-localised string per locale** — the same convention `groupLabels` uses (a
  config may pass `navGroupLabels[lang]` from a page factory receiving `lang`). Absent ⇒ the `id`
  humanizes to Title Case, as the `groupLabels` fallback does.
- **`href`** is the tab's landing URL, used as the breadcrumb root href. Absent ⇒ the platform
  DERIVES it from the first sidebar entry (in sort order) belonging to the tab. Set it only when the
  landing page is not that first entry (e.g. a hand-authored page outside the collection).
- **`sections`** lists the `groupBy` slugs the tab owns, **in the order their sidebar groups render
  within the tab**. This is orthogonal to `contentDir.sort`, which orders the ENTRIES inside each
  group: `sections` orders the groups, `sort` orders the links.
- The **active tab** owns the current article's section. The sidebar renders only that tab's
  groups and announces the tab; the breadcrumb roots there instead of at the generic "Home".
- A section present in content but claimed by **no** tab falls back to the **first** declared tab
  (appended after that tab's declared sections) — never dropped, so an IA gap can never make an
  article unreachable through the sidebar.
- **Decode-time validation** (fail fast on an incoherent IA): tab `ids` must be unique, no section
  may be claimed by two tabs, `sections` must be non-empty, and `tabs` itself must be non-empty.
- `nav.tabs` is **optional**. Absent ⇒ the flat expanded stack of every group, no zone announcement,
  and the "Home" breadcrumb root.

### Configuration

```yaml
pages:
  - id: docs
    name: docs
    path: /docs/:slug
    contentDir:
      directory: content/docs
      slugFrom: filename
      sort: { field: order, direction: asc }
      nav:
        enabled: true
        groupBy: section
        tabs:
          - id: handbook
            label: Handbook
            sections: [basics, recipes]
          - id: reference
            label: Reference
            href: /reference # optional; absent = derived from the tab's first entry
            sections: [schemas, endpoints] # order drives sidebar group order
        tabsPlacement: sidebar # optional; default header (the app's header draws the tabs)
        search: sidebar # optional; the docs search field at the top of the sidebar
    markdown:
      layout: docs
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                 | Status |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MARKDOWN-133                            | `nav.tabs` filter the docs sidebar to the active tab's sections                                                                                           | ✅     |
| APP-PAGES-MARKDOWN-134                            | The active tab is announced as `data-docs-active-zone` for the app's tab strip                                                                            | ✅     |
| APP-PAGES-MARKDOWN-135                            | The declared `sections` order drives sidebar group order within a tab (orthogonal to `sort`)                                                              | ✅     |
| APP-PAGES-MARKDOWN-136                            | A section claimed by no tab falls back to the first tab instead of disappearing                                                                           | ✅     |
| APP-PAGES-MARKDOWN-137                            | The docs breadcrumb roots at the active tab's label and href                                                                                              | ✅     |
| APP-PAGES-MARKDOWN-138                            | Omitting `nav.tabs` draws the untabbed flat sidebar                                                                                                       | ✅     |
| APP-PAGES-MARKDOWN-139                            | Duplicate tab ids are rejected at decode time (startup fails)                                                                                             | ✅     |
| APP-PAGES-MARKDOWN-140                            | A section claimed by two tabs is rejected at decode time (startup fails)                                                                                  | ✅     |
| APP-PAGES-MARKDOWN-184                            | With `collapsed: true` the sidebar still lists only the active tab's sections, each one a disclosure                                                      | ✅     |
| APP-PAGES-MARKDOWN-185                            | With `collapsed: true` the previous and next links still walk the articles tab by tab                                                                     | ✅     |
| APP-PAGES-MARKDOWN-186                            | With `tabsPlacement: sidebar` the top of the sidebar lists every tab as a link to its landing, the active one marked current and expanded with its groups | ✅     |
| APP-PAGES-MARKDOWN-187                            | With `tabsPlacement: header`, or no `tabsPlacement`, the sidebar draws no tab list                                                                        | ✅     |
| APP-PAGES-MARKDOWN-188                            | With `search: sidebar` the docs search field heads the sidebar and finds the collection's articles                                                        | ✅     |
| APP-PAGES-MARKDOWN-189                            | On a phone the tab list and the search field are inside the navigation drawer                                                                             | ✅     |
| APP-PAGES-MARKDOWN-190                            | The tab links follow each language's tab labels and the search placeholder follows the request language                                                   | ✅     |
| APP-PAGES-MARKDOWN-191                            | Tabs in the sidebar compose with `collapsed: true`, and the previous and next links still walk tab by tab                                                 | ✅     |
| APP-PAGES-MARKDOWN-192                            | `tabsPlacement: sidebar` without `tabs` is refused at load, naming the missing `tabs`                                                                     | ✅     |
| APP-PAGES-MARKDOWN-193                            | The sidebar search builds its index of the collection's articles once, not again on every query                                                           | ✅     |
| APP-PAGES-MARKDOWN-194                            | While the reader types, the sidebar search keeps at most one query pending                                                                                | ✅     |
| APP-PAGES-MARKDOWN-195                            | A query that matches nothing opens the panel and says so, naming the query, in the page language                                                          | ✅     |
| APP-PAGES-MARKDOWN-196                            | While a query is pending the panel says it is searching and keeps the previous results until the answer arrives                                           | ✅     |
| APP-PAGES-MARKDOWN-197                            | The arrow keys move a highlighted result the field names with `aria-activedescendant`, Enter opens the highlighted result and Escape closes the panel     | ✅     |
| APP-PAGES-MARKDOWN-198                            | A polite status announces how many results the panel lists, in the page language                                                                          | ✅     |
| APP-PAGES-MARKDOWN-199                            | The sidebar search lists only its own collection's articles, never another collection's nor a plain page                                                  | ✅     |
| APP-PAGES-MARKDOWN-COLLECTION-NAV-TABS-REGRESSION | An app declares its own docs IA in config, end-to-end (regression)                                                                                        | ✅     |

### The sidebar search: fast, scoped to its collection, driven by the keyboard (`-193`..`-199`)

A query answers fast whatever the size of the collection, tells the reader what it is doing, can be driven from the keyboard, and stays inside its own collection.

- **One index, built once** (`-193`). The articles' searchable text is built once per collection and reused by every later query until the collection changes on disk; the build runs in a span named `pages.build-search-index`, which is how the spec counts it. Wall time is not asserted.
- **One query in flight** (`-194`). A keystroke that makes the pending query stale cancels it, or the field waits for it, so at most one is pending.
- **The panel's states** (`-195`, `-196`, `-198`). Nothing matched: the panel opens and says « No results for “{query}” ». Pending: it says « Searching… » and keeps the previous results. Results: a polite status says how many. The words are engine strings, overridable under `sovrium.<key>`:

| Key                     | English                  | French                          |
| ----------------------- | ------------------------ | ------------------------------- |
| `search.searching`      | Searching…               | Recherche en cours…             |
| `search.noResultsFor`   | No results for “{query}” | Aucun résultat pour « {query} » |
| `search.resultCount`    | {count} results          | {count} résultats               |
| `search.resultCountOne` | {count} result           | {count} résultat                |

- **Keyboard** (`-197`). The field keeps the focus; the down and up arrows move a highlighted option (`aria-selected="true"`, named by the field's `aria-activedescendant`), Enter opens the highlighted option, and Escape closes the panel. This is the WAI-ARIA combobox pattern with a listbox popup.
- **Scope** (`-199`). The sidebar's field searches its own collection only: the request names the page it was drawn on, and the endpoint answers that collection's articles, still filtered by each article's `access`. A `search-input` component with `index: session` on an ordinary page searches every page.

The same island draws the `search-input` component, so the panel's states and the keyboard reach it too; only the scope is the sidebar's own.

### Implementation References

- **Schema**: `src/domain/models/app/pages/content-dir.ts` (`ContentDirNav.tabs`, `tabsPlacement`, `search`)
- **Lister**: `src/presentation/render/resolve/content-dir-lister.ts` (`CollectionNavData.tabs`)
- **Tab resolution**: `src/presentation/render/markdown/docs-sidebar-tabs.ts`
- **Sidebar**: `src/presentation/render/markdown/docs-sidebar-nav.tsx`
- **Breadcrumb**: `src/presentation/render/markdown/docs-root-crumb.ts` + `buildDocsRootCrumb` in `src/presentation/render/markdown/markdown-page-resolver.ts`
- **Search field in the sidebar**: `src/presentation/render/elements/search-input-renderers.tsx`; placeholder `src/presentation/render/markdown/docs-chrome-labels.ts`
- **E2E Spec**: `specs/pages/layout/markdown-pages/collection-nav-tabs.spec.ts`
- **Fixtures**: `specs/fixtures/content/docs-tabs/` (sections `basics`/`recipes`/`endpoints`/`schemas`/`appendix`)

---

## Comparison: Table Collections vs Content Directory Collections

| Aspect             | Collection Pages (table-based)    | Content Directory (file-based)        |
| ------------------ | --------------------------------- | ------------------------------------- |
| Content source     | PostgreSQL table records          | `.md` files in filesystem             |
| Content authoring  | API, forms, admin panel           | Text editor, Git                      |
| Schema enforcement | Table field types + validation    | Frontmatter (untyped, flexible)       |
| Dynamic content    | Yes (API updates reflected live)  | File changes (watch mode in dev)      |
| Authentication     | RBAC on table permissions         | Page access control only              |
| Variable prefix    | `$record.*`                       | `$frontmatter.*`                      |
| Prev/next          | `$collection.previous/next`       | `$contentDir.previous/next`           |
| Best for           | CMS, user-generated content, apps | Developer docs, blogs, static content |
| Static build       | Queries DB at build time          | Reads files at build time             |

Both approaches can be used in the same Sovrium application — table collections for dynamic data, content directories for developer-authored content.

---

## Coverage Summary

| User Story                         | Title                        | Spec Count | Status |
| ---------------------------------- | ---------------------------- | ---------- | ------ |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-001 | Markdown Authoring           | 29         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-002 | Content Directory Collection | 20         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-003 | Rich Markdown Rendering      | 12         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-004 | Code Highlighting            | 8          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-005 | Markdown Directives          | 16         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-006 | Markdown I18n Body           | 5          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-007 | Collection Nav               | 22         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-008 | Collection Not Found         | 8          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-009 | Collection Nav Group Labels  | 4          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-010 | Collection SEO Meta          | 13         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-011 | Code Copy                    | 5          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-012 | Collection Nav Section Icons | 3          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-013 | Per-Page Markdown Export     | 13         | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-014 | Copy / View as Markdown      | 3          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-015 | Last Updated                 | 3          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-016 | Edit This Page               | 7          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-017 | Docs Chrome I18n             | 9          | ✅     |
| US-PAGES-LAYOUT-MARKDOWN-PAGES-018 | Collection Nav Tabs          | 24         | ✅     |
| **Total**                          |                              | **204**    |        |

---

## US-PAGES-LAYOUT-MARKDOWN-PAGES-019: Docs frame

**As a** developer,
**I want to** measure and restyle the frame a docs layout draws — its rails, its reading measure, its outline and its parts — from the page's own `markdown` key,
**so that** a documentation site is tuned in one place instead of by sibling selectors from its header.

### Overview

`markdown.frame` names the measurements of the docs frame (`sidebarWidth`, `tocWidth`, `contentMaxWidth`, `stickyOffset`), where the phone menu sits (`menuButton`) and whether the page actions show (`articleActions`); `toc.minDepth` sets the outline's first level; `markdown.classes` restyles the frame's and the prose's parts by name, with `states.current` for the current sidebar link. Docusaurus, Starlight and Mintlify all expose the same measurements as theme variables rather than selectors.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-MARKDOWN-DOCS-FRAME-001        | From `lg` up the sidebar and the outline take their declared widths and the article text keeps its reading measure                                                                                                                       | ✅     |
| APP-MARKDOWN-DOCS-FRAME-002        | The sidebar and the outline stick below a header of the declared height and fill the rest of the viewport                                                                                                                                | ✅     |
| APP-MARKDOWN-DOCS-FRAME-003        | `toc.minDepth: 2` starts the outline at the sections, leaving the page title out                                                                                                                                                         | ✅     |
| APP-MARKDOWN-DOCS-FRAME-004        | `menuButton: header` lifts the phone's Menu button into the page's first component, left of its content, and it still opens the sections                                                                                                 | ✅     |
| APP-MARKDOWN-DOCS-FRAME-005        | `articleActions: false` drops the copy and view actions beside the title and keeps the breadcrumb                                                                                                                                        | ✅     |
| APP-MARKDOWN-DOCS-FRAME-006        | `markdown.classes` restyles the sidebar's current link, the article's sections and a note callout by part                                                                                                                                | ✅     |
| APP-MARKDOWN-DOCS-FRAME-007        | `markdown.classes` reaches the frame's row (`frame`), the sidebar sections (`navGroup`) and the phone's `menuButton`                                                                                                                     | ✅     |
| APP-MARKDOWN-DOCS-FRAME-008        | The article's lists (`list`), tables (`table`) and last-updated line (`lastUpdated`) take their classes by part                                                                                                                          | ✅     |
| APP-MARKDOWN-DOCS-FRAME-009        | `contentMaxWidth` bounds the article's whole column: its header and its last-updated line as well as its text                                                                                                                            | ✅     |
| APP-MARKDOWN-DOCS-FRAME-010        | The `articleActions` and `articleLinks` parts hide the page actions per piece and per breakpoint                                                                                                                                         | ✅     |
| APP-MARKDOWN-DOCS-FRAME-011        | On a phone, a table wider than the column scrolls inside a focusable region named after its columns, and the page never scrolls sideways                                                                                                 | ✅     |
| APP-MARKDOWN-DOCS-FRAME-012        | The article's title, section headings and paragraphs take the size and leading of the app's `h1`, `h2` and `body` steps, a phone title is never larger than the desktop one, and an app with no `typeScale` keeps the layout's own sizes | ✅     |
| APP-MARKDOWN-DOCS-FRAME-013        | Below `xl`, the outline the side rail hides is reachable from a collapsed "On this page" control above the text, which lists every section as a link to its anchor; from `xl` up the rail carries it and the control is not drawn        | ✅     |
| APP-MARKDOWN-DOCS-FRAME-014        | The `tocLinkActive` part restyles the outline's link to the section being read, and wins over the layout's own active style                                                                                                              | ✅     |
| APP-MARKDOWN-DOCS-FRAME-015        | The phone's sections button and the drawer it opens are named by the `sovrium.docs.menu` interface string, so an app renames them per language                                                                                           | ✅     |
| APP-MARKDOWN-DOCS-FRAME-016        | The `drawer` part restyles the phone's navigation panel, replacing the layout's own shadow and border                                                                                                                                    | ✅     |
| APP-MARKDOWN-DOCS-FRAME-017        | The phone's sections button can be pressed before the page's scripts have run, and a press made then opens the drawer                                                                                                                    | ✅     |
| APP-MARKDOWN-DOCS-FRAME-018        | A collapsible sidebar group's disclosure chevron is an icon, pointing down when the group is open and right when it is closed                                                                                                            | ✅     |
| APP-MARKDOWN-DOCS-FRAME-019        | The `navGroupChevron` part restyles each collapsible group's chevron                                                                                                                                                                     | ✅     |
| APP-MARKDOWN-DOCS-FRAME-020        | The phone "On this page" control opens and closes from the keyboard, is named in the page's language (« Sur cette page » in French), exposes its state natively, and an article with no headings draws none                              | ✅     |
| APP-MARKDOWN-DOCS-FRAME-REGRESSION | A docs site measures its frame, sticks it under its header, carries its phone menu in the header and restyles its parts by name                                                                                                          | ✅     |

### Configuration

```yaml
pages:
  - name: docs
    path: /docs/:path*
    markdown:
      layout: docs
      toc: { position: sidebar, minDepth: 2, maxDepth: 3 }
      frame:
        sidebarWidth: 248px
        tocWidth: 220px
        contentMaxWidth: 653px
        stickyOffset: 3.5rem
        menuButton: header
        articleActions: false
      classes:
        parts: { heading2: text-2xl, calloutNote: bg-primary-subtle }
        states:
          current: { navLink: bg-primary-subtle text-primary-subtle-foreground }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/markdown.ts` (`MarkdownTocSchema.minDepth`, `MarkdownFrameSchema`, `classes`)
- **Renderer**: `src/presentation/render/page/markdown-article.tsx`, `src/presentation/render/markdown/docs-sidebar-nav.tsx`

### Wide tables, the type ladder and the phone outline (`-011` … `-013`, `-020`)

A docs article is read on a phone as often as on a desktop: a wide reference table never pushes the page sideways, the prose follows the app's type ladder, and every section stays reachable where the outline rail is hidden.

- **`-011`** wraps each markdown table in a scroll region: it scrolls sideways inside the column, and once it does it is a keyboard stop named after its columns and shows that it continues past its edge. A table that fits has no extra stop.
- **`-012`**: the title reads the `h1` step, a section heading the `h2` step and running text the `body` step, size and leading alike, at every width, so a phone title is never larger than the desktop one. An app with no `typeScale` keeps the layout's own sizes. The sidebar's link sizes are not part of this.
- **`-013`**, **`-020`**: below `xl`, a collapsed "On this page" control above the article text holds the outline the rail hides. It is a disclosure button named by the same words as the rail's title (« Sur cette page » in French), operable from the keyboard, and an article with no headings draws none.

### The phone drawer and the rail's chevron (`-015` … `-019`)

The phone's sections button and the drawer it opens can be renamed and restyled, and the button works as soon as it is drawn.

- **`-015`**: the button's text and the drawer's accessible name are the engine interface string `docs.menu` ("Menu", French « Menu »), so an app renames them per language under `languages.translations[<lang>]['sovrium.docs.menu']`. No `frame` option: the words of the engine's chrome are renamed the one way every other engine word is.
- **`-016`**: a `drawer` part names the panel, empty by default; its classes win over the layout's own panel look.
- **`-017`**: the button is drawn enabled, and a press made before the scripts have run opens the drawer once they have.
- **`-018`**, **`-019`**: the chevron is the lucide `chevron-down` icon, turned a quarter back for a closed group, and a `navGroupChevron` part restyles it.
- `menuButton: header` lifts the button into the page's first component.

### E2E spec ID → file mapping

| Spec ID range                              | Spec file                                              |
| ------------------------------------------ | ------------------------------------------------------ |
| APP-MARKDOWN-DOCS-FRAME-001 .. -REGRESSION | `specs/pages/layout/markdown-pages/docs-frame.spec.ts` |
