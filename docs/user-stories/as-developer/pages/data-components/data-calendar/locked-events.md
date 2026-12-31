# Data Calendar — Locked Events

> **Feature Area**: Pages - Calendar Component (table business rules)
> **Schema**: `src/domain/models/app/tables/rules.ts` (`TableRulesSchema`); the calendar reads the record's `_locks` block (`src/domain/models/api/tables/record-blocks.ts`)
> **E2E Specs**: `specs/pages/data-components/data-calendar/locked-events.spec.ts`

---

## Overview

A calendar moves an event by writing its date field. When the table's rules keep that field from changing on a record, the event cannot be dragged, and a move a rule refuses goes back with the rule's message.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-LOCKED-EVENTS: Move only the events a rule lets move

**As a** developer,
**I want to** have a calendar refuse the moves its table's rules would refuse,
**so that** a confirmed booking is not dragged to another day and silently put back.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                  | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-LOCKS-001        | A calendar does not let an event be moved when a lock rule keeps its date field from changing, and a move a rule refuses goes back with the rule's message | ✅     |
| APP-CALENDAR-LOCKS-REGRESSION | A planner reschedules a tentative booking and cannot drag a confirmed one                                                                                  | ✅     |

### Implementation References

- **Rules schema**: `src/domain/models/app/tables/rules.ts`
- **Read hint**: `src/domain/models/api/tables/record-blocks.ts` (`recordLocksSchema`)
- **Decision**: DEC-1045 in `docs/user-stories/decisions.md`
