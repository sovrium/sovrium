# Relative Time: rounding a future instant

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned; no spec yet.

---

## Context

**The need.** An action scheduled seven days ahead shows its date with `format: 'relative-time'`. The moment it is scheduled, the cell reads "in 6 days". Nothing is wrong with the date; the reader is told one day less than she was promised.

**What exists.**

- `relative-time` phrases an instant in the largest whole unit — days, else hours, else minutes — through `Intl.RelativeTimeFormat` in the page language (`table/columns.ts`).
- The count is **truncated toward zero in both directions** (`src/domain/kernel/time/relative-offset.ts`, `Math.floor` of the magnitude). Its stated reason is about the past: an event 5 minutes 50 seconds old reads "5 minutes ago", never rounded up to a time that has not passed.
- A deadline scheduled for exactly seven days is 6 days 23 hours 59 minutes away a second later, so it reads "in 6 days" for its whole first day.
- The same function phrases an invitation's deadline (`invitation-vars-service.ts`), so the wording applies to both surfaces, which is the point of sharing it.

**The options.**

| Option                                                                         | Future wording                 | Example: 6 d 23 h ahead | Example: 1 d 14 h ahead | What it costs                                                    |
| ------------------------------------------------------------------------------ | ------------------------------ | ----------------------- | ----------------------- | ---------------------------------------------------------------- |
| A. Keep truncation                                                             | rounds down                    | "in 6 days"             | "in 1 day"              | the reader is under-told by up to one unit; never over-told      |
| B. Round to nearest in the future, truncate in the past                        | rounds half up                 | "in 7 days"             | "in 2 days"             | over-tells by up to half a unit (10 hours in the second example) |
| C. Round up in the future                                                      | rounds up                      | "in 7 days"             | "in 2 days"             | over-tells by up to one unit, a full day above a day             |
| D. Truncate, but say "in 7 days" for a count within one minute of a whole unit | rounds down except at the edge | "in 7 days"             | "in 1 day"              | a special case that only fixes the freshly scheduled instant     |

The past keeps truncation in every option: its reason holds.

**Recommendation.** B. Under a day the unit is hours, so the largest over-statement on a near deadline is thirty minutes; above a day, "in 2 days" for 38 hours is how people speak, and the exact date is one hover away.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME-ROUNDING: A future instant reads as the time a person would say

**As a** developer showing deadlines and scheduled actions with `relative-time`,
**I want to** have a future instant phrased the way a person would say it, while past instants keep never claiming more time than has passed,
**so that** an action scheduled for seven days reads "in 7 days" when it is scheduled, not "in 6 days".

### Acceptance Criteria

| Spec ID   | Criterion                                                                                         | Status |
| --------- | ------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | An instant scheduled exactly seven days ahead reads "in 7 days" when the page is rendered at once | [ ]    |
| _planned_ | A future instant is phrased by the ruled option, in English and in French                         | [ ]    |
| _planned_ | A past instant 5 minutes 50 seconds ago still reads "5 minutes ago"                               | [ ]    |
| _planned_ | An invitation's deadline and a `relative-time` cell for the same instant read the same            | [ ]    |

### Implementation References

- **The one counting function**: `src/domain/kernel/time/relative-offset.ts` (`relativeOffset`)
- **Its readers**: `src/domain/models/app/tables/cell-value-format.ts`, `src/domain/models/app/pages/invitation-vars-service.ts`
- **Column format vocabulary**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`relative-time`)
- **Existing criteria**: `APP-PAGES-DATATABLE-RELATIVE-TIME-*` in `docs/user-stories/as-developer/pages/data-components/data-table.md`
