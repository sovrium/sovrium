# Markdown & Content Directories

> Render a page body from markdown with `markdown`, and fan a whole directory of markdown files into a navigable section with `contentDir`.

`markdown` renders a page body from a markdown file. `contentDir` gives every file of a directory its own route, with a sidebar, previous and next links, and search.

## `markdown`

`markdown` renders the page body from a `file` (resolved from the project root) or inline `content`, not both.

```yaml
name: my-docs
pages:
  - name: Docs Home
    path: /docs
    markdown:
      file: content/docs/home.md
      layout: docs
      toc: { maxDepth: 3, position: sidebar }
    components:
      - { type: container, element: main }
```

Frontmatter between `---` lines is `$frontmatter.*`, in `meta`, in components and in a template's `vars`. `title: $frontmatter.title · Docs` gives each article its own title, and a page with no `meta.title` takes the frontmatter `title`. An undeclared key resolves to nothing.

`layout` is `prose` (the default reading column), `docs`, `full`, or `none` for raw HTML. `prose` and `docs` set the text with shadcn/ui's Typeset. `docs` reads its `h1`, `h2` and `body` sizes from the app's `design.typeScale` when it declares them.

:::details When a markdown file is missing, or holds HTML

- A `file` that does not exist does not stop the app. `sovrium validate` and `sovrium bundle` warn with the page and the path. `sovrium start` serves the page without a body and logs it once.
- HTML comments leave nothing on the page. Other raw HTML is dropped or sanitized and never runs, so a `<script>` or an `onerror` does nothing.

:::

### The docs frame

`frame` sizes the `docs` layout, in `px` or `rem`. The phone's sections button reads "Menu"; rename it per language with the `sovrium.docs.menu` interface string (see **Languages**).

```yaml
markdown:
  layout: docs
  toc: { minDepth: 2, maxDepth: 3, position: sidebar } # no page title in the outline
  frame:
    sidebarWidth: 16rem
    contentMaxWidth: 46rem
    stickyOffset: 64px # height of your sticky header
    menuButton: header # the phone's button moves into the first component
    articleActions: false # no copy or view-as-markdown actions
  classes:
    paragraph: my-6 # a class on a prose part wins over Typeset
    heading2: text-2xl
```

:::details Parts you can restyle with `classes`

- Frame: `frame`, `sidebar`, `navGroup`, `navGroupLabel`, `navGroupChevron`, `navLink`, `menuButton`, `drawer`, `toc`, `tocLinkActive`, `article`, `articleHeader`, `articleActions`, `articleLinks`, `lastUpdated`. `states: { current: { navLink: … } }` styles the current page.
- Callouts: `callout`, `calloutInfo`, `calloutNote`, `calloutTip`, `calloutWarning`, `calloutDanger`.
- Prose: `heading1`, `heading2`, `heading3`, `lead`, `paragraph`, `list`, `listItem`, `table`, `link`, `inlineCode`, `codeFrame`, `codeCaption`, `codeCopy`, `codeBlock`, `quote`, `image`.
- Hide a page action by part: `articleLinks: hidden` keeps the copy action alone, `articleActions: max-lg:hidden` drops both on a phone.

:::

### Callouts and folded details

`::: callout type="warning"` draws an alert in the article. The kinds are `info` (the default), `note`, `tip`, `warning` and `danger`; an unknown kind reads as `info`.

`:::details Why is my export empty?` folds an edge case under a one-line summary. Write the body as markdown and close it with `:::`. The page draws it closed; the reader opens it with a click or the keyboard.

```md
:::details Why is my export empty?
The export reads the current view. Clear its filter first.
:::
```

A line naming no summary reads "Details", and the summary is plain text. `sovrium docs` and a page's markdown twin print the block as written. An unclosed or nested `:::details` in a manual fragment stops the build.

## `contentDir`

`contentDir` sits beside `components` on the page. It gives every markdown file in `directory` a route, and builds a sidebar from their frontmatter. The page's `markdown` block styles every article.

```yaml
name: my-docs
pages:
  - name: docs
    path: /docs/:slug
    contentDir:
      directory: content/docs
      slugFrom: filename
      include: '*.md'
      index: introduction
      sort: { field: order, order: asc }
      nav: { enabled: true, groupBy: section, labelFrom: sidebarLabel }
    markdown:
      layout: docs
      toc: { maxDepth: 3, position: sidebar }
    components:
      - { type: container, element: header }
```

`include` decides which files exist everywhere at once: routes, sidebar, previous and next, and `sovrium bundle`. Without it, every `.md` file under `directory` is listed, recursively. Previous and next follow the sidebar's groups, and skip what it leaves out.

The sidebar takes tabs, folding and a search field:

```yaml
nav:
  enabled: true
  groupBy: section
  collapsed: true # every section folded but the current one
  tabs:
    - { id: guides, label: Guides, sections: [start, guides] }
    - { id: reference, label: Reference, sections: [api] }
  tabsPlacement: sidebar # default header: your header reads data-docs-active-zone
  search: sidebar # searches this collection's articles only
```

An article can limit its readers in its own front matter, in the page `access` grammar. Anyone else gets 404, and the article leaves their sidebar, links and search.

```md
---
title: Salary bands
access: [admin]
---
```

Each article gets a canonical link, `hreflang` alternates and an Open Graph card from its frontmatter `title`, `description` and `image`. A value in the page's `openGraph` wins.

:::details When a content directory is refused, or an article is held back

- A `directory` that does not exist answers 404 for every address under the page. `sovrium validate` and `sovrium bundle` warn with the page and the directory. An empty directory is not warned about.
- `tabsPlacement: sidebar` without `tabs` is refused at load, as are two tabs with one `id` or one section claimed by two tabs.
- A pattern never reaches outside `directory`: a file behind `..` is left out.
- An article with `access` is left out of the static search index, `llms.txt` and the files `sovrium build` writes.
- An `access` the front matter cannot read (empty, `[]`, a YAML block list) hides the article from everyone but an unrestricted admin.

:::

## Configuration

<!-- sovrium:options MarkdownSchema depth=2 -->

<!-- sovrium:options ContentDirSchema depth=2 -->

## Related reading

- **Collection Pages**: one route per table record.
- **Content Components**: inline markdown fragments.
- **SEO & Metadata**: per-article metadata.
- **llms.txt**: the machine-readable index derived from content directories.
