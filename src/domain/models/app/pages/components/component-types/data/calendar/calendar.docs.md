# Calendars

> The `event-calendar` component: a month, week or day view of date-bearing records.

An `event-calendar` places each record on the date its `dateField` names, in a month, week or day view. Reference: shadcn/ui Button Group, Toggle Group.

```yaml
tables:
  - name: bookings
    fields:
      - { name: customer_name, type: single-line-text }
      - { name: starts_at, type: datetime }
      - { name: ends_at, type: datetime }
pages:
  - name: Bookings
    path: /bookings
    components:
      - type: event-calendar
        dataSource: { table: bookings }
        dateField: starts_at
        endDateField: ends_at # for events that span time
        labelField: customer_name
        defaultView: week
        calendarInteraction: { timeSlotInterval: 30, showCurrentTimeIndicator: true }
```

A calendar shows every event of the period on screen, and reads the next one when its reader moves there. `dataSource.limit` caps nothing on a calendar.

A `date` field draws an all-day event. The end of a `date` range is the last day included: a leave from the 3rd to the 17th ends on the 17th. A `labelField` naming a relationship shows the linked record's name. `maxEventsPerDay` folds a busy day into "+N more".

A date-time event that lasts all day is drawn in the all-day row when `allDayField` names a ticked checkbox. An end at midnight adds no day.

```yaml
- type: event-calendar
  dataSource: { table: events }
  dateField: starts_at
  endDateField: ends_at
  allDayField: all_day # a checkbox
```

:::details When a calendar is refused or misplaces events

- `type: calendar` is refused. Rename it to `type: event-calendar`; nothing else changes.
- An `allDayField` that is not a `checkbox` is refused. Name a checkbox field.
- A date-time event sits at the operator's time zone (`SOVRIUM_TIMEZONE`), or the zone its field declares, wherever the reader is.

:::

## Clicking an event or a date

`calendarEvent.onEventClick` runs on an event: `{ action: openSheet, component }` opens a sheet on its record, `navigate` opens a page. `calendarInteraction.onDateClick` runs on an empty date or slot.

```yaml
- type: event-calendar
  dataSource: { table: bookings }
  dateField: starts_at
  calendarEvent:
    onEventClick: { type: navigate, path: '/bookings/$record.id' }
```

A `navigate` path only opens a page of this site. One that points elsewhere does nothing.

## Colouring events

`colorField` fills each event with its option's colour, as a kanban board does. It must name a `single-select` field. In month view a coloured event is a filled block rather than a dot.

:::details When `colorField` is refused

- A `multi-select` field is refused when the config is read, because an event takes one colour. Use a `single-select`.

:::

## Sizing and styling

`dayMinHeight` sets the least height of a month-view day cell, per breakpoint. `classes.parts` styles the `event`, `day`, `dayNumber`, `columnHeader` and `toolbar` parts. An `event` class replaces only what it names: a border class keeps each event's option colour.

```yaml
- type: event-calendar
  dataSource: { table: bookings }
  dateField: starts_at
  dayMinHeight: { mobile: 64px, md: 90px }
  classes: { parts: { event: 'bg-card text-foreground' } } # quiet chips
```

On a phone, the month view reads as an agenda: the month's events in date order under their day. Week and day views are unchanged.

<!-- sovrium:options type:event-calendar depth=3 -->
