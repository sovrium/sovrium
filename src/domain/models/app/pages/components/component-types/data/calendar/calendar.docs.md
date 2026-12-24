# Calendars

> The `event-calendar` component: date-bearing records placed on a month, week or day view, timed events in their slots and all-day events in their row.

Use when the person asks: "show the bookings on a calendar", "a weekly view of our appointments", "show leave requests from their first to their last day", "mark all-day events".

## Operation

`add_page` with `pattern: calendar` makes a page holding an `event-calendar` on the date detail named in `by`:

```bash
sovrium op add_page --json '{"pattern": "calendar", "entity": "Bookings", "by": "Starts at"}'
```

Refused: a `by` that is not a date or date-and-time detail; with no `by`, the first date detail is used, and an entity without one is refused until a date detail is added. An end date, a default view or clicks have no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: bookings
    fields:
      - { id: 1, name: customer_name, type: single-line-text }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: ends_at, type: datetime }
      - { id: 4, name: all_day, type: checkbox }
pages:
  - name: bookings
    path: /bookings
    components:
      - type: event-calendar
        dataSource: { table: bookings }
        dateField: starts_at
        endDateField: ends_at # for events that span time
        allDayField: all_day # a ticked checkbox draws it in the all-day row
        labelField: customer_name
        defaultView: week
        calendarInteraction: { timeSlotInterval: 30, showCurrentTimeIndicator: true }
```

<!-- sovrium:options type:event-calendar depth=3 -->

## Constraints on placing events

- A `date` field draws an all-day event. The end of a `date` range is the last day included: a leave from the 3rd to the 17th ends on the 17th.
- A date-time event sits at the operator's time zone (`SOVRIUM_TIMEZONE`), or the zone its field declares, wherever the reader is. Days are counted in that zone too. An end at midnight adds no day.
- Refused: an `allDayField` that is not a `checkbox`. Name a checkbox field.
- A `labelField` naming a relationship shows the linked record's name.
- Refused: `type: calendar`. Rename it to `type: event-calendar`; nothing else changes.
- Clicks, colours and sizes: **Calendar Clicks, Colours and Sizes**.
- Reference: shadcn/ui Button Group.

## Constraints on busy days

- A busy day in the month view shows its first events, then "+N more". Opening it lists every event of that day: the earliest start first, the longer first at the same start, then the order the events were created in.
- Week and day views draw each timed event in its slot, up to the engine's most per day; a fuller day shows "+N more" under its date, and its list reads the rest as you scroll.
- `dataSource.limit` caps nothing on a calendar.
- `maxEventsPerDay` is deprecated and prints a warning at start. Remove it: the month view decides how many events a day shows.
- On a phone, the month view reads as an agenda: the month's events in date order under their day, a very busy day ending with "+N more", which shows the next of its events at each press. Week and day views are unchanged.

## Prove it live

Open `/bookings`: this week's bookings sit in their 30-minute slots, each named by its customer, with a line at the current time.
