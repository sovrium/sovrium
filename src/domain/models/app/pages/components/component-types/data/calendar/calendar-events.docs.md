# Calendar Clicks, Colours and Sizes

> What a click on an `event-calendar` event or date does, events coloured by a choice field, and the size and style of the month grid.

Use when the person asks: "open the booking when I click it on the calendar", "colour the bookings by type", "make the days taller", "make the event chips quieter".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: bookings
    fields:
      - { id: 1, name: customer_name, type: single-line-text }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: kind, type: single-select, options: [Studio, Outdoor] }
pages:
  - name: bookings
    path: /bookings
    components:
      - type: event-calendar
        dataSource: { table: bookings }
        dateField: starts_at
        labelField: customer_name
        colorField: kind # each event in its option's colour
        calendarEvent:
          onEventClick: { type: navigate, path: '/bookings/$record.id' }
        dayMinHeight: { mobile: 64px, md: 90px }
        classes: { parts: { event: 'bg-card text-foreground' } } # quiet chips
```

## Constraints on clicks

- `calendarEvent.onEventClick` runs on an event: `{ action: openSheet, component }` opens a sheet on its record, `navigate` opens a page.
- `calendarInteraction.onDateClick` runs on an empty date or slot.
- A `navigate` path only opens a page of this site. One that points elsewhere does nothing.

## Constraints on colours

- `colorField` fills each event with its option's colour, as a kanban board does. It must name a `single-select` field.
- Refused when the config is read: a `multi-select` `colorField`, because an event takes one colour. Use a `single-select`.
- In month view a coloured event is a filled block rather than a dot.
- An option with no colour of its own takes your design's `chart-1`, `chart-2`, … by its place in the option list.

## Constraints on size and style

- `dayMinHeight` sets the least height of a month-view day cell, per breakpoint.
- `classes.parts` styles the `event`, `day`, `dayNumber`, `columnHeader` and `toolbar` parts.
- An `event` class replaces only what it names: a border class keeps each event's option colour.

## Prove it live

Open `/bookings` in month view: Studio and Outdoor bookings are filled blocks in two colours, and a click opens `/bookings/<id>`.
