# Backlinks

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/backlinks.ts`
> **E2E Specs**: `specs/pages/navigation/backlinks.spec.ts`

---

## Overview

A wiki is read by following links, and the reader of a page often wants the other direction: which pages point here. A record answers it in its drawer (« Linked from », built from the relationships that name it).

The `backlinks` component lists, on the page it is placed on, every other page whose content links to it. The list is derived from the config when it loads, so drawing it costs no query, and each listed page is judged by the reader's own page access, so a page she may not open never appears in what she receives.

### Component Types Covered

| Component | Schema Type | Purpose                                                   |
| --------- | ----------- | --------------------------------------------------------- |
| Backlinks | `backlinks` | The pages that link to this one, each a link to that page |

---

## US-PAGES-NAVIGATION-BACKLINKS: Pages That Link to This One

**As a** developer,
**I want to** place a list of the pages that link to a page on that page,
**so that** a reader of my wiki can walk the links backwards without my keeping a list by hand, and never learns of a page she may not open.

### Configuration

```yaml
pages:
  - name: onboarding
    path: /wiki/onboarding
    components:
      - type: link
        props: { href: /wiki/rituals }
        content: Team rituals

  - name: rituals
    path: /wiki/rituals
    components:
      - type: text
        element: h1
        content: Team rituals
      - type: backlinks
```

On `/wiki/rituals` the component draws a section headed « Linked from » with one entry, Onboarding, linking to `/wiki/onboarding`. It takes no options: where it is placed is the only choice.

### Acceptance Criteria

| ID                      | Criterion                                                                                                                     | Status |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-BACKLINKS-001 | A page lists every page that links to it, each once, in the order the pages are declared                                      | ✅     |
| APP-PAGES-BACKLINKS-002 | An entry is named as the navigation names its page, else by the page title, and its link opens that page                      | ✅     |
| APP-PAGES-BACKLINKS-003 | A link from a page to itself, a link to another site and a navigation entry are not listed                                    | ✅     |
| APP-PAGES-BACKLINKS-004 | A link inside a component template a page places is found, also when that template places another one                         | ✅     |
| APP-PAGES-BACKLINKS-005 | A linking page the reader may not open is absent from what she receives, and listed for a reader who may                      | ✅     |
| APP-PAGES-BACKLINKS-006 | A visitor on a public page sees only the public pages that link to it, and no response carries the others                     | ✅     |
| APP-PAGES-BACKLINKS-007 | When no page the reader may open links to this one, nothing is drawn                                                          | ✅     |
| APP-PAGES-BACKLINKS-008 | A page that places no backlinks component draws no list, however many pages link to it                                        | ✅     |
| APP-PAGES-BACKLINKS-009 | On a page with a parameter, only the pages linking to its own address are listed, and a page with a parameter is never listed | ✅     |
| APP-PAGES-BACKLINKS-010 | A link written under a language prefix counts, and the list is drawn in the language of the address                           | ✅     |
| APP-PAGES-BACKLINKS-011 | A link inside a Markdown article of a content directory does not count                                                        | ✅     |
| APP-PAGES-BACKLINKS-012 | After a sign-out on the same browser the earlier reader's entries are gone, and no list is ever stored for another reader     | ✅     |
| APP-PAGES-BACKLINKS-013 | A linking page behind a shared password, or at an address with a wildcard, is never listed                                    | ✅     |
| APP-PAGES-BACKLINKS-014 | A linking page not published in the language of the address is not listed there                                               | ✅     |

### Implementation Notes

- **What counts as a link.** A component the linking page draws (its own components at any depth, every breakpoint's children, and the body of each component template it places, followed through references) whose `props.href`, or own `href` where the component declares one, is an internal path: it starts with a single `/`, carries no `$` reference and no `{…}` placeholder. Its query and fragment are dropped, and it is resolved the way the router resolves a request: the path as written first, then with a declared language prefix removed. A link to another site, and a link to the page itself, do not count.
- **What does not count.** Navigation chrome (sidebar entries, menus, breadcrumbs, command palette rows, the page `layout`), which many pages share; a page whose own address has a parameter or a wildcard, since it has no single address to list; a page that binds a record or a collection (`dataSource`, `collection`) or is drawn from Markdown (`source`, `markdown`, `contentDir`), since whether it is served to a reader depends on a read the list does not make; the Markdown body of an article; a signing page; a page whose `requires` are not met, which is not served.
- **Order and names.** One entry per linking page, in the order of `pages`. An entry is named by the label the app's sidebar gives that page when one does, else by the page's `meta.title` in the reader's language, else by its `name`. Its address is the page's address in the language of the request, and under the mount's base when the app is mounted.
- **Who sees what.** A linking page is listed only when the reader may open it, judged by the same rule its own address applies (its `access`, email domains and the admin bypass included), and only when it is published in the language it would be served to her in (the address's language prefix, else the linking page's own `meta.lang`, else the detected language); its entry is named in that same language. A page behind a shared password is never listed. A page she may not open sends nothing: no entry, no count, no placeholder.
- **The link's own visibility is not judged.** A linking page is listed when the reader may open it, even if the link inside it sits in a component a visibility rule hides from her.
- **Nothing to show draws nothing**: no heading, no empty message, so « nobody links here » and « nobody she may see links here » are indistinguishable.
- **Cost.** The links are read from the config, never from the database: a request judges page access and makes no query. A page that draws the list is not served from the shared page cache (anonymous answers are `public, no-cache` with a validator computed over the body, signed-in answers `private, no-cache`), so it is rendered on every visit.
- **Records are unchanged.** The records that link to a record are still listed in its drawer.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/backlinks.ts`

---

## Regression Tests

| Spec ID                          | Workflow                                                                               | Status |
| -------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-BACKLINKS-REGRESSION` | A page lists the pages that link to it, each reader seeing only the pages she may open | ✅     |

---

## Coverage Summary

| User Story                    | Title                       | Spec Count            | Status   |
| ----------------------------- | --------------------------- | --------------------- | -------- |
| US-PAGES-NAVIGATION-BACKLINKS | Pages That Link to This One | 14                    | Complete |
| **Total**                     |                             | **14 + 1 regression** |          |
