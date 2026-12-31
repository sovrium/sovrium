# Split Button / Dropdown Button

> **Feature Area**: Pages - Navigation Components
> **Schema**: Composition pattern using `button-group` + `dropdown-menu`
> **E2E Specs**: `specs/pages/navigation/`

---

## Overview

A split button is a composite UI pattern that combines a primary action button with a dropdown menu for secondary actions. In Sovrium, this is achieved through composition: a `button-group` container wrapping a `button` (primary action) and a `dropdown-menu` (secondary actions). This pattern avoids creating a monolithic component and instead leverages existing primitives, keeping the schema composable and consistent with Sovrium's configuration-driven philosophy.

### Component Types Covered

| Component     | Schema Type     | Purpose                                          |
| ------------- | --------------- | ------------------------------------------------ |
| Button Group  | `button-group`  | Container that groups button + dropdown together |
| Button        | `button`        | Primary action trigger                           |
| Dropdown Menu | `dropdown-menu` | Secondary actions revealed on toggle             |

---

## US-PAGES-NAVIGATION-SPLIT-BUTTON: Split Button Composition

**As a** developer,
**I want to** compose a split button from a button-group containing a button and a dropdown-menu,
**so that** users see a primary action alongside secondary options in a single cohesive control.

### Configuration

```yaml
pages:
  - name: tasks
    path: /tasks
    components:
      - type: button-group
        props:
          id: save-split-button
          className: inline-flex
        children:
          - type: button
            props:
              id: save-primary
              aria-label: Save task
            content: Save
            variant: primary

          - type: dropdown-menu
            props:
              id: save-options
              aria-label: More save options
            triggerLabel: More
            menuItems:
              - label: Save as Draft
                icon: file-text
              - label: Save and Close
                icon: check-circle
              - label: Save as Template
                icon: copy
```

### Acceptance Criteria

| Spec ID                | Criterion                                                            | Status |
| ---------------------- | -------------------------------------------------------------------- | ------ |
| APP-PAGES-SPLITBTN-001 | `button-group` + `dropdown-menu` renders a split button pattern      | ✅     |
| APP-PAGES-SPLITBTN-002 | Primary button triggers its own action independently of the dropdown | ✅     |
| APP-PAGES-SPLITBTN-003 | Keyboard navigation works across both button and dropdown trigger    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `button-group`, `button`, `dropdown-menu`
- **Pattern**: Composition of existing primitives rather than a dedicated split-button type

---

## Regression Tests

| Spec ID                         | Workflow                                      | Status |
| ------------------------------- | --------------------------------------------- | ------ |
| `APP-PAGES-SPLITBTN-REGRESSION` | Split button composes and functions correctly | `[ ]`  |

---

## Coverage Summary

| User Story                       | Title                    | Spec Count           | Status   |
| -------------------------------- | ------------------------ | -------------------- | -------- |
| US-PAGES-NAVIGATION-SPLIT-BUTTON | Split Button Composition | 3                    | Complete |
| **Total**                        |                          | **3 + 1 regression** |          |
