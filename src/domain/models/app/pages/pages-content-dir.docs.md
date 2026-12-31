# Content Directories

> Give every markdown file of a directory its own route, with a sidebar, previous and next links, tabs, search and per-article access, with `contentDir`.

Use when the person asks: "publish our handbook folder as a site", "group the articles by section in the sidebar", "add a search box over the docs", "only admins can read the salary article".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: docs
    path: /docs/:slug
    contentDir:
      directory: content/docs
      slugFrom: filename
      include: '*.md' # decides routes, sidebar, previous/next and sovrium bundle at once
      index: introduction
      sort: { field: order, order: asc }
      nav:
        enabled: true
        groupBy: section
        labelFrom: sidebarLabel
        collapsed: true # every section folded but the current one
        tabs:
          [
            { id: guides, label: Guides, sections: [start, guides] },
            { id: reference, label: Reference, sections: [api] },
          ]
        tabsPlacement: sidebar # default header: the header reads data-docs-active-zone
        search: sidebar # searches this collection only
    markdown: { layout: docs, toc: { maxDepth: 3, position: sidebar } } # styles every article
    components: [{ type: container, element: header }]
```

<!-- sovrium:options ContentDirSchema depth=2 -->

## Constraints

- `contentDir` sits beside `components` on the page.
- Without `include`, every `.md` file under `directory` is listed, recursively. Only files below `directory` are articles: a pattern behind `..` matches nothing.
- An article has one address. One holding a `.` or `..` segment, an empty segment or a backslash answers `404`, as does one holding a `/` with `slugFrom: filename`.
- A directory with subfolders: write `slugFrom: filepath` on a page whose path ends in `:path*`.
- Previous and next follow the sidebar's groups and skip what it leaves out.
- Each article gets a canonical link, `hreflang` alternates and an Open Graph card from its frontmatter `title`, `description` and `image`. A value in the page's `openGraph` wins.
- Refused at load: an absolute `directory`, or one holding a `..` segment. Copy the folder into the app and write `content/docs`.
- A `directory` that does not exist, or whose links lead outside the app, answers `404` for every address under the page; `sovrium validate` warns with the page and directory. `sovrium bundle` warns about a missing directory and stops on a file reached through such a link. An empty directory is not warned about.
- A `directory` below a name starting with a dot (`.drafts/`), at any depth, or in the data directory, links followed, is treated as missing too, and `sovrium validate` names that location. Move it to an ordinary folder.
- An article at such a place has no page, sidebar or search entry, sitemap line or markdown twin; the other articles stay.
- Refused at load: `tabsPlacement: sidebar` without `tabs`, two tabs with one `id`, one section claimed by two tabs.

## Constraints on per-article access

- An article limits its readers in its own frontmatter with the page `access` grammar, such as `access: [admin]`. Anyone else gets `404`, and it leaves their sidebar, links and search.
- An article with `access` is left out of the static search index, `llms.txt` and the files `sovrium build` writes.
- An `access` the frontmatter cannot read (empty, `[]`, a YAML block list) hides the article from everyone but an unrestricted admin.

## Prove it live

`/docs/introduction` shows the sidebar grouped by section; signed in as a `member`, the salary article is missing from it and its address answers `404`.
