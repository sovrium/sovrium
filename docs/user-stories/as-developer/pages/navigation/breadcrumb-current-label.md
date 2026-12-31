# Breadcrumb Current Label

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts`
> **E2E Specs**: `specs/pages/navigation/breadcrumb-current-label.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`currentLabel` names the current crumb and accepts `$record.<field>`, on a derived trail and on an enumerated one alike. Placed by reference — as every library block is — the trail resolves the record exactly as inline.

---

## US-PAGES-NAVIGATION-BREADCRUMB-CURRENT-LABEL: Breadcrumb Current Label

**As a** developer building record pages,
**I want to** have the last crumb of a trail — derived or enumerated — name the record, inline or inside a block placed by reference,
**so that** a reader on `/orders/42` reads where she is by the order`s name, not its id.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                               | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-BREADCRUMB-CURRENT-LABEL-001 | End a derived trail with the record’s own name, marked as the current page                                              | ✅     |
| APP-PAGES-BREADCRUMB-CURRENT-LABEL-002 | Name the record the same way when the breadcrumb is placed by reference inside a block                                  | ✅     |
| APP-PAGES-BREADCRUMB-CURRENT-LABEL-003 | End an enumerated trail, written without `derive`, with `currentLabel` as the current crumb after its `breadcrumbItems` | ✅     |

### Without `derive` (`-003`)

`currentLabel` ends an enumerated trail too: drawn after the `breadcrumbItems` as the current crumb, unlinked, and the crumb before it is a link. A trail with no `breadcrumbItems` at all is the current crumb alone. Pointers: `derived-breadcrumb-resolver.ts`, `breadcrumb-component.tsx`.

### On the shadcn/ui anatomy

Reference: shadcn/ui Breadcrumb

The record's name is the trail's current crumb, so it is drawn as shadcn/ui's `breadcrumb-page`, carrying `aria-current="page"`, inline and inside a referenced block alike. The anatomy of the whole trail is `APP-PAGES-NAVCOMP-BREADCRUMB-008` in `US-PAGES-NAVIGATION-001`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts`
- **E2E Spec**: `specs/pages/navigation/breadcrumb-current-label.spec.ts`

## Regression Tests

| Spec ID                                         | Workflow                                                          | Status |
| ----------------------------------------------- | ----------------------------------------------------------------- | ------ |
| `APP-PAGES-BREADCRUMB-CURRENT-LABEL-REGRESSION` | A reader on a record page sees where she is, inline or in a block | `[x]`  |

---

## Coverage Summary

| User Story                                   | Title                    | Spec Count       | Status   |
| -------------------------------------------- | ------------------------ | ---------------- | -------- |
| US-PAGES-NAVIGATION-BREADCRUMB-CURRENT-LABEL | Breadcrumb Current Label | 3 + 1 regression | Complete |
