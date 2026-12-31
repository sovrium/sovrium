# Data List — Live Refresh

> **Feature Area**: Pages - List Component (live refresh)
> **Schema**: none: a component bound to a table follows it for every signed-in reader ([removed keys](../../data-loading/removed-keys.md))
> **E2E Specs**: `specs/pages/data-components/data-list/live-refresh.spec.ts`

---

## Overview

A list drawn with `listDisplay.itemTemplate` follows its table for every signed-in reader, with no key: an inbox — a list of conversations beside a thread — shows a new conversation without a reload.

---

## US-PAGES-DATA-COMPONENTS-DATA-LIST-LIVE-REFRESH: Live refresh

**As a** developer building an inbox or a feed,
**I want to** a list drawn with `listDisplay.itemTemplate` to follow its table,
**so that** a new conversation or a new entry appears without the reader reloading the page.

### Configuration

```yaml
type: list
dataSource: { table: conversations }
listDisplay:
  itemTemplate: { title: $record.contact, subtitle: $record.last_message }
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                     | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-LIST-LIVE-REFRESH-001        | A realtime list subscribes to its table and shows a record created elsewhere without a reload | ✅     |
| APP-LIST-LIVE-REFRESH-REGRESSION | An inbox list follows new conversations live, or on its polling interval                      | ✅     |

A list whose rows come from `children` instead of `listDisplay.itemTemplate` is drawn by the server, and is refreshed with the regions the server draws ([row events](../../data-loading/row-events.md)).

### Implementation References

- **Island**: `src/presentation/islands/list/use-list-records.ts` — the page's one connection, through the hooks the grid uses (`src/presentation/islands/hooks/use-realtime-subscription.ts`)
- **Sharing**: one connection per page — see [live-refresh-scope.md](../data-binding/live-refresh-scope.md)
- Decision: DEC-317
