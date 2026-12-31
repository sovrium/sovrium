# Data Kanban — Locked Cards

> **Feature Area**: Pages - Kanban Component (table business rules)
> **Schema**: `src/domain/models/app/tables/rules.ts` (`TableRulesSchema`); the board reads the record's `_locks` block (`src/domain/models/api/tables/record-blocks.ts`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/locked-cards.spec.ts`

---

## Overview

A board moves a card by writing its lane field. When the table's rules keep that field from changing on a record, or allow it to move only to some lanes, the board says so before the drag rather than after a refused write.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LOCKED-CARDS: Drag only the cards a rule lets move

**As a** developer,
**I want to** have a board refuse the drags its table's rules would refuse,
**so that** a person never drops a validated invoice into a lane it may not reach and then watches it jump back without a reason.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                   | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-KANBAN-LOCKS-001        | A board does not let a card be dragged when a lock rule keeps its lane field from changing                                  | ✅     |
| APP-KANBAN-LOCKS-002        | A card dropped on a lane its transition rule does not allow goes back to its lane, with the rule's message                  | ✅     |
| APP-KANBAN-LOCKS-003        | After the server refuses a drop, the card shows the lane its record holds in the database, not the lane the board last drew | ✅     |
| APP-KANBAN-LOCKS-REGRESSION | A billing clerk moves a draft invoice to validated and cannot drag a paid one                                               | ✅     |

### A refused drop on a stale board (`-003`)

A card may be dropped after its record has moved in the database since the board was drawn. When the server refuses the write, the board reads the record again (or applies what the server answers) and draws the card in the lane the record holds, with the locks that record now carries.

### Implementation References

- **Rules schema**: `src/domain/models/app/tables/rules.ts`
- **Read hint**: `src/domain/models/api/tables/record-blocks.ts` (`recordLocksSchema`)
- **Decision**: DEC-1045 in `docs/user-stories/decisions.md`
