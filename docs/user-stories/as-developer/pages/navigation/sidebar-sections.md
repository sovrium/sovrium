# Sidebar Landmarks and Sections

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` (`SidebarGroupSchema.landmark`, `SidebarGroupSchema.headingLevel`)
> **E2E Specs**: `specs/pages/navigation/sidebar-sections.spec.ts`

---

## Overview

A sidebar group is a navigation landmark named by its own label. That is right when the groups are unrelated — "Overview" and "Settings" are two navigations and a reader cycling landmarks wants to meet both.

It is wrong when several groups are subdivisions of ONE navigation. An app with an "Application" block and a "System" block that are two halves of the same data navigation, plus a "Developers" navigation beside them that is genuinely separate, would meet a screen-reader user with three "navigation"s, each to be entered to learn which is which — and the group labels, which say exactly that, would be announced as ordinary paragraphs that no heading-navigation key can reach.

`landmark` says which named navigation a group belongs to. `headingLevel` turns its label into a real heading rather than a landmark's name. They are two options rather than one because they answer different questions — "which landmark am I in" and "how is my own label announced" — and because a group declaring **neither** must keep rendering exactly as it always has.

### Component Types Covered

| Component | Schema Type | Purpose                                                       |
| --------- | ----------- | ------------------------------------------------------------- |
| Sidebar   | `sidebar`   | Navigation container; its groups may share one named landmark |

---

## US-PAGES-NAVIGATION-SIDEBAR-SECTIONS: Sidebar Landmarks and Sections

**As a** developer,
**I want to** group several sidebar blocks under one named navigation landmark, each announced by a real heading,
**so that** a reader cycling landmarks meets one navigation per navigation, and can jump between its sections by heading.

### Configuration

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        props:
          id: app-sidebar
        groups:
          - label: Application
            landmark: Data
            headingLevel: 2
            items:
              - label: Records
                href: /tables
              - label: Submissions
                href: /forms
          - label: System
            landmark: Data
            headingLevel: 2
            items:
              - label: Users
                href: /users
          - label: Developers
            landmark: Developers
            headingLevel: 2
            items:
              - label: API
                href: /api-docs
          - label: Overview
            items:
              - label: Home
                href: /
```

Three landmarks, not four: `Application` and `System` are sections of `Data`, `Developers` is its own, and `Overview` — declaring neither field — stays the self-named landmark every sidebar group has always been.

`landmark` accepts a `$t:` key, like every other user-facing string, so a landmark's accessible name is translatable without a second mechanism.

`headingLevel` refuses `1`: the page's own title is the `h1`, and a sidebar section is never the top heading of the document it sits beside.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                 | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-SECTIONS-001 | Groups sharing a landmark render as ONE navigation holding all their entries                                                                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-002 | A group with headingLevel announces its label as a real heading                                                                                                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-003 | A group declaring neither renders exactly as it always has                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-004 | Two landmarks stay separate, each holding only its own sections                                                                                                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-005 | headingLevel outside a landmark is refused at boot, naming the group                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-006 | Groups of one landmark split by another are refused at boot                                                                                                                                                                                                               | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-007 | A landmark name a self-landmarked group already answers to is refused at boot                                                                                                                                                                                             | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-008 | `header` draws its components above the first group and `footer` its components below the last, at the foot of the sidebar, neither as an entry                                                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-009 | Groups taller than the screen scroll inside the sidebar between a header and a footer that stay in view, never under the footer, with a fade at the edge while more lies beyond                                                                                           | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-010 | A sidebar in the layout is as tall as the screen and stays in view while the page scrolls, its footer at the foot of the screen however few entries it holds                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-011 | `classes` name the inner panel as a part, `inner`, so its look is set without a selector on the markup, on that panel only                                                                                                                                                | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-012 | On a page whose entry lies below the sidebar's fold, the current entry is scrolled into the sidebar's view on load, wholly above the footer, without scrolling the page. It stays visible above the footer when entries a group fetches after the first draw push it down | ✅     |
| APP-PAGES-SIDEBAR-SECTIONS-013 | A link in the sidebar `footer` to the page being read is marked current like an entry, on a full load and after a client-side swap, and a footer link to another page is not                                                                                              | ✅     |

### Implementation Notes

- **The default is the contract (`-003`).** A group declaring neither field is a landmark with a paragraph label. Promoting every group label to a heading would announce the same words twice — once as the landmark's name, once as the heading.
- **The two decode rules about ORDER exist because the alternative is silent.** Groups sharing a landmark must be adjacent, because the sidebar renders groups in declared order and wrapping a split run would mean reordering a navigation the author wrote deliberately. Two landmarks may not share a name, because a reader cycling them meets "navigation, Data" twice and cannot tell which holds what.
- **Rules live in `src/domain/models/app/pages/sidebar-nav-validation.ts`** (family 5b), not on `SidebarGroupSchema`. A `Schema.check` wraps the node it guards, which re-keys the published property universe the docs gate compares against — the reason `page-binding-validation.ts` states at length and the reason every one of these rules is collected rather than attached.
- **`-005`, `-006` and `-007` are decode rules.**
- **The operator console uses it**: its `navigation "Data"` landmark holds an `Application` and a `System` `h2` section, with a separate `navigation "Developers"` beside it.

### A header and a footer around the groups (APP-PAGES-SIDEBAR-SECTIONS-008)

Reference: shadcn/ui Sidebar

shadcn/ui's Sidebar frames its groups with a SidebarHeader (a workspace switcher, a search) and a SidebarFooter pinned to the bottom (the account). `header` and `footer` are two component arrays on `sidebar`. They are not navigation entries: a button placed there is a button, and the landmarks and sections of this story stay what they are between them.

The regression steps of `-008` are a story block of `APP-PAGES-SIDEBAR-SECTIONS-REGRESSION` (`APP-PAGES-SIDEBAR-SECTIONS-FRAME-REGRESSION`). The slots are read from shadcn's `data-sidebar="header"` and `data-sidebar="footer"`.

A fragment of a page's `components`:

```yaml
- type: sidebar
  header:
    - { type: button, variant: ghost, label: Atelier Dufour workspace }
  groups:
    - label: Workspace
      items:
        - { label: Inbox, href: /inbox }
  footer:
    - { type: button, variant: ghost, label: Account }
```

### A long navigation scrolls between the header and the footer (APP-PAGES-SIDEBAR-SECTIONS-009)

Reference: shadcn/ui Sidebar

In shadcn/ui's Sidebar the header and the footer are pinned and `SidebarContent` between them is the part that scrolls. `-009` boots thirty-six entries on a 640-pixel-high screen and requires three things: the groups overflow their own content region rather than the sidebar; scrolling to the last entry puts it in view above the footer, with the header and the footer still in view; and while the region overflows, its edge fades out. The fade's drawing is the recipe's choice — a mask on the region, or a gradient drawn over it; the control is the short sidebar of `-008`, which overflows nothing and draws no fade.

### The sidebar holds the screen (APP-PAGES-SIDEBAR-SECTIONS-010, -011)

In the layout, a sidebar is as tall as the screen and sticks to the top of it while the page scrolls, as shadcn/ui's Sidebar does, so the footer is always at the foot of the screen, however short the navigation. The panel holding the header, the groups and the footer is a part, `inner`, so `classes.parts.inner` styles it without a selector on the markup (`[&_[data-slot=sidebar-inner]]`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` → `SidebarGroupSchema.landmark`, `SidebarGroupSchema.headingLevel`
- **Validation**: `src/domain/models/app/pages/sidebar-nav-validation.ts`
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx`

---

## Regression Tests

| Spec ID                                       | Workflow                                                                                   | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-SIDEBAR-SECTIONS-REGRESSION`       | A sidebar subdivides one navigation into headed sections while plain groups keep their own | `[ ]`  |
| `APP-PAGES-SIDEBAR-SECTIONS-FRAME-REGRESSION` | A member switches workspace from the sidebar header and opens her account from its footer  | `[ ]`  |

---

## Coverage Summary

| User Story                           | Title                          | Spec Count            | Status   |
| ------------------------------------ | ------------------------------ | --------------------- | -------- |
| US-PAGES-NAVIGATION-SIDEBAR-SECTIONS | Sidebar Landmarks and Sections | 13                    | Complete |
| **Total**                            |                                | **13 + 2 regression** |          |
