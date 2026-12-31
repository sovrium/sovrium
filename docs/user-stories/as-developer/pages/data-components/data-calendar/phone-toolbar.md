# Data Calendar — The Toolbar on a Phone

> **Feature Area**: Pages - Calendar Component (toolbar)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/schema.ts` (no key — a layout rule of the toolbar)
> **E2E Specs**: `specs/pages/data-components/data-calendar/phone-toolbar.spec.ts`

---

## Overview

The calendar toolbar draws the period arrows, Today, the period title and the view switch on one row that wraps. On a phone the title is the only cue to the period shown, so the row wraps before the title is cut.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-PHONE-TOOLBAR: Read the period on a phone

**As a** developer,
**I want to** keep the calendar toolbar's period title whole on a phone,
**so that** a reader always knows which month or week the calendar shows.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                          | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-PHONE-TOOLBAR-001        | On a 360px phone the toolbar wraps onto a second line before it cuts the period title: the title box holds its whole text, a week spanning two months included, and the view switch is still drawn | ✅     |
| APP-CALENDAR-PHONE-TOOLBAR-REGRESSION | A studio manager reads which week her phone shows                                                                                                                                                  | ✅     |

### Configuration

```yaml
components:
  - type: event-calendar
    dataSource: { table: sessions }
    dateField: starts_at
    labelField: client
    defaultView: week
```

### Implementation References

- **Toolbar**: `src/presentation/islands/calendar/calendar-toolbar.tsx`
- **Recipe**: `src/presentation/design/calendar-default-classes.ts` (`computeCalendarTitleClasses`, `computeCalendarToolbarClasses`)
