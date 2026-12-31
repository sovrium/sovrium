# Data Calendar — Event Chip Tooltip

> **Feature Area**: Pages - Calendar Component (event chips)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (`labelField`)
> **E2E Specs**: `specs/pages/data-components/data-calendar/event-chip-tooltip.spec.ts`

---

## Overview

Where a month calendar's day cells are narrow — a calendar set in the first of two columns, read on a 768px tablet — a timed event's chip has room for its time and little else, so its title is cut down to nothing. The time stays readable, but a sighted reader no longer knows which event it is. Every chip therefore names its event in full as the tooltip a browser shows on hover, whatever its width, while the text inside the chip — what a screen reader announces — is unchanged.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-EVENT-CHIP-TOOLTIP: Name every event on hover

**As a** developer,
**I want to** have every event chip of a calendar carry its event's whole title as a tooltip,
**so that** a reader still knows which event a chip is when the chip is too narrow to show its title.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                    | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-CHIP-TOOLTIP-001        | Every event chip carries its event's whole title as its `title` attribute, the tooltip a browser shows on hover, on a month calendar too narrow to show the title (the first of two columns on a 768px tablet) as on one wide enough, while the chip's own text is unchanged | ✅     |
| APP-CALENDAR-CHIP-TOOLTIP-002        | A `labelField` naming a relationship labels each chip, and its tooltip, with the linked record's name, never the id the column stores                                                                                                                                        | ✅     |
| APP-CALENDAR-CHIP-TOOLTIP-REGRESSION | A dispatcher on a tablet hovers a cut chip and reads which site visit it is                                                                                                                                                                                                  | ✅     |

### Template example

```yaml
components:
  - type: event-calendar
    dataSource: { table: crew_visits }
    dateField: starts_at
    labelField: title
    defaultView: month
```

### Implementation References

- **Island**: `src/presentation/islands/calendar/calendar-view.tsx` (the event chip's content)
- **Related**: `docs/user-stories/as-developer/pages/data-components/data-calendar.md` (`APP-PAGES-CALENDAR-043` … `-045`, how a narrow chip cuts its title and keeps its time)
