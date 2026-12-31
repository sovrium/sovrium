# Data Calendar — Day Cell Height

> **Feature Area**: Pages - Calendar Component (month grid)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (`dayMinHeight`)
> **E2E Specs**: `specs/pages/data-components/data-calendar/day-min-height.spec.ts`

---

## Overview

A month view sizes its day cells to its busiest day, so without a floor a quiet month collapses into a strip. `dayMinHeight` is the floor, per breakpoint, in `px` or `rem`.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MIN-HEIGHT: Set a day cell floor

**As a** developer,
**I want to** set the least height of a month view's day cells, per breakpoint,
**so that** a quiet month still reads as a grid.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                       | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-DAY-HEIGHT-001        | An empty day cell is at least as tall as the floor declared for the breakpoint the screen is at | ✅     |
| APP-CALENDAR-DAY-HEIGHT-REGRESSION | An editorial month keeps a taller day floor on a desktop than on a tablet                       | ✅     |

### Template example

```yaml
components:
  - name: editorial-month
    type: event-calendar
    dateField: publish_on
    defaultView: month
    dayMinHeight: { mobile: 10rem, lg: 14rem }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (`dayMinHeight`), `src/domain/models/app/pages/components/responsive.ts` (`responsiveValue`)
- **Island**: `src/presentation/islands/calendar/`
