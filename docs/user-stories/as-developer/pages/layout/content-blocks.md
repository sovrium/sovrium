# Content Blocks

> **Feature Area**: Pages - Rich Content Display
> **Schema**: `src/domain/models/app/pages/components/index.ts` (ComponentTypeSchema)
> **E2E Specs**: `specs/pages/layout/content-blocks/`

---

## Overview

Sovrium pages support rich content blocks for building documentation sites, blogs, and knowledge bases. Content blocks go beyond basic text by providing markdown rendering, syntax-highlighted code, callouts, accordions, blockquotes, dividers, spacers, and auto-generated tables of contents. These components bring Sovrium to parity with Notion's content blocks and Webflow's rich text features, while remaining fully configuration-driven.

**Competitive Context**:

- **Notion**: Block-based editor with toggles, callouts, code, dividers, TOC — but requires their SaaS
- **Webflow**: Rich text CMS field with embedded components — but locked to their hosting
- **WordPress/Gutenberg**: Block editor with reusable patterns — but requires PHP runtime
- **Docusaurus/GitBook**: Markdown-first docs with admonitions, code tabs — but separate tooling

**Sovrium Approach**: All content blocks are declarative components in YAML/JSON/TypeScript config. They compose naturally with data binding (`$record.*`) for CMS use cases, and render server-side for SEO. No separate docs tooling needed — Sovrium is the docs tool.

---

## Comprehensive Content Component Reference

The following YAML demonstrates all content and inline component types available in Sovrium's page system, including headings, text elements, media, semantic blocks, and specialized content patterns:

```yaml
pages:
  - name: content-showcase
    path: /content-showcase
    components:
      - type: text
        element: h1
        content: Content Components Showcase

      - type: text
        element: h2
        content: Typography Section

      - type: text
        element: h3
        content: Heading Level 3

      - type: text
        element: h4
        content: Heading Level 4

      - type: text
        element: h5
        content: Heading Level 5

      - type: text
        element: h6
        content: Heading Level 6

      - type: text
        element: p
        content: A standard paragraph rendered with the p tag variant.

      - type: text
        content: This is the dedicated paragraph component type for body text.

      - type: text
        element: span
        props:
          className: text-sm text-muted-foreground
        content: An inline span element for styled text fragments.

      - type: text
        element: blockquote
        props:
          cite: https://example.com
        children:
          - type: text
            content: Configuration is the new coding.

      - type: text
        element: pre
        content: |
          $ sovrium start app.yaml
          Server running on http://localhost:3000

      - type: text
        element: code
        props:
          language: typescript
          lineNumbers: true
        content: |
          const app = { name: 'my-app' } satisfies AppConfig

      - type: text
        element: kbd
        content: Ctrl+K

      - type: text
        element: label
        props:
          htmlFor: email-input
        content: Email Address

      - type: text
        props:
          id: email-input
          placeholder: Enter your email

      - type: search-input
        publishes: { bindTo: global-search, param: q }
        props:
          id: global-search
          placeholder: Search documentation...
          className: w-full max-w-md

      - type: image
        props:
          src: /images/hero-banner.jpg
          alt: Sovrium platform hero banner
          className: w-full rounded-lg

      - type: image
        props:
          src: /images/logo.png
          alt: Sovrium logo
          className: h-12 w-auto

      - type: image
        props:
          src: /images/feature-preview.jpg
          alt: Feature preview
          className: w-full aspect-video object-cover rounded-xl

      - type: image
        props:
          src: /images/avatar-thumb.jpg
          alt: User thumbnail
          className: h-16 w-16 rounded

      - type: image
        props:
          src: /images/user-avatar.jpg
          alt: Alice Johnson
          className: h-10 w-10 rounded-full
          fallback: AJ

      - type: icon
        props:
          name: settings
          className: h-5 w-5 text-gray-500

      - type: video
        props:
          src: /media/demo.mp4
          poster: /images/video-poster.jpg
          controls: true
          className: w-full rounded-lg

      - type: audio
        props:
          src: /media/podcast-episode.mp3
          controls: true
          className: w-full

      - type: iframe
        props:
          src: https://www.youtube.com/embed/dQw4w9WgXcQ
          title: Product demo video
          className: w-full aspect-video rounded-lg
          allow: accelerometer; autoplay; encrypted-media

      - type: toc
        props:
          sticky: true
          className: w-64
```

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-001: Rich Text Display

**As a** developer,
**I want to** render markdown content as HTML in a page section,
**so that** I can display rich formatted text including headings, lists, links, and images.

### Configuration

```yaml
pages:
  - id: docs-page
    name: docs-page
    path: /docs/getting-started
    components:
      - type: text
        props:
          format: markdown
        content: |
          # Getting Started

          Welcome to **Sovrium**. This guide walks you through setting up
          your first application.

          ## Prerequisites

          - [Bun](https://bun.sh) runtime installed
          - PostgreSQL 15+ database
          - A terminal emulator

          ## Quick Start

          1. Create a new project directory
          2. Add your `app.yaml` configuration
          3. Run `sovrium start app.yaml`

          ![Architecture Diagram](/images/architecture.png)

          > Pro tip: Use `sovrium validate` to check your config before starting.
```

#### Data-Bound Markdown (CMS Pattern)

```yaml
pages:
  - id: blog-post
    name: blog-post
    path: /blog/:slug
    components:
      - type: container
        dataSource:
          table: posts
          mode: single
          param: slug
        children:
          - type: text
            props:
              format: markdown
            content: '$record.body'
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                | Status |
| --------------------- | ------------------------------------------------------------------------ | ------ |
| APP-PAGES-CONTENT-001 | `type: text` with `props.format: markdown` renders markdown as HTML      | ✅     |
| APP-PAGES-CONTENT-002 | Markdown headings (h1-h6), bold, italic, links, images render correctly  | ✅     |
| APP-PAGES-CONTENT-003 | Ordered and unordered lists render with correct nesting                  | ✅     |
| APP-PAGES-CONTENT-004 | HTML output is sanitized to prevent XSS (no script tags, event handlers) | ✅     |
| APP-PAGES-CONTENT-005 | Data binding `content: '$record.body'` renders field content as markdown | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (`text` type with markdown format)

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-002: Code Block

**As a** developer,
**I want to** display syntax-highlighted code blocks in page components,
**so that** I can show code examples in documentation and tutorials.

### Configuration

```yaml
components:
  - type: text
    element: code
    props:
      language: typescript
      lineNumbers: true
    content: |
      import { Schema } from 'effect'

      export const UserSchema = Schema.Struct({
        id: Schema.String,
        name: Schema.NonEmptyString,
        email: Schema.String.pipe(Schema.pattern(/^[^@]+@[^@]+$/)),
      })

      export type User = typeof UserSchema.Type
```

#### Multiple Code Blocks (Tutorial Pattern)

```yaml
components:
  - type: text
    element: h2
    content: Installation
  - type: text
    element: code
    props:
      language: bash
    content: 'curl -fsSL https://sovrium.com/install | sh'
  - type: text
    element: h2
    content: Configuration
  - type: text
    element: code
    props:
      language: yaml
    content: |
      name: my-app
      pages:
        - name: home
          path: /
          components:
            - type: container
              element: section
              children:
                - { type: text, element: h1, content: Welcome }
```

#### Syntax Highlighting (Shiki SSR)

A `code` component with `props.language` is highlighted **server-side by Shiki**,
the same engine the docs markdown pipeline uses for fenced code blocks
(US-PAGES-LAYOUT-MARKDOWN-PAGES-004). The rendered `<pre>` carries the `shiki`
class plus the active theme name, and the source is tokenised into
colour-class `<span class="tok-XXXXXX">` elements — **never inline `style`**, so
the composed HTML survives the canonical `sanitizeRichTextHTML` (security rule
S2: the allowlist keeps `class` on `pre`/`code`/`span` but drops `style`). The
colours are shadcn/ui's default pair, `github-light` in the light scheme and
`github-dark` in the dark one (`design.codeBlock` is deprecated and ignored); no
new AppSchema property is introduced (the language flows through the component's
`props` passthrough). Highlighting is on by default; an unknown or absent
language degrades gracefully to a plain escaped `<pre><code>` block.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                  | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-006               | `type: code` renders a code block with monospace font                                                                                                                                                      | ✅     |
| APP-PAGES-CONTENT-007               | `props.language` applies syntax highlighting for the given language                                                                                                                                        | ✅     |
| APP-PAGES-CONTENT-008               | `props.lineNumbers: true` displays line numbers alongside code                                                                                                                                             | ✅     |
| APP-PAGES-CONTENT-009               | Code block includes a copy-to-clipboard button                                                                                                                                                             | ✅     |
| APP-PAGES-CONTENT-029               | A `code` component with `props.language` is Shiki-highlighted into tokenised `<span class="tok-…">` spans (`<pre class="shiki …">`)                                                                        | ✅     |
| APP-PAGES-CONTENT-030               | An unknown/absent language degrades gracefully to a plain escaped `<pre><code>` block (no 500)                                                                                                             | ✅     |
| APP-PAGES-CONTENT-031               | Highlighted output survives `sanitizeRichTextHTML`: `<span class>` tokens are retained (class-based, no `style`)                                                                                           | ✅     |
| APP-PAGES-CONTENT-032               | No inline `style` attribute appears on highlighted code (CSS-injection guard upheld; colouring is class/variable-based)                                                                                    | ✅     |
| APP-PAGES-CONTENT-033               | A `code` component is highlighted with the default pair, `github-light` and `github-dark`, as a markdown fence is                                                                                          | ✅     |
| APP-PAGES-CONTENT-034               | A config `code` block naming no theme renders a light chrome in the light scheme and a dark one in the dark scheme                                                                                         | ✅     |
| APP-PAGES-CONTENT-035               | A config `code` block and a markdown fence render the SAME code-block chrome, in the light scheme and in the dark one                                                                                      | ✅     |
| APP-PAGES-CONTENT-042               | Clicking the copy button actually puts the code source on the clipboard                                                                                                                                    | ✅     |
| APP-PAGES-CONTENT-043               | Each code block carries exactly ONE copy button, on config pages and markdown/docs pages alike                                                                                                             | ✅     |
| APP-PAGES-CONTENT-044               | The copy button keeps a stable accessible name and announces the copy in a polite live region                                                                                                              | ✅     |
| APP-PAGES-CONTENT-045               | Every code block is framed, and its copy button sits icon-only at the right of the header                                                                                                                  | ✅     |
| APP-PAGES-CONTENT-046               | A successful copy swaps the button glyph to a check, then restores it                                                                                                                                      | ✅     |
| APP-PAGES-CONTENT-047               | The code surface has no radius where it meets a header or an output footer                                                                                                                                 | ✅     |
| APP-PAGES-CONTENT-052               | A `code` block carries `data-component-type="code"`, as every rendered component does                                                                                                                      | ✅     |
| APP-PAGES-CONTENT-053               | The class an author puts on a `code` block (`props.className`) lands on the element that names its type                                                                                                    | ✅     |
| APP-PAGES-CONTENT-CODE-REGRESSION-2 | A recipe page finds its code block by type and styles it by class                                                                                                                                          | [ ]    |
| APP-PAGES-CONTENT-060               | A `code` block is drawn on the shadcn/ui Code Block anatomy: header with title and actions, copy button, content, code, one line per source line, and a footer for output                                  | ✅     |
| APP-PAGES-CONTENT-061               | A `language: diff` block draws its `+` lines as added and its `-` lines as removed, with the sign as a drawn marker, and copies the diff exactly as written                                                | ✅     |
| APP-PAGES-CONTENT-062               | `highlightLines` draws the named lines as highlighted, and a number past the last line highlights nothing without failing                                                                                  | ✅     |
| APP-PAGES-CONTENT-063               | `startLine` numbers the gutter from that line, `highlightLines` counts from it, and neither reaches the copied text                                                                                        | ✅     |
| APP-PAGES-CONTENT-064               | The copy button carries `data-copied` while it confirms a copy, and the block announces the copy in its own polite live region                                                                             | ✅     |
| APP-PAGES-CONTENT-065               | `wrap: true` wraps a long line inside the block instead of scrolling it, and the copied text keeps its original line breaks                                                                                | ✅     |
| APP-PAGES-CONTENT-066               | `size: sm` draws the block in smaller text than the default size                                                                                                                                           | ✅     |
| APP-PAGES-CONTENT-067               | `variant: destructive` draws the block's title in the theme's destructive colour, from the token rather than a fixed colour                                                                                | ✅     |
| APP-PAGES-CONTENT-068               | A `content` that opens with a `$t:` key reads that key in the page language and keeps the text after it, its own `$app.*` / `$record.*` tokens still substituted; the copy button copies the resolved text | ✅     |
| APP-PAGES-CONTENT-072               | On a markdown page, `markdown.classes` styles the copy button of every fence through the `codeCopy` prose part, and each fence still carries exactly one button                                            | ✅     |

> **`copy` defaults to `true`**, and `copy: false` is the opt-out. `copyLabel`/`copiedLabel` name the
> button and its confirmation: the button is icon-only (-045), so those labels are read as the
> `aria-label`, the `title` tooltip, and the live-region announcement rather than as painted text.
>
> **APP-PAGES-CONTENT-009 asserts presence, not function.** Function is APP-PAGES-CONTENT-042; payload
> correctness is APP-PAGES-CONTENT-040 (US-PAGES-LAYOUT-CONTENT-BLOCKS-008).
>
> **Why -043 exists.** Markdown fences ship their own button (APP-PAGES-MARKDOWN-095). A copy script
> injected globally would also decorate them, leaving docs readers with two identical adjacent controls
> and a screen-reader user hearing "Copy, Copy".

#### Uniform Chrome (-044 … -047)

Every code block on the site wears the same chrome, whatever built it: a config
`code` component, a docs markdown fence
(US-PAGES-LAYOUT-MARKDOWN-PAGES-011), or the admin api-docs strip. The block is a
`<figure data-code-frame>` with a header naming it, and the copy button lives
**in that header**, right-aligned and icon-only.

Three consequences follow, and each is a criterion above:

- **Framing is the default (-045).** A block with no `filename` and no `output` draws a frame too,
  because a header is where the button goes and a page mixing framed and bare blocks reads as
  unfinished. `codeFrame: 'none'` stays an honest opt-out: precedence rule 1
  (US-PAGES-LAYOUT-CONTENT-BLOCKS-008) comes first.
- **The confirmation is not a label flip (-044, -046).** An icon-only control has no visible word to
  swap, so a successful copy flips the _glyph_ to a check for sighted readers and is announced in a
  `role="status" aria-live="polite"` region for everyone else. The `aria-label` is the whole
  accessible name and is never mutated — renaming it would make the control vanish from under a
  screen-reader user mid-interaction and reappear as a different button.
- **The seams are not rounded twice (-047).** `pre.shiki` carries a global `border-radius`, which
  inside a frame would cut notches out from under the header bar and above the output footer. The
  radius is zero only where a frame encloses the surface; a standalone block keeps its own corners.

#### The shadcn/ui Code Block anatomy (-060 … -067)

The `code` type is shadcn/ui's Code Block. The markup the block is drawn with lets a theme or an
author's `classes` reach the same named parts shadcn/ui documents:

| Slot (`data-slot`)        | What it is                                                                       |
| ------------------------- | -------------------------------------------------------------------------------- |
| `code-block`              | The frame, carrying `data-size` and `data-variant`                               |
| `code-block-header`       | The bar above the code                                                           |
| `code-block-title`        | The filename, or the terminal marker                                             |
| `code-block-actions`      | The trailing group of the bar, holding the copy button                           |
| `code-block-copy-button`  | The copy button, carrying `data-copied` while it confirms a copy                 |
| `code-block-content`      | The scrolling surface (`data-wrap` when `wrap` is on)                            |
| `code-block-code`         | The `<code>` element                                                             |
| `code-block-line`         | One source line, carrying `data-variant`: default, added, removed or highlighted |
| `code-block-line-content` | The highlighted tokens of that line                                              |
| `code-block-footer`       | The command's `output`, below the code                                           |

How it differs from shadcn/ui's own:

- **Rendered on the server, never in the browser.** shadcn/ui's Code Block paints
  token colours with inline `style` and highlights in the browser. Here Shiki runs
  on the server with the class transformer, so the markup survives the canonical
  sanitizer and no highlighter ships to the client. The copy button keeps the
  delegated page script it already uses.
- **The accessible name does not flip.** shadcn/ui renames its button to
  "Copied"; this block keeps the stable name `-044` asserts and announces the copy
  in a polite live region instead, and adds shadcn's `data-copied` state hook.
- **Diff markers are drawn, the source is copied as written (-061).** In a
  `language: diff` block the leading `+` or `-` of a line becomes the line's
  variant and is drawn as a marker (`+`, `−`), not as text, so it is not doubled.
  The copy button copies the diff exactly as authored, signs included, so the
  copied text is still a diff a tool can apply.
- **`highlightLines` counts the numbers a reader sees (-062, -063).** It counts
  from `startLine`, so quoting lines 40 to 52 of a file with `startLine: 40`
  highlights line 44 as `highlightLines: [44]`. The length of the content can come
  from a record or an endpoint, so a number past the end is ignored, not refused.
- **No inline style (-063, -067).** The line counter, the highlight and the
  destructive colour come from attributes and theme tokens, keeping the
  no-`style` guarantee of `-032`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (`code` type; `language`/`lineNumbers` flow through `props`)
- **Renderer**: `src/presentation/render/registry/code-block-component.tsx` (the `<pre>` branches) and `src/presentation/render/registry/code-block-frame.tsx` (the frame, shared with markdown fences through `src/presentation/render/markdown/markdown-code-frames.ts`)
- **Highlighter**: `src/infrastructure/markdown/shiki-highlighter.ts` → `highlightCodeBlocks` (class-based Shiki transformer; shared with the markdown pipeline)
- **Code-block CSS**: `src/infrastructure/css/theme/code-block-styles-generator.ts` → `pre.shiki` chrome + `.tok-XXXXXX` colour rules (already emitted — applies automatically once the component emits `pre.shiki`)
- **Theme**: the default pair, `src/domain/models/app/design/code-block-service.ts` (`design.codeBlock` in `code-block.ts` is deprecated and ignored)

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-003: Callout / Alert

**As a** developer,
**I want to** display callout/alert blocks with variant styling,
**so that** I can highlight important information, warnings, and tips in documentation.

### Configuration

```yaml
components:
  - type: alert
    props:
      variant: info
    children:
      - type: text
        element: h4
        content: Did you know?
      - type: text
        content: Sovrium validates your config on every startup, catching errors before they reach production.

  - type: alert
    props:
      variant: warning
    children:
      - type: text
        content: Breaking changes require a database migration. Always back up before upgrading.

  - type: alert
    props:
      variant: error
    children:
      - type: text
        content: Never expose your AUTH_SECRET environment variable in client-side code.

  - type: alert
    props:
      variant: success
      dismissible: true
    children:
      - type: text
        content: Your application deployed successfully to production.
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                       | Status |
| --------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-010 | `type: alert` with `props.variant` renders styled callout block                 | ✅     |
| APP-PAGES-CONTENT-011 | Variants `info`, `warning`, `error`, `success` each have distinct styling       | ✅     |
| APP-PAGES-CONTENT-012 | The alert variant carries `role="alert"` so assistive tech surfaces the message | ✅     |
| APP-PAGES-CONTENT-013 | `props.dismissible: true` renders a close button that hides the alert           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (existing `alert` type)

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-004: Accordion / Toggle

**As a** developer,
**I want to** display collapsible accordion sections,
**so that** I can organize FAQ pages and long documentation with expandable sections.

### Configuration

```yaml
components:
  - type: accordion
    props:
      mode: single
    children:
      - type: container
        element: section
        props:
          title: What is Sovrium?
          defaultOpen: true
        children:
          - type: text
            content: Sovrium is a self-hosted, configuration-driven application platform that replaces multiple SaaS tools.

      - type: container
        element: section
        props:
          title: How do I get started?
        children:
          - type: text
            content: Install Bun, create an app.yaml file, and run sovrium start.

      - type: container
        element: section
        props:
          title: Is it free?
        children:
          - type: text
            content: Sovrium is source-available under the BSL 1.1 license, free to use, including to build and sell your own applications.
```

#### Multiple-Open Mode (Documentation Sidebar)

```yaml
components:
  - type: accordion
    props:
      mode: multiple
    children:
      - type: container
        element: section
        props:
          title: Getting Started
          defaultOpen: true
        children:
          - type: list
            children:
              - type: link
                props:
                  href: /docs/installation
                content: Installation
              - type: link
                props:
                  href: /docs/quickstart
                content: Quick Start

      - type: container
        element: section
        props:
          title: Configuration
          defaultOpen: true
        children:
          - type: list
            children:
              - type: link
                props:
                  href: /docs/tables
                content: Tables
              - type: link
                props:
                  href: /docs/pages
                content: Pages
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                 | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-014 | `type: accordion` renders collapsible sections with summary/detail                                                        | ✅     |
| APP-PAGES-CONTENT-015 | `props.defaultOpen: true` renders section expanded on page load                                                           | ✅     |
| APP-PAGES-CONTENT-016 | `props.mode: single` collapses other sections when one is opened                                                          | ✅     |
| APP-PAGES-CONTENT-017 | `props.mode: multiple` allows multiple sections open simultaneously                                                       | ✅     |
| APP-PAGES-CONTENT-049 | An open section's chevron is rotated and a closed one's is not, so the marker carries the state rather than decorating it | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (existing `accordion` type)
- **APP-PAGES-CONTENT-049**: the chevron turns when its section opens, everywhere one is drawn. Base
  UI puts `data-open` on `Accordion.Header` and `data-panel-open` on `Accordion.Trigger`, never on
  the svg itself, so the rotation is a `group` on the trigger with a `group-data-[…]:rotate-180` on
  the chevron, as the menu chevrons do. The criterion is written against the **rendered rotation**
  rather than a class or an attribute: Tailwind v4 emits the standalone `rotate` property, so a
  `transform`-matrix assertion reads `none` in both states.

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-005: Blockquote

**As a** developer,
**I want to** display styled blockquotes with optional citations,
**so that** I can highlight testimonials, notable quotes, and referenced text.

### Configuration

```yaml
components:
  - type: text
    element: blockquote
    props:
      cite: 'https://effect.website'
    children:
      - type: text
        content: Effect is a powerful TypeScript library designed to help developers easily create complex, synchronous, and asynchronous programs.
      - type: text
        props:
          className: text-sm text-muted-foreground mt-2
        content: '-- Effect Documentation'

  - type: text
    element: blockquote
    children:
      - type: text
        element: blockquote
        children:
          - type: text
            content: Nested blockquotes are supported for multi-level quoting in discussion threads.
```

### Acceptance Criteria

| Spec ID               | Criterion                                                               | Status |
| --------------------- | ----------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-018 | `type: text` with `tag: blockquote` renders a styled blockquote element | ✅     |
| APP-PAGES-CONTENT-019 | `props.cite` sets the citation source URL on the blockquote             | ✅     |
| APP-PAGES-CONTENT-020 | Nested blockquotes render with increasing indentation                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (`text` type with `tag: blockquote`)

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-006: Divider & Spacer

**As a** developer,
**I want to** add visual dividers and vertical spacing between sections,
**so that** I can create clear visual separation in page layouts.

### Configuration

```yaml
components:
  - type: text
    element: h2
    content: First Section

  - type: text
    content: Introduction text for the first section.

  - type: separator
    props:
      style: dashed
      label: Next Topic

  - type: text
    element: h2
    content: Second Section

  - type: text
    content: Content for the second section.

  - type: spacer
    props:
      size: xl

  - type: text
    element: h2
    content: Third Section (with extra spacing above)
```

#### Divider Variants

```yaml
components:
  # Solid line (default)
  - type: separator

  # Dashed line
  - type: separator
    props:
      style: dashed

  # Dotted line with centered label
  - type: separator
    props:
      style: dotted
      label: OR

  # Spacer variants
  - type: spacer
    props:
      size: sm # 8px

  - type: spacer
    props:
      size: md # 16px

  - type: spacer
    props:
      size: lg # 32px

  - type: spacer
    props:
      size: xl # 64px
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                          | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-021                  | `type: separator` renders a horizontal rule                                                                                                        | ✅     |
| APP-PAGES-CONTENT-022                  | `props.style` supports `solid`, `dashed`, `dotted` line styles                                                                                     | ✅     |
| APP-PAGES-CONTENT-023                  | `props.label` renders centered text within the separator line                                                                                      | ✅     |
| APP-PAGES-CONTENT-024                  | `type: spacer` renders vertical spacing with `props.size` (sm/md/lg/xl)                                                                            | ✅     |
| APP-PAGES-CONTENT-056                  | `type: divider` is refused at boot, naming `type: separator`                                                                                       | ✅     |
| APP-PAGES-CONTENT-054                  | `orientation: vertical` draws a separator that runs up and down between the items of a row and announces its orientation                           | ✅     |
| APP-PAGES-CONTENT-055                  | `label` draws its text between two rules of a horizontal separator                                                                                 | ✅     |
| APP-PAGES-CONTENT-SEPARATOR-REGRESSION | An account page splits its footer links and its sign-in choices with separators                                                                    | [ ]    |
| APP-PAGES-CONTENT-059                  | A spacer is named `spacer` on `data-slot`, is hidden from assistive technology, holds nothing and still opens space between the sections around it | ✅     |

### Separator orientation and label

Reference: shadcn/ui Separator

`orientation: horizontal | vertical` (default `horizontal`) draws a rule between the links of a footer or the halves of a toolbar, and `label` is the text drawn between two rules — how shadcn's FieldSeparator writes "Or continue with" between two ways to sign in.

Criteria 054 and 055 are in `specs/pages/layout/content-blocks/divider-spacer.spec.ts`; their regression steps are a story block of `APP-PAGES-CONTENT-DIVIDER-REGRESSION` (`APP-PAGES-CONTENT-SEPARATOR-REGRESSION`).

A fragment of a page's `components`:

```yaml
- type: flex
  children:
    - { type: link, content: Privacy, props: { href: /privacy } }
    - { type: separator, orientation: vertical }
    - { type: link, content: Terms, props: { href: /terms } }
- type: separator
  label: Or continue with
```

### The spacer on the shadcn/ui anatomy

Reference: no shadcn counterpart

shadcn/ui has no spacer: its blocks space their sections with `gap-*` on the parent. Sovrium keeps `spacer` for the author who stacks components on a page and wants a gap between two of them, and draws it the way every other part is drawn: the `<div>` is named `spacer` on `data-slot` (`-059`), stays `aria-hidden="true"`, holds no content and paints nothing, so it is space and nothing else. `props.size` has four heights (`sm`, `md`, `lg`, `xl`, `md` when absent).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (`separator`, `spacer`)

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-007: Table of Contents

**As a** developer,
**I want to** add an auto-generated table of contents to documentation pages,
**so that** readers can navigate long content by clicking heading links.

### Configuration

```yaml
pages:
  - id: docs-guide
    name: docs-guide
    path: /docs/configuration
    components:
      - type: flex
        props:
          className: gap-8
        children:
          # Sidebar TOC
          - type: container
            element: aside
            props:
              className: w-64 shrink-0
            children:
              - type: toc
                props:
                  sticky: true

          # Main content
          - type: container
            element: article
            props:
              className: flex-1
            children:
              - type: text
                element: h1
                content: Configuration Guide
              - type: text
                content: Learn how to configure your Sovrium application.
              - type: text
                element: h2
                content: App Schema
              - type: text
                content: The app schema defines your entire application...
              - type: text
                element: h3
                content: Metadata
              - type: text
                content: Set your app name, version, and description.
              - type: text
                element: h3
                content: Tables
              - type: text
                content: Define structured data tables with field types.
              - type: text
                element: h2
                content: Authentication
              - type: text
                content: Configure authentication strategies...
              - type: text
                element: h2
                content: Pages
              - type: text
                content: Build pages with declarative components...
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                 | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-025              | `type: toc` auto-generates links from heading hierarchy on the page                                                                                                                                                       | ✅     |
| APP-PAGES-CONTENT-026              | Clicking a TOC link smooth-scrolls to the corresponding heading anchor                                                                                                                                                    | ✅     |
| APP-PAGES-CONTENT-027              | The TOC marks the link to the section being read as the reader scrolls, on any page                                                                                                                                       | ✅     |
| APP-PAGES-CONTENT-028              | `props.sticky: true` makes the TOC stick to the viewport on scroll                                                                                                                                                        | ✅     |
| APP-PAGES-CONTENT-050              | A toc placed through a component reference lists the headings of the page                                                                                                                                                 | ✅     |
| APP-PAGES-CONTENT-051              | A toc lists the headings of a referenced component, whether the toc sits beside it or inside it                                                                                                                           | ✅     |
| APP-PAGES-CONTENT-TOC-REGRESSION-2 | A reader navigates a guide assembled from reusable components by its table of contents                                                                                                                                    | [ ]    |
| APP-PAGES-CONTENT-058              | A table of contents names its navigation, its list and its links as the "On this page" column of shadcn/ui's documentation does, each link stating the depth of the heading it leads to and drawn in the muted foreground | ✅     |
| APP-PAGES-CONTENT-073              | The `linkActive` part restyles the link to the section being read, and leaves the other links in the muted foreground                                                                                                     | ✅     |

### The table of contents on the shadcn/ui anatomy

Reference: no shadcn counterpart (the "On this page" column of shadcn/ui's documentation site)

shadcn/ui ships no table-of-contents component; its own documentation draws one beside every page, and `toc` is drawn the same way (`-058`). The `<nav>` is named `toc` on `data-slot` and keeps its "Table of contents" name; its list is `toc-list`, a column of links eight pixels apart in the small text size; each link is `toc-link`, drawn in the muted foreground and turning to the foreground on hover, and states the level of the heading it leads to on `data-depth` (`2` for an `h2`, `3` for an `h3`). A deeper heading's link is indented under the one above it. `data-toc-level` stays on each item.

The documentation column also carries a small "On this page" title. The `toc` component has no key for a title, so it draws none.

### The section being read (`-027`, `-072`)

The link to the section the reader is in is marked `data-active="true"` as the page scrolls, on any page, not only under the `docs` markdown layout. One small inline script serves the docs outline and the `toc` component: no island, no client bundle. The mark is styled by the `linkActive` part, the same part the docs outline takes as `tocLinkActive`, so `classes: { parts: { linkActive: text-primary } }` paints the active link in the accent while the others stay in the muted foreground. `027` asserts the mark, not only that the link is visible.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `ComponentTypeSchema` (`toc`)
- **Through component references (050–051)**: a table of contents finds its headings when the TOC, the headings, or both reach the page through `{ component: name }` — the way every installed library block reaches a page. `resolvePageToc` (`src/presentation/render/page/page-component-filters.tsx`) collects and anchors the headings.

---

## US-PAGES-LAYOUT-CONTENT-BLOCKS-008: Code Block Chrome

**As a** developer,
**I want to** frame a code block as a named file or a terminal session, and show what a command prints,
**so that** a reader can tell at a glance whether to save the snippet or run it, and can copy the command without dragging its filename or its output along.

A bare `<pre>` leaves the reader to guess. Is `sovrium init hello-world` something
to paste into a shell, or a line to add to a file? Does the block below it belong
to the command, or is it a separate step? The chrome answers both questions
before the reader has to think about it — and it makes the copy button
trustworthy, because there is now a defined boundary around what "the command"
means.

### Configuration

```yaml
components:
  # A file: named, so the reader knows where the snippet goes.
  # `filename` alone infers `codeFrame: file`.
  - type: code
    props:
      language: yaml
    filename: hello-world.yaml
    content: |
      name: hello-world
      pages:
        - name: home
          path: /

  # A command with its output: one frame, two blocks.
  # `output` alone infers `codeFrame: terminal`.
  - type: code
    props:
      language: bash
    terminalLabel: terminal
    content: sovrium init hello-world
    output: |
      Created hello-world.yaml
      Run sovrium start hello-world.yaml to boot it.

  # Explicit frame, custom copy labels, copy switched off on the second block.
  - type: code
    props:
      language: bash
    codeFrame: terminal
    copyLabel: Copy
    copiedLabel: Copied
    content: curl -fsSL https://sovrium.com/install | sh
```

#### Frame precedence

The frame actually drawn is resolved in this order, first match winning:

1. an explicit `codeFrame` — always wins, **including an explicit `none`**, which
   suppresses chrome that would otherwise be inferred;
2. else `filename` present ⇒ `file`;
3. else `output` present ⇒ `terminal` (only a command has output);
4. else `none`.

The inference exists so the common cases need one field rather than two, while an
explicit `codeFrame` stays authoritative: a snippet can carry a `filename` for its
accessible name yet render unframed via `codeFrame: 'none'`.

#### Fields are top-level, not under `props`

All seven fields (`codeFrame`, `filename`, `terminalLabel`, `copy`, `copyLabel`, `copiedLabel`,
`output`) are declared as **siblings of `props`**, not inside it. `props` is an open record where
any key validates, so an option declared there cannot tell a supported field from a typo. Renderers
therefore read `component.codeFrame`, never `elementProps.codeFrame`.

The consequence to remember: top-level fields are **not** reached by `$t:` translation substitution,
which runs over `props` only. A renderer that wants a translatable `filename`, `terminalLabel`,
`copyLabel` or `copiedLabel` must resolve it with `resolveTranslationPattern` (precedent:
`auth-form-renderer.tsx`).

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                               | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CONTENT-036                 | `filename` draws a file frame (inferred when `codeFrame` is omitted) and renders the name OUTSIDE `pre code`                                                            | ✅     |
| APP-PAGES-CONTENT-037                 | The filename is the code block's accessible name, so assistive technology announces which file it belongs to                                                            | ✅     |
| APP-PAGES-CONTENT-038                 | `codeFrame: terminal` marks the block as a shell session via `terminalLabel`, with NO prompt glyph in the code                                                          | ✅     |
| APP-PAGES-CONTENT-039                 | `output` renders as a SECOND `<pre>` inside the same frame, distinguishable from the command                                                                            | ✅     |
| APP-PAGES-CONTENT-040                 | The copy payload is the COMMAND only: the printed output and the filename header are both excluded                                                                      | ✅     |
| APP-PAGES-CONTENT-041                 | The frame is server-rendered (present without JavaScript) and carries no inline `style`                                                                                 | ✅     |
| APP-PAGES-CONTENT-048                 | `lineNumbers: true` draws a visible gutter, and the numbers stay OUT of the copy payload                                                                                | ✅     |
| APP-PAGES-CONTENT-CHROME-REGRESSION-2 | A reader can read a numbered snippet and copy it without the numbers                                                                                                    | ⏳     |
| APP-PAGES-CONTENT-057                 | A framed code block is drawn on the card surface, and names its frame, header, filename, copy button and code with shadcn/ui's part names                               | ✅     |
| APP-PAGES-CONTENT-069                 | A code block wider than its frame can be reached and scrolled from the keyboard: its code is a focusable region named after the filename, the terminal label, or "Code" | ✅     |
| APP-PAGES-CONTENT-070                 | A code block that scrolls shows it at rest with an edge fade, and a block that fits gets no fade, no tab stop and no region                                             | ✅     |
| APP-PAGES-CONTENT-071                 | The `+` and `−` sign of a diff line sits inset from the frame edge, clear of the code it marks                                                                          | ✅     |

> **`lineNumbers` is declared at the top level (-048)**, for the reason the section above gives, and
> the renderer reads `component.lineNumbers` rather than `elementProps.lineNumbers`.
>
> The gutter is chrome rather than content, so -048 carries -040's rule as well as -036's: line numbers
> swept into a reader's clipboard as a leading column break the snippet exactly as a stray filename
> line does.
>
> **-036 and -040 are the two that matter most.** A filename rendered inside `pre code` is swept up by
> a select-all-and-copy and pasted into the reader's editor as a stray first line, silently breaking
> the config it was meant to name. A copy payload that includes the printed output makes the reader's
> shell run `Created hello-world.yaml` as a second command. Both are invisible to a screenshot and to
> any assertion that only checks the block rendered.

### A block that scrolls is reachable and says so (`-069`, `-070`, `-071`)

A long line does not wrap unless the author asks for `wrap`, so on a narrow screen the code scrolls
sideways. The block takes focus so that a keyboard user can scroll it, and shows that the line goes
on.

- **`-069`**: once the code is wider than its frame, the `<pre>` takes a tab stop
  (`tabindex="0"`) and the `region` role, with an accessible name taken from the
  filename, else the terminal label, else "Code". Focus shows a ring, and the arrow
  keys scroll it. An automated scan's `scrollable-region-focusable` rule passes.
- **`-070`**: the block shows that it scrolls while it is at rest, with a fade at its
  trailing edge (a scrollbar alone is not enough: most systems hide it until the
  reader scrolls). A block whose code fits gets none of it: no fade, no tab stop, no
  region, so a page of short snippets does not fill the tab order with stops that
  lead nowhere.
- **`-071`**: the drawn `+` or `−` of a diff line is inset from the frame edge and
  ends before the code text starts.

Whether a block overflows depends on the reader's screen, so it is measured in the browser, after
load and whenever the block is resized; the server-rendered block is the same for every reader.

### The code frame on the shadcn/ui anatomy

Reference: no shadcn counterpart (the code blocks of shadcn/ui's documentation site); the copy control is shadcn/ui Button

shadcn/ui has no code-block component in its registry, so the frame takes the card's surface and shadcn's names for its parts (`-057`):

- the `<figure>` is `code-block` on `data-slot`, beside `data-code-frame` and `data-code-copy-scope`. It is painted on the card ground in the card foreground (`--card`, `--card-foreground`), with rounded-xl corners and a faint ring in the foreground colour at a tenth of its strength;
- the header is `code-block-header`, a 36-pixel row of monospaced small text in the muted foreground, ruled off from the code below. It is drawn only when the block has something to put in it: a filename, the terminal marker, or the copy button;
- the filename is `code-block-filename`, beside `data-code-filename`;
- the copy button is shadcn/ui's Button at its ghost variant and extra-small icon size, `data-slot="button"`, keeping `data-copy-code`, its stable accessible name, its check-glyph confirmation and its polite live region;
- the command's `<pre>` is `code-block-content`, beside `data-code-command` and `data-copy-target`, with 16 pixels of padding.

The output `<pre>` keeps `data-code-output`. The frame's styling is shadcn utilities in the code block recipe (`code-block-default-classes.ts`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/code-element.ts` → `CodeFrameSchema` + `codeFrame`/`filename`/`terminalLabel`/`copy`/`copyLabel`/`copiedLabel`/`output`
- **E2E Specs**: `specs/pages/layout/content-blocks/code-block-chrome.spec.ts`
- **Related**: `US-PAGES-LAYOUT-CONTENT-BLOCKS-002` owns the code block itself (highlighting, chrome background, and the working copy button in APP-PAGES-CONTENT-042..044)
- **Chrome CSS**: shadcn utilities on the card surface (`bg-card`, `ring-foreground/10`, `text-muted-foreground`, `border-b`), read by role rather than through a `var(--sv-…)` fallback, in `src/presentation/design/code-block-default-classes.ts`
- **Locator hazard for spec authors**: a framed block carrying `output` puts TWO `<pre>` on the page, so a bare `page.locator('pre')` is a strict-mode violation

---

## Complete Documentation Page Example

A full documentation page combining all content blocks:

```yaml
name: my-docs-app
pages:
  - id: getting-started
    name: getting-started
    path: /docs/getting-started
    meta:
      title: Getting Started - Sovrium Docs
      description: Learn how to set up and configure your first Sovrium application.
    components:
      - type: flex
        props:
          className: max-w-7xl mx-auto px-4 py-8 gap-8
        children:
          # Sidebar with sticky TOC
          - type: container
            element: aside
            props:
              className: hidden lg:block w-64 shrink-0
            children:
              - type: toc
                props:
                  sticky: true

          # Main documentation content
          - type: container
            element: article
            props:
              className: flex-1 max-w-none prose
            children:
              - type: text
                element: h1
                content: Getting Started

              - type: alert
                props:
                  variant: info
                children:
                  - type: text
                    content: This guide assumes you have Bun 1.3+ and PostgreSQL 15+ installed.

              - type: text
                props:
                  format: markdown
                content: |
                  ## Installation

                  Sovrium is distributed as a standalone binary. Install it with a single command.

              - type: text
                element: code
                props:
                  language: bash
                content: 'curl -fsSL https://sovrium.com/install | sh'

              - type: text
                element: h2
                content: Your First Config

              - type: text
                content: Create an app.yaml file in your project root with the following content.

              - type: text
                element: code
                props:
                  language: yaml
                  lineNumbers: true
                content: |
                  name: my-first-app
                  pages:
                    - id: home
                      name: home
                      path: /
                      components:
                        - type: container
                          element: section
                          children:
                            - { type: text, element: h1, content: Hello, Sovrium! }
                            - { type: text, element: p, content: Your self-hosted application platform. }

              - type: separator
                props:
                  style: dashed
                  label: Advanced Topics

              - type: text
                element: h2
                content: Adding Authentication

              - type: alert
                props:
                  variant: warning
                children:
                  - type: text
                    content: Set the AUTH_SECRET environment variable before enabling authentication.

              - type: text
                element: code
                props:
                  language: yaml
                  lineNumbers: true
                content: |
                  auth:
                    strategies:
                      - type: emailAndPassword
                    roles:
                      - name: admin
                      - name: member

              - type: spacer
                props:
                  size: lg

              - type: text
                element: h2
                content: FAQ

              - type: accordion
                props:
                  mode: single
                children:
                  - type: container
                    element: section
                    props:
                      title: Can I use TypeScript config instead of YAML?
                      defaultOpen: true
                    children:
                      - type: text
                        content: Yes! Sovrium supports .yaml, .json, and .ts config files. Run `sovrium types` for full type checking — no npm install needed.

                  - type: container
                    element: section
                    props:
                      title: How do I deploy to production?
                    children:
                      - type: text
                        content: Run sovrium start app.yaml with your production DATABASE_URL and AUTH_SECRET environment variables set.

              - type: spacer
                props:
                  size: md

              - type: text
                element: blockquote
                props:
                  cite: 'https://sovrium.com'
                children:
                  - type: text
                    content: Own your data. Own your tools. Own your future.
                  - type: text
                    props:
                      className: text-sm text-muted-foreground
                    content: '-- Sovrium Mission'
```

---

## Coverage Summary

| User Story           | Title              | Spec Count | Status |
| -------------------- | ------------------ | ---------- | ------ |
| US-PAGES-CONTENT-001 | Rich Text Display  | 5          | ✅     |
| US-PAGES-CONTENT-002 | Code Block         | 29         | ✅     |
| US-PAGES-CONTENT-003 | Callout / Alert    | 4          | ✅     |
| US-PAGES-CONTENT-004 | Accordion / Toggle | 5          | ✅     |
| US-PAGES-CONTENT-005 | Blockquote         | 3          | ✅     |
| US-PAGES-CONTENT-006 | Divider & Spacer   | 8          | ✅     |
| US-PAGES-CONTENT-007 | Table of Contents  | 8          | ✅     |
| US-PAGES-CONTENT-008 | Code Block Chrome  | 11         | ✅     |
| **Total**            |                    | **73**     |        |
