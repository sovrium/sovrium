# Path-Derived Breadcrumb

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts` (`derive`, `labels`, `home`, `unlinked`)
> **E2E Specs**: `specs/pages/navigation/`

---

## Overview

`breadcrumbItems` enumerates a trail. At scale that restates, page after page, a hierarchy the page's `path` already states — and a `:param` route cannot state it at all, because the last crumb differs per URL.

`derive: path` reads the request path instead: one crumb per segment, each linking to its own prefix, the last marked as the current page (`aria-current="page"`, no link) per the WAI-ARIA breadcrumb pattern the enumerated form already follows.

`labels` relabels segments, because a URL segment is a slug and `data-tables` reads badly in page chrome. A value may be a `$t:` key, so a derived trail stays translatable; a segment with no entry falls back to itself, which keeps the map optional rather than exhaustive.

The two forms are mutually exclusive. The enumerated one is covered by `US-PAGES-NAVIGATION-001`.

### Component Types Covered

| Component  | Schema Type  | Purpose                                          |
| ---------- | ------------ | ------------------------------------------------ |
| Breadcrumb | `breadcrumb` | Trail of hierarchical links, authored or derived |

---

## US-PAGES-NAVIGATION-BREADCRUMB-DERIVED: Path-Derived Breadcrumb

**As a** developer,
**I want to** have a breadcrumb derive its trail from the request path, with an optional per-segment label map,
**so that** a dynamic route gets a correct trail per URL and I do not restate a hierarchy the page's `path` already expresses.

### Configuration

```yaml
pages:
  - name: table-detail
    path: /data/tables/:table
    components:
      - type: breadcrumb
        props:
          id: page-breadcrumb
        derive: path
        separator: /
        labels:
          data: Data
          tables: Tables
```

At `/data/tables/customers` this renders Data › Tables › customers, with `Data` linking to `/data`, `Tables` to `/data/tables`, and `customers` marked as the current page. The unlabelled `customers` segment falls back to itself.

A derived trail starts at the FIRST segment, so it offers no way back to the root — the one destination every trail should have. `home` prepends that crumb once:

```yaml
components:
  - type: breadcrumb
    derive: path
    home:
      label: $app.label
    labels:
      data: Data
```

Its label accepts a `$t:` key and `$app.label`, which is what lets one page print the name of the app SERVING it rather than a constant baked at config time. Its href is deliberately **not** authorable: the root of an app served under a base path is that base, which the config cannot know and the renderer resolves per request.

Every derived ancestor links to its own path prefix, and not every prefix is a page. A run page at
`/automations/runs/:id` has nothing at `/automations/runs`, so its middle crumb would link to a 404. `unlinked` names the segments to keep as plain text:

```yaml
components:
  - type: breadcrumb
    derive: path
    labels:
      automations: Automations
      runs: Run
    unlinked: [runs]
```

At `/automations/runs/42` this renders Automations › Run › 42, with `Automations` linking to
`/automations`, `Run` as text with no link, and `42` as the current page. The segment stays in the
trail because it still tells the reader where they are; only the dead link goes. `labels` still
applies to it, and like `labels`, `unlinked` requires `derive` — an enumerated trail omits `href` on
the item instead.

A catch-all segment (`:path*`) captures a whole remainder of the URL — often a file's relative path —
and that remainder is data, not hierarchy. Everything it captures is therefore ONE crumb, labelled
with its last segment and marked as the current page:

```yaml
pages:
  - name: template-preview
    path: /templates/:path*
    components:
      - type: breadcrumb
        derive: path
        labels:
          templates: Templates
```

At `/templates/templates/invoice.html` this renders Templates › invoice.html. The asset's folder
`templates/` gets no crumb of its own, so it neither borrows the page label `Templates` nor links to
`/templates/templates`, which is a folder rather than a page. `labels` and `unlinked` apply to the
static segments before the catch-all, never to what it captured.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                      | Status |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DERIVED-CRUMB-001 | `derive: path` builds one crumb per segment, the last marked as the current page                               | ✅     |
| APP-PAGES-DERIVED-CRUMB-002 | Each ancestor crumb links to its own path prefix                                                               | ✅     |
| APP-PAGES-DERIVED-CRUMB-003 | The trail follows the URL, so a dynamic segment changes the last crumb                                         | ✅     |
| APP-PAGES-DERIVED-CRUMB-004 | Declaring both `breadcrumbItems` and `derive` is refused at boot                                               | ✅     |
| APP-PAGES-DERIVED-CRUMB-005 | A home crumb leads the derived trail and links the app root                                                    | ✅     |
| APP-PAGES-DERIVED-CRUMB-006 | A home crumb on an enumerated trail is refused at boot                                                         | ✅     |
| APP-PAGES-DERIVED-CRUMB-007 | A segment named in `unlinked` renders as plain text with its label, while the other ancestors keep their links | ✅     |
| APP-PAGES-DERIVED-CRUMB-008 | `unlinked` on an enumerated trail is refused at boot                                                           | ✅     |
| APP-PAGES-DERIVED-CRUMB-009 | Everything a catch-all segment captures is one crumb, and no crumb links to a page that does not exist         | ✅     |

### Implementation Notes

- `-004`, `-006` and `-008` are decode-time guarantees.
- **The catch-all (`-009`)**: the resolver passes the page's declared `path` to `buildDerivedCrumbs`, and the segments at and after a trailing `:name*` collapse into one current crumb labelled with the last captured segment; `labels` and `unlinked` apply only to the static segments before it. The file regression carries it as a step.
- One renderer draws both forms: `nav[aria-label="Breadcrumb"]`, an ordered list and `aria-current="page"` on the last crumb. `derive` changes that renderer's input, not the component type.
- **A derived trail is drawn with the same shadcn/ui anatomy as an enumerated one** (Reference: shadcn/ui Breadcrumb; criterion `APP-PAGES-NAVCOMP-BREADCRUMB-008` in `US-PAGES-NAVIGATION-001`): `breadcrumb`, `breadcrumb-list`, `breadcrumb-item`, `breadcrumb-link` on each linked ancestor, `breadcrumb-page` on the current crumb and `breadcrumb-separator` between them, since both shapes go through one renderer. A segment named in `unlinked` is a `breadcrumb-item` holding its label as plain text: it is neither a link nor the current page, so it takes neither of those two names (shadcn/ui has no part for it).
- `labels` without `derive` is a decode error: the map relabels DERIVED segments and has nothing to act on in an enumerated trail.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **Renderer**: `src/presentation/render/registry/navigation-components.tsx` → `renderBreadcrumb`

---

## Regression Tests

| Spec ID                                | Workflow                                                                                            | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DERIVED-CRUMB-REGRESSION`   | A derived trail follows the URL, links its ancestors, and refuses to coexist with an enumerated one | ✅     |
| `APP-PAGES-DERIVED-CRUMB-REGRESSION-2` | A derived trail keeps a segment with no page as text, and refuses `unlinked` without `derive`       | ✅     |

---

## Coverage Summary

| User Story                             | Title                   | Spec Count            | Status   |
| -------------------------------------- | ----------------------- | --------------------- | -------- |
| US-PAGES-NAVIGATION-BREADCRUMB-DERIVED | Path-Derived Breadcrumb | 9                     | Complete |
| **Total**                              |                         | **9 + 2 regressions** |          |
