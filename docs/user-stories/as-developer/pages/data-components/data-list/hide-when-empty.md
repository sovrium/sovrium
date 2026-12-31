# Data List — Draw Nothing When Empty

> **Feature Area**: Pages - List Component (empty state)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/list/list-display.ts` (`ListDisplaySchema.hideWhenEmpty`)
> **E2E Specs**: `specs/pages/data-components/data-list/hide-when-empty.spec.ts`

---

## Overview

A notice that should appear only when a record matches — "your account is not linked to your accounting tool yet" — is written as a `list` filtered on that condition. By default an empty list draws its empty state: the `emptyMessage`, or an empty bordered box when the message is `''`.

`listDisplay.hideWhenEmpty: true` says "show this only if there are rows". An empty list then draws nothing — no message, no box, no visible container — whether the server draws the list (a per-row `children` template) or the browser fetches its rows (an `itemTemplate`). A list with records draws them as usual, and a list without the key keeps its empty state.

The key sits on the list rather than on `visibility` (`visibility: { when: { dataSource: …, hasRecords: true } }`): the condition would name the same binding a second time, beside the list that already reads it, and two bindings for one question drift apart.

---

## US-PAGES-DATA-COMPONENTS-DATA-LIST-HIDE-WHEN-EMPTY: Show a list only when it has rows

**As a** developer,
**I want to** have a list draw nothing at all when its binding returns no record,
**so that** a notice built from a filtered list appears only while the condition it reports holds.

### Configuration

```yaml
pages:
  - name: account
    path: /account
    components:
      - type: list
        dataSource:
          table: integrations
          filter:
            - { field: provider, operator: eq, value: pennylane }
            - { field: status, operator: eq, value: not-linked }
        listDisplay:
          hideWhenEmpty: true
          itemTemplate:
            title: $record.label
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                    | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LIST-HIDE-WHEN-EMPTY-001        | A list whose rows the browser fetches draws nothing when no record matches (no row, no empty message, no loading rows, no visible box) and draws the record once one matches | ✅     |
| APP-LIST-HIDE-WHEN-EMPTY-002        | A list the server draws puts nothing in the page when no record matches, not even an empty box when its empty message is `''`, and draws the record once one matches         | ✅     |
| APP-LIST-HIDE-WHEN-EMPTY-REGRESSION | An account page shows its notice only while a record matches, and a list without the key keeps its empty message                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/list/list-display.ts` (`ListDisplaySchema.hideWhenEmpty`)
- **Island**: `src/presentation/islands/list/list-island.tsx` — the empty branch of `renderRows`, and the host's loading rows, which are drawn before the island knows whether any record matches
- **Server-drawn list**: `src/presentation/render/registry/special-components.tsx` — `renderEmptyBoundList`

---

## Coverage Summary

| User Story                                         | Title                             | Spec Count | Status |
| -------------------------------------------------- | --------------------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-LIST-HIDE-WHEN-EMPTY | Show a list only when it has rows | 3          | `[x]`  |
