# Sidebar Drawer

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` (`sidebarFields.drawer`, `SidebarDrawerSchema`)
> **E2E Specs**: `specs/pages/navigation/sidebar-drawer.spec.ts`

---

## Overview

On a phone, a sidebar of any width costs the reader the page it sits beside. The icon rail (`rail`) keeps the navigation in the layout and gives most of the column back, which is the right trade on a laptop and the wrong one at 390 pixels, where there is no column to give.

`drawer` is the option for a phone. Below a named breakpoint the sidebar leaves the layout and one menu button takes its place. Pressing it opens the same groups as a modal panel over the page; Escape, the backdrop, or following an entry closes it and hands focus back to the button. At the breakpoint and above, the sidebar renders inline exactly as it does without the key.

The documentation layout gets the same drawer below `lg`, with no configuration: its sidebar is built from the content directory and has no schema of its own.

### Component Types Covered

| Component        | Schema Type | Purpose                                                            |
| ---------------- | ----------- | ------------------------------------------------------------------ |
| Sidebar          | `sidebar`   | The app navigation that folds into a drawer on a narrow screen     |
| Docs sidebar nav | (none)      | The content-directory navigation of a `markdown.layout: docs` page |

---

## US-PAGES-NAVIGATION-SIDEBAR-DRAWER: Sidebar Drawer

**As a** developer building an app people open on their phone,
**I want to** have my sidebar fold into a drawer behind a menu button below a breakpoint,
**so that** a reader on a narrow screen gets the whole width for the page and can still reach every entry of the navigation.

### Configuration

```yaml
pages:
  - name: directory
    path: /directory
    components:
      - type: sidebar
        drawer:
          below: md
          label: Intranet menu
        groups:
          - label: Team
            items:
              - { label: Directory, href: /directory, icon: users }
              - { label: Announcements, href: /announcements, icon: megaphone }
          - label: Resources
            items:
              - { label: Handbook, href: /handbook, icon: book-open }
              - { label: IT requests, href: /it-requests, icon: laptop }
```

### Behaviour

- **Below the breakpoint** the sidebar is not drawn in the layout. A menu button takes its place: its accessible name is `drawer.label` (a `$t:` key is accepted), "Menu" when omitted; it carries `aria-expanded` and `aria-controls` naming the drawer.
- **Opening** shows the drawer as a modal dialog holding every group and entry the inline sidebar holds, in the same order. Focus moves into the drawer, the button reports `aria-expanded="true"`, and the page behind does not scroll.
- **Closing** — by Escape, by a click on the backdrop, or by following an entry — hides the drawer, returns `aria-expanded="false"`, and puts focus back on the menu button. Following an entry that stays on the same document (a `#fragment` on the current page) closes the drawer too, since no page load will do it.
- **With in-page navigation**: the two compose. A swapped-in page keeps the sidebar folded behind its menu button exactly as a loaded one does, on every swap — the fallback that unfolds the sidebar for a reader without JavaScript never applies to a reader who has it.
- **At the breakpoint and above** the sidebar renders inline exactly as it does without the key, and no menu button is drawn.
- **With `rail`**: the two compose. `rail: { below: xl }` with `drawer: { below: md }` gives a full sidebar on a desktop, a rail on a laptop and a drawer on a phone. A drawer whose breakpoint is at or above the rail's would own every width the rail was declared for, so `sovrium validate` refuses that pairing, naming the page and both keys. `mobile` is refused as a breakpoint, as it is for `rail`: "below the base" is the empty range.
- **The docs layout** (`markdown.layout: docs`) folds its collection navigation into the same drawer below `lg`, unconditionally. Its menu button reads "Menu" in the docs chrome's label set. That half is an acceptance criterion of the collection navigation story (`US-PAGES-LAYOUT-MARKDOWN-PAGES-007`, `APP-PAGES-MARKDOWN-159`), whose specs own the docs layout.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                               | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-DRAWER-001 | Below the drawer breakpoint the sidebar leaves the layout and a collapsed menu button naming the drawer takes its place                                                                                                                 | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-002 | The menu button opens the drawer as a modal dialog holding every sidebar group, with focus inside and the page behind held still                                                                                                        | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-003 | Escape or a click on the backdrop closes the drawer and focus returns to the menu button                                                                                                                                                | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-004 | Following an entry from the drawer navigates and leaves the drawer closed, including an entry on the same page                                                                                                                          | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-005 | At and above the breakpoint the sidebar renders inline and no menu button is drawn, while the same sidebar folds at a phone width                                                                                                       | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-006 | Validation refuses a drawer whose breakpoint is not narrower than the rail declared beside it, naming the page and both keys                                                                                                            | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-007 | A sidebar declaring a drawer stays folded behind its menu button after every swapped page, below the breakpoint                                                                                                                         | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-008 | The menu button that opens the drawer names its part as shadcn/ui's sidebar trigger does                                                                                                                                                | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-009 | Two sidebars folding into a phone drawer on one page keep both menu buttons visible, apart and uncovered, each opening its own drawer                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-010 | The open drawer carries a close button in its header, named in the page language ("Close menu", « Fermer le menu »), that closes it and returns focus to the menu button                                                                | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-011 | A sidebar footer drawn in the drawer is set apart from the entries above it by a separator                                                                                                                                              | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-012 | A `dropdown-menu` or a `popover` opened from the sidebar footer while the sidebar is in its drawer opens above the drawer, and its items can be chosen                                                                                  | ✅     |
| APP-PAGES-SIDEBAR-DRAWER-013 | On a sidebar that folds, `drawer.showLabel` draws the phone menu button's name beside its icon, at a readable size, and the button still opens the drawer; without it the button shows its icon alone, its name kept for screen readers | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Sidebar

The menu button that opens the drawer is shadcn/ui's sidebar trigger, named `sidebar-trigger` on `data-slot` (`-008`). It keeps its accessible name, `aria-expanded` and `aria-controls`; the drawer it opens holds the same groups, drawn with the same parts as the inline sidebar (`US-PAGES-NAVIGATION-SIDEBAR-GROUPS`). In shadcn/ui the trigger also collapses a desktop sidebar; that use is the `trigger` key (`APP-PAGES-SIDEBAR-COLLAPSE-001`).

On a sidebar that folds (`collapsible: icon` or `offcanvas`), that button is drawn as shadcn/ui's icon-only `SidebarTrigger`, its name kept for screen readers. `drawer.showLabel: true` draws the name beside the icon (`-013`): below the breakpoint the button is the reader's only way to the navigation, and a word reads where an icon has to be known. The word is the accessible name, so the two cannot drift apart. A sidebar that does not fold already draws the word.

### A way out that is not a gesture, and a footer set apart (`-010`, `-011`)

Reference: shadcn/ui Sheet

shadcn/ui's Sheet carries a close button in its corner. On a phone the backdrop is a sliver beside the panel, and a reader who does not know Escape exists needs a way out she can see. The drawer therefore draws a close button at its top, above the first group, named "Close menu" — « Fermer le menu » on a French page, an engine string (`sidebar.drawerClose`) an author may rename under the `sovrium.` prefix like any other — which closes the drawer the way Escape does and hands focus back to the menu button (`-010`).

A sidebar `footer` (the reader's account, typically) is drawn at the foot of the drawer as it is at the foot of the inline sidebar, set apart from the last entry by the separator shadcn/ui draws between the content and the footer (`-011`).

### A menu in the footer of the drawer (`-012`)

The drawer is a modal `dialog`, drawn in the top layer, and everything outside it is inert while it is open. A popup opened from inside a modal (the sidebar drawer, a sheet, a dialog) is drawn inside that modal's top layer, which is how shadcn/ui's `sidebar-07` keeps its account menu usable on a phone. A `dropdown-menu` or a `popover` in the sidebar footer therefore opens above the drawer.

### Implementation Notes

- **Every assertion is behaviour a reader can observe**: roles (`button`, `dialog`, `link`), `aria-expanded` / `aria-controls`, where focus is, the viewport, `window.scrollY`. Nothing here reads a class name, so a restyle cannot redden it and a stylesheet that merely looks right cannot green it.
- **"No visible sidebar" is measured as "no entry is exposed to the accessibility tree"**: a role query ignores an element hidden by `display: none` or `visibility: hidden`, and the inline sidebar, the closed drawer and a `hidden md:block` wrapper all qualify.
- **`-004` has a same-document half on purpose.** A link to another page closes the drawer by reloading the document, so on its own it would pass for a drawer that never closes itself. The entry pointing at a `#fragment` of the current page is the one that tests the close.
- **`-005` carries its own vacuity guard**: the same boot is re-read at a phone width, so "no menu button at 1280" is a difference between two widths rather than a button that never renders.
- **`-006` is a boot-time rule, not a schema check.** It lives with the other sidebar rules in `sidebar-nav-validation.ts` (the reason is stated at the top of that module: a `Schema.check` on the sidebar node would stop it being addressed by its own identifier). The unknown-breakpoint half is already refused by the schema and is asserted as the control.
- **`-007` reads the drawer after a SWAP, not a load.** The drawer frame carries a no-script fallback stylesheet that unfolds the sidebar; a swapped region parsed with scripting disabled would bring that stylesheet to life. The spec plants a window marker to prove each navigation was a swap, then requires the menu button and no inline entry after two consecutive swaps at 700 pixels.
- **The drawer is an island**: an off-canvas modal with a focus trap and a scroll lock.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts` → `SidebarDrawerSchema`, `sidebarFields.drawer`
- **Boot rule**: `src/domain/models/app/pages/sidebar-nav-validation.ts`
- **Recipes**: `src/presentation/design/sidebar-default-classes.ts` (the rail's breakpoint-keyed recipes are the precedent)
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx`, wired from `src/presentation/render/page/render-page.tsx`
- **Docs nav**: `src/presentation/render/markdown/docs-sidebar-nav.tsx`, labels in `src/presentation/render/markdown/docs-chrome-labels.ts`
- **Manual**: `src/domain/models/app/pages/components/component-types/layout/sidebar-navigation.docs.md`

### Inspiration

- Material Design's modal navigation drawer and Apple's sidebar-to-menu collapse on compact size classes both fold the same navigation behind one control rather than inventing a second one.
- The WAI-ARIA Authoring Practices "Dialog (Modal)" pattern supplies the focus contract: focus moves in on open, stays trapped while open, and returns to the invoking control on close.

---

## Regression Tests

| Spec ID                                 | Workflow                                                                                             | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SIDEBAR-DRAWER-REGRESSION`   | A reader on a phone opens the sidebar drawer, closes it three ways, and a desktop is unchanged       | `[x]`  |
| `APP-PAGES-SIDEBAR-DRAWER-REGRESSION-2` | A reader on a narrow screen moves through swapped pages from the drawer and the sidebar stays folded | `[ ]`  |

---

## Coverage Summary

| User Story                         | Title          | Spec Count            | Status   |
| ---------------------------------- | -------------- | --------------------- | -------- |
| US-PAGES-NAVIGATION-SIDEBAR-DRAWER | Sidebar Drawer | 13                    | Complete |
| **Total**                          |                | **13 + 2 regression** |          |
