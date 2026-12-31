# Responsive Design

> **Feature Area**: Theming - Breakpoints & Responsive Utilities
> **Schema**: `src/domain/models/app/design/breakpoints.ts`
> **E2E Specs**: `specs/app/theme/breakpoints/`

---

## Overview

Sovrium supports responsive design through configurable breakpoints. Breakpoints define screen size thresholds where layouts can adapt. All theme tokens (spacing, typography, colors) can be customized per breakpoint for optimal display across devices.

---

## US-THEMING-RESPONSIVE-DESIGN: Configure Breakpoints

**As a** developer,
**I want to** configure responsive breakpoints,
**so that** my application adapts to different screen sizes.

### Configuration

```yaml
design:
  breakpoints:
    xs: '0px' # Mobile phones (portrait)
    sm: '640px' # Mobile phones (landscape)
    md: '768px' # Tablets
    lg: '1024px' # Laptops
    xl: '1280px' # Desktops
    2xl: '1536px' # Large screens
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                         | Status |
| -------------------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-THEME-BREAKPOINTS-001        | Standard Tailwind breakpoint values compile to `--breakpoint-*` CSS variables     | ✅     |
| APP-THEME-BREAKPOINTS-002        | Pixel-based breakpoint values render their prefixed utility classes               | ✅     |
| APP-THEME-BREAKPOINTS-003        | Progressive enhancement strategy exposes ascending breakpoints to `matchMedia`    | ✅     |
| APP-THEME-BREAKPOINTS-004        | Lowercase naming convention is accepted for breakpoint keys                       | ✅     |
| APP-THEME-BREAKPOINTS-005        | Custom breakpoint naming (`tablet`, `desktop`, `wide`) renders responsive classes | ✅     |
| APP-THEME-BREAKPOINTS-006        | Theme breakpoints stay consistent across the responsive system                    | ✅     |
| APP-THEME-BREAKPOINTS-007        | Grid renders with a media query at 768px above and below the `md` breakpoint      | ✅     |
| APP-THEME-BREAKPOINTS-008        | Navigation renders a hamburger menu below 1024px and a full menu above            | ✅     |
| APP-THEME-BREAKPOINTS-009        | A section renders with increasing padding across the `md` breakpoint              | ✅     |
| APP-THEME-BREAKPOINTS-REGRESSION | User can complete full breakpoints workflow                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/breakpoints.ts`

---

## Regression Tests

| Spec ID                            | Workflow                                    | Status |
| ---------------------------------- | ------------------------------------------- | ------ |
| `APP-THEME-BREAKPOINTS-REGRESSION` | Developer configures responsive breakpoints | `[x]`  |

---

## Coverage Summary

| User Story              | Title       | Spec Count           | Status   |
| ----------------------- | ----------- | -------------------- | -------- |
| US-THEME-RESPONSIVE-001 | Breakpoints | 9                    | Complete |
| **Total**               |             | **9 + 1 regression** |          |
