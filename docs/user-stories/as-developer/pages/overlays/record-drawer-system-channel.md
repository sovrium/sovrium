# Record Drawer System Channel

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/system-detail-source.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-system-channel.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A sheet bound to a system endpoint follows the same controls as the grid it opened from. A grid's system source listens on a channel (`bindTo`) and adds what its publishers hold — a search box, a select, a switch — to its read. A sheet's `dataSource.system` takes the same pair, `bindTo` and `sharedFilter`, so a submission sheet reads its answers while the inbox's Reveal answers switch is on, and only then.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL: Record Drawer System Channel

**As a** developer configuring a sheet over a system endpoint,
**I want to** add the params a channel publishes to the sheet's detail read,
**so that** the sheet shows what the grid beside it shows — the answers an admin chose to reveal — without a second switch.

### Configuration

```yaml
pages:
  - name: inbox
    path: /inbox
    components:
      - type: switch
        props: { id: reveal, aria-label: Reveal answers }
        publishes: { bindTo: inbox-filter, param: reveal }
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/forms/contact/submissions
            rowsKey: items
            bindTo: inbox-filter
            sharedFilter: {}
        columns:
          - { field: status }
        onRowClick: { action: openSheet, component: submission }
      - type: sheet
        id: submission
        canEdit: false
        dataSource:
          system:
            endpoint: /api/admin/forms/contact/submissions/:id
            bindTo: inbox-filter
            sharedFilter: { params: [reveal] }
        recordFields:
          - { name: status, type: single-line-text }
          - { name: body, type: json, renderAs: key-value, label: Answers }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                        | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DRAWER-SYSTEM-CHANNEL-001 | A sheet whose system source names a channel adds the params the channel publishes to its detail read, so with Reveal answers on, the sheet opened on a row shows the answers                                     | ✅     |
| APP-PAGES-DRAWER-SYSTEM-CHANNEL-002 | With nothing published the sheet reads without the param (the answers are absent and the read is not a reveal), and once the param is published, the sheet opened on the same row reads the record again with it | ✅     |
| APP-PAGES-DRAWER-SYSTEM-CHANNEL-003 | A param the channel publishes and `sharedFilter.params` does not name is left out of the sheet's read                                                                                                            | ✅     |
| APP-PAGES-DRAWER-SYSTEM-CHANNEL-004 | When the endpoint refuses the detail read (401, 403 or 404), the sheet asks once and says "This record couldn’t be read." instead of drawing the record's fields over empty values                               | ✅     |
| APP-PAGES-DRAWER-SYSTEM-CHANNEL-005 | A `datetime` field the detail read does not carry is drawn as the empty marker `—`, the one the grid uses, never as `undefined`                                                                                  | ✅     |

### Rules

- **The vocabulary is the rows source's.** `bindTo` names the channel; `sharedFilter.params` names the params taken from it, and an empty `sharedFilter` takes them all. Either key without the other does nothing.
- **Beside `query`, not instead of it.** The channel's params are added to the static `query`, as they are on a grid's read.
- **Read again on change.** When a publisher changes a param the sheet takes, the open sheet reads its record again; nothing changes when a param it does not take changes.
- **The endpoint's own gate still decides.** The sheet sends what the channel holds; whether the endpoint answers it — a reveal refused to a reader who may not see answers — is the endpoint's rule.
- **A refusal is an answer.** A detail read the endpoint refuses — 401, 403 or 404 — is not asked again: asking repeats the same refusal. The sheet then says it could not read the record, in the engine's words and the reader's language, and draws none of its fields, because a field label over an empty value reads as a record that is empty. A read that fails for any other reason may still be retried.
- **A missing value has one look.** A field the record does not carry is drawn as the empty marker `—`, the one the grid uses, whatever its type: a date-time never prints `undefined` or an invalid date.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/system-detail-source.ts` → `SystemDetailSourceSchema.bindTo`, `.sharedFilter` (`SharedFilterBindingSchema` by reference)
- **Rows counterpart**: `src/presentation/islands/hooks/use-shared-filter.ts` → `useSharedFilter`
- **Detail read**: `src/presentation/islands/hooks/use-record-query.ts` → `useRecordQuery`
- **E2E Spec**: `specs/pages/overlays/record-drawer-system-channel.spec.ts`
- **Decision**: DEC-629

## Regression Tests

| Spec ID                                      | Workflow                                                                                                                                  | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DRAWER-SYSTEM-CHANNEL-REGRESSION` | An admin opens a submission, turns on Reveal answers and reads its answers in the open sheet, while the search text stays out of its read | `[x]`  |

---

## Coverage Summary

| User Story                                     | Title                        | Spec Count       | Status   |
| ---------------------------------------------- | ---------------------------- | ---------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL | Record Drawer System Channel | 5 + 1 regression | Complete |
