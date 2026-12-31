# Icons (Lucide)

> **Feature Area**: Pages - Icon Rendering
> **Schema**: `src/domain/models/app/pages/components/component-types/content/icon.ts`
> **E2E Specs**: `specs/pages/layout/icons.spec.ts`

---

## Overview

Sovrium integrates the [Lucide](https://lucide.dev) open-source icon library to provide a comprehensive, consistent icon system. Icons are rendered as inline SVGs for sharp rendering at any size, accessibility compliance, and full theming support. Icons are used as a component type (`type: 'icon'`) within components and component children, and support sizing, coloring, stroke width customization, Tailwind class styling, and accessibility attributes.

---

## US-PAGES-LAYOUT-ICONS: Icon Component (Lucide)

**As a** developer,
**I want to** render Lucide icons through a unified component type with control over sizing, color, stroke width, accessibility, and template variables,
**so that** I can compose recognizable, accessible iconography across pages and components without bundling custom SVGs.

### Configuration

```yaml
components:
  # Basic icon by name
  - name: status-icon
    type: icon
    props:
      name: check-circle

  # Sized icon
  - name: large-icon
    type: icon
    props:
      name: star
      size: 32

  # Colored icon (explicit + className)
  - name: colored-icon
    type: icon
    props:
      name: heart
      color: '#e11d48'
  - name: themed-icon
    type: icon
    props:
      name: settings
      className: text-primary

  # Stroke width
  - name: bold-arrow
    type: icon
    props:
      name: arrow-right
      strokeWidth: 3

  # Accessibility: decorative (default) vs informative
  - name: decorative-icon
    type: icon
    props:
      name: chevron-right
  - name: status-ok
    type: icon
    props:
      name: check-circle
      ariaLabel: Status OK

  # Composition: icon inside button/link
  - name: icon-button
    type: button
    props:
      className: flex items-center gap-2
    children:
      - type: icon
        props:
          name: download
          size: 16
      - type: text
        element: span
        content: Download

  # Templated icon via $vars
  - name: feature-item
    type: container
    props:
      className: flex items-center gap-3
    children:
      - type: icon
        props:
          name: '$icon'
          color: '$iconColor'
          size: 20
      - type: text
        element: span
        content: '$label'

  # Graceful fallback
  - name: mystery-icon
    type: icon
    props:
      name: nonexistent-icon-name
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                          | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-ICON-001                      | Icon renders as inline SVG with correct Lucide path data                                                           | ✅     |
| APP-ICON-002                      | Icon name maps to the matching Lucide icon                                                                         | ✅     |
| APP-ICON-003                      | Icon has data-testid="icon-{name}" for test selection                                                              | ✅     |
| APP-ICON-004                      | Icon respects size prop for width and height                                                                       | ✅     |
| APP-ICON-005                      | Default size is 24px when size prop is omitted                                                                     | ✅     |
| APP-ICON-006                      | Icon color prop sets the SVG stroke color                                                                          | ✅     |
| APP-ICON-007                      | Icon inherits currentColor when no color prop is specified                                                         | ✅     |
| APP-ICON-008                      | Tailwind color classes applied via className prop work                                                             | ✅     |
| APP-ICON-009                      | strokeWidth prop controls SVG stroke-width attribute                                                               | ✅     |
| APP-ICON-010                      | Default stroke width is 2, lucide's own default, when omitted                                                      | ✅     |
| APP-ICON-011                      | Icon without ariaLabel gets aria-hidden="true"                                                                     | ✅     |
| APP-ICON-012                      | Icon with ariaLabel gets role="img" and aria-label attribute                                                       | ✅     |
| APP-ICON-013                      | Icon renders correctly as child of button component                                                                | ✅     |
| APP-ICON-014                      | Icon renders correctly as child of link component                                                                  | ✅     |
| APP-ICON-015                      | Icon name resolves from $variable in component template                                                            | ✅     |
| APP-ICON-016                      | Icon color resolves from $variable in component template                                                           | ✅     |
| APP-ICON-017                      | Unknown icon name does not crash the page                                                                          | ✅     |
| APP-ICON-018                      | Unknown icon renders a fallback indicator or empty SVG                                                             | ✅     |
| APP-PAGES-LAYOUT-ICONS-REGRESSION | Developer uses icons across all sizing, color, stroke, accessibility, composition, template, and fallback contexts | ✅     |
| APP-ICON-019                      | An icon names itself `icon` on `data-slot` and never shrinks in a row that runs short of room                      | ✅     |

### On the shadcn/ui anatomy

Reference: no shadcn counterpart (shadcn/ui draws its icons with lucide, the same set)

The icon's `<svg>` is named `icon` on `data-slot` (`-019`), keeps `data-testid="icon-{name}"`, and does not shrink when the row it sits in runs short of room, so a long label beside it wraps rather than squeezing the glyph. Its default stroke is lucide's own 2 pixels (`-010`), the weight shadcn/ui's components draw every icon at, so an icon placed on a page matches the icons inside the buttons, menus and inputs around it. An author's `strokeWidth`, `size` and `color` still win (`-009`, `-004`, `-006`).

### Implementation References

- `specs/pages/layout/icons.spec.ts`
- `src/domain/models/app/pages/components/component-types/content/icon.ts`

---

## Coverage Summary

| User Story            | Title                   | Spec Count            | Status   |
| --------------------- | ----------------------- | --------------------- | -------- |
| US-PAGES-LAYOUT-ICONS | Icon Component (Lucide) | 19 + 1 regression     | Complete |
| **Total**             |                         | **19 + 1 regression** |          |
