# Backlinks

> The `backlinks` component: the pages that link to this one, under « Linked from », each a link to that page.

`backlinks` lists the pages that link to the current one, under « Linked from ». Place it where the list should appear. It has no options of its own.

```yaml
components:
  - type: backlinks
```

A page counts when one of its components, or a component template it places, has an `href` to this page. A query, a fragment or a language prefix on the link still counts.

Each page appears once, in declaration order, named by its sidebar label, then its title, then its name. A reader sees only the pages she may open. When none is left, nothing is drawn, not even the heading.

On a page with a parameter, such as `/projects/:id`, each address lists the pages that link to that address. Each entry is named and linked in the language of the page being read.

:::details Links that are not counted

- Links to other sites, and a page's links to itself.
- Sidebar and menu entries, which many pages share.
- Links from pages with a parameter or wildcard in their own address, pages behind a shared password, record and collection pages, pages that redirect to their first record, and Markdown pages or content-directory articles.
- A page not published in the reader's language.
- A signing page is never listed.

The list follows page access, not the visibility of each link: a page the reader may open is listed even if its link here is hidden from her.

:::

:::details A busy public site

A page that draws `backlinks` skips the shared page cache and renders on every visit. Place it on the pages that need it, not in a template every page uses.

:::
