# Side Labels and Save Bar

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/form/fields.ts`
> **E2E Specs**: `specs/pages/data-components/data-form/side-labels-and-save-bar.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`labelPlacement: side` and `stickyActions: true` on a `form`.

---

## US-PAGES-DATA-COMPONENTS-DATA-FORM-SIDE-LABELS-AND-SAVE-BAR: Side Labels and Save Bar

**As a** developer building settings and edit forms,
**I want to** have labels beside their controls and a save bar that stays in view with the count of unsaved changes,
**so that** a long settings form scans down one column of labels and saves from wherever the reader is.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                      | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-FORM-SIDE-LABELS-001 | Put each label to the left of its control on a wide screen and above it on a phone                             | ✅     |
| APP-PAGES-DATA-FORM-SAVE-BAR-002    | Keep a save bar in view that counts unsaved changes, enables Save only after a change, and discards on request | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/fields.ts`
- **E2E Spec**: `specs/pages/data-components/data-form/side-labels-and-save-bar.spec.ts`

## Regression Tests

| Spec ID                                      | Workflow                                                                | Status |
| -------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-FORM-SIDE-LABELS-REGRESSION` | A reader edits a long settings-style form and saves from the pinned bar | `[x]`  |

---

## Coverage Summary

| User Story                                                  | Title                    | Spec Count       | Status   |
| ----------------------------------------------------------- | ------------------------ | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-FORM-SIDE-LABELS-AND-SAVE-BAR | Side Labels and Save Bar | 2 + 1 regression | Complete |
