# Data Calendar — All-Day Events from a Checkbox

> **Feature Area**: Pages - Calendar Component (field mappings)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (`allDayField`)
> **E2E Specs**: `specs/pages/data-components/data-calendar/all-day-field.spec.ts`

---

## Overview

A table mirrored from another calendar (an import, a CalDAV or Google sync) stores every event as a start and an end with a time, and says in a checkbox whether it lasts all day. `allDayField` names that checkbox: a ticked event is drawn in the all-day row, an unticked one at its time.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-ALL-DAY-FIELD: Draw a date-time event as all-day

**As a** developer,
**I want to** name the checkbox that says an event lasts all day,
**so that** a calendar holding timed and all-day events in date-time fields draws each kind where it belongs.

### Configuration

```yaml
tables:
  - name: events
    fields:
      - { name: title, type: single-line-text }
      - { name: starts_at, type: datetime }
      - { name: ends_at, type: datetime }
      - { name: all_day, type: checkbox }
pages:
  - name: calendar
    path: /calendar
    components:
      - type: event-calendar
        dataSource: { table: events }
        dateField: starts_at
        endDateField: ends_at
        allDayField: all_day
        labelField: title
        defaultView: week
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                           | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-ALL-DAY-001        | An event ticked all-day from 24 December 00:00 to 25 December 00:00 is drawn in the week view's all-day row on 24 December only, with no time label | ✅     |
| APP-CALENDAR-ALL-DAY-002        | An event unticked, or with the checkbox empty, is drawn at its time in the week view, beside an all-day one in the same week                        | ✅     |
| APP-CALENDAR-ALL-DAY-003        | An `allDayField` naming a field that is not a checkbox is refused when the config is read, naming the field and asking for a checkbox               | ✅     |
| APP-CALENDAR-ALL-DAY-004        | A reader the field's rules hide the checkbox from reads every event at its time, and the page names neither the field nor its value                 | ✅     |
| APP-CALENDAR-ALL-DAY-REGRESSION | A team reads a week of imported events, the holiday across the top and the meetings at their times                                                  | ✅     |

### Implementation Notes

- An end at midnight adds no day: the event from the 24th 00:00 to the 25th 00:00 covers the 24th. An end later in the day covers that day too.
- A `date` dateField is all-day already, whatever the checkbox says.
- Not inferred from midnight-to-midnight times without a flag, and no recurring events (out of scope).

### Implementation References

- **Decision**: DEC-1696 point 2 in `docs/user-stories/decisions.md`
- **Event mapping**: `src/presentation/islands/calendar/record-to-event.ts`
- **Refusal precedent**: `src/domain/models/app/pages/components/component-types/data/calendar/calendar-color-field-validation.ts`
