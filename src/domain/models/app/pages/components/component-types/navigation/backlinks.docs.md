# Backlinks

> The `backlinks` component: the pages that link to this one, under « Linked from », each a link to that page.

Use when the person asks: "show which pages link here", "add a Linked from list like a wiki", "list the pages that point to this guide".

## Operation

No operation ships for this yet: edit the config below.

## Config

Place `backlinks` where the list should appear. It has no options of its own.

```yaml
pages:
  - name: onboarding-guide
    path: /guides/onboarding
    components:
      - { type: text, element: h1, content: Onboarding guide }
      - type: backlinks # « Linked from », then one link per page
  - name: handbook
    path: /handbook
    components:
      - { type: link, content: Read the onboarding guide, props: { href: /guides/onboarding } }
```

## Constraints on what counts

- A page counts when one of its components, or a component template it places, has an `href` to this page. A query, a fragment or a language prefix on the link still counts.
- Each page appears once, in declaration order, named by its sidebar label, then its title, then its name.
- On a page with a parameter, such as `/projects/:id`, each address lists the pages that link to that address.
- Each entry is named and linked in the language of the page being read.
- Not counted: links to other sites, and a page's links to itself.
- Not counted: sidebar and menu entries, which many pages share.
- Not counted: links from pages with a parameter or wildcard in their own address, pages behind a shared password, record and collection pages, pages that redirect to their first record, and Markdown pages or content-directory articles.
- Not counted: a page not published in the reader's language. A signing page is never listed.

## Constraints on who sees it

- A reader sees only the pages she may open. When none is left, nothing is drawn, not even the heading.
- The list follows page access, not the visibility of each link: a page the reader may open is listed even if its link here is hidden from her.
- A page that draws `backlinks` skips the shared page cache and renders on every visit. On a busy public site, place it on the pages that need it, not in a template every page uses.

## Prove it live

Open `/guides/onboarding`: under « Linked from » it lists the handbook page, linked to `/handbook`.
