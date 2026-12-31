# Markdown & Content Directories

> Render a page body from a markdown file or inline text with `markdown`: frontmatter, reading layouts, the docs frame, callouts and folded details.

Use when the person asks: "turn this markdown file into a page", "a docs page with a table of contents", "add a warning box to the article", "fold the edge cases under a summary".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: docs-home
    path: /docs
    meta: { title: '$frontmatter.title · Docs' }
    markdown:
      file: content/docs/home.md # from the folder that holds the config; or inline content, not both
      layout: docs # prose (default), docs, full, or none for raw HTML
      toc: { minDepth: 2, maxDepth: 3, position: sidebar }
      frame:
        {
          sidebarWidth: 16rem,
          contentMaxWidth: 46rem,
          stickyOffset: 64px,
          menuButton: header,
          articleActions: false,
        }
      classes: { parts: { paragraph: my-6, heading2: text-2xl } } # a class on a prose part wins over Typeset
    components: [{ type: container, element: main }]
```

<!-- sovrium:options MarkdownSchema depth=2 -->

## Constraints

- Frontmatter between `---` lines is `$frontmatter.*`, in `meta`, components and a template's `vars`. A page with no `meta.title` takes the frontmatter `title`. An undeclared key resolves to nothing.
- `prose` and `docs` set the text with shadcn/ui's Typeset. `docs` reads its `h1`, `h2` and `body` sizes from `design.typeScale` when declared.
- `frame` sizes the `docs` layout, in `px` or `rem`. The phone's sections button reads "Menu"; rename it per language with the interface string `sovrium.docs.menu`.
- Refused at load: an absolute `file`, or one holding a `..` segment. Copy the file into the app and write `content/about.md`. A page's `source.file` keeps the same rule.
- A `file` that is missing, or whose links lead outside the app, does not stop the app: `sovrium validate` warns with the page and path; `sovrium start` serves the page without a body and logs it once. `sovrium bundle` warns about a missing file and stops on a link that leads outside.
- A `file` below a name starting with a dot (`.drafts/`), at any depth, or in the data directory, links followed, is treated as missing too, and `sovrium validate` names that location. Move it to an ordinary folder.
- HTML comments leave nothing. Other raw HTML is dropped or sanitized and never runs: a `<script>` or `onerror` does nothing.
- Many files at once, each with its own route and a sidebar: **Content Directories**.

## Constraints on `classes`

- Each part takes a class under `classes.parts`. Frame: `frame`, `sidebar`, `navGroup`, `navGroupLabel`, `navGroupChevron`, `navLink`, `menuButton`, `drawer`, `toc`, `tocLinkActive`, `article`, `articleHeader`, `articleActions`, `articleLinks`, `lastUpdated`. `classes.states: { current: { navLink: … } }` styles the current page.
- Callouts: `callout`, `calloutInfo`, `calloutNote`, `calloutTip`, `calloutWarning`, `calloutDanger`.
- Prose: `heading1`, `heading2`, `heading3`, `lead`, `paragraph`, `list`, `listItem`, `table`, `link`, `inlineCode`, `codeFrame`, `codeCaption`, `codeCopy`, `codeBlock`, `quote`, `image`.
- `parts: { articleLinks: hidden }` keeps the copy action alone; `articleActions: max-lg:hidden` drops both on a phone.

## Constraints on callouts and details

- `::: callout type="warning"` draws an alert. Kinds: `info` (default), `note`, `tip`, `warning`, `danger`; an unknown kind reads as `info`.
- `:::details Why is my export empty?` folds markdown under a one-line plain-text summary, closed with `:::`. The page draws it closed; the reader opens it by click or keyboard. With no summary it reads "Details".
- `sovrium docs` and a page's markdown twin print the block as written. An unclosed or nested `:::details` in a manual fragment stops the build.

## Prove it live

`/docs` shows the file's content in the docs frame with an outline in the sidebar, under the tab title from its frontmatter.
