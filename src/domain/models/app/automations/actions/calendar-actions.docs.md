# Calendar Actions

> Pull the events of an external iCalendar feed into a table, matched on each event's UID and kept current on a schedule.

Use when the person asks: "copy our Google calendar's bookings into the app", "keep the meetings table in sync with the booking page", "import the room calendar every 15 minutes".

## Operation

No operation ships for this yet: edit the config below.

## Config

`calendar/importIcs` reads an iCalendar (`.ics`) feed, such as a shared Google calendar's secret address, and writes one row per event. Run it from a `cron` trigger to keep the table in step.

```yaml
env: [{ key: BOOKINGS_ICS_URL }]
tables:
  - name: meetings
    fields:
      - { id: 1, name: ics_uid, type: single-line-text, unique: true }
      - { id: 2, name: title, type: single-line-text }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
      - { id: 5, name: room, type: single-line-text }
    calendarFeed: { start: starts_at, end: ends_at, title: title }
automations:
  - name: pull-bookings
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - name: importBookings
        type: calendar
        operator: importIcs
        props:
          url: $env.BOOKINGS_ICS_URL
          table: meetings
          matchField: ics_uid # holds each event's UID
          map: { location: room }
```

<!-- sovrium:options CalendarImportIcsActionSchema -->

## Constraints

- A row whose `matchField` holds the event's `UID` is updated; otherwise one is created. Unchanged rows are not written, and nothing is ever deleted.
- The output is `{ created, updated, unchanged, skipped, total }`.
- `map` names the field for each of `summary`, `description`, `location`, `start`, `end`, `url` and `status`. Without it, the table's `calendarFeed` is used backwards.
- Refused at load: a step with neither `map` nor a `calendarFeed`.
- An event without a `UID`, or repeating a `UID`, is skipped. A cancelled event is skipped unless `map` names a `status` field.
- A repeating event is imported once, at its first occurrence; a moved single occurrence is skipped.
- A feed answering an error, a body that is not a calendar, over 10 MiB, or over 5,000 events fails the step without writing.
- The fetch follows the `http/get` rules and a 15-second timeout; `webcal://` reads as `https://`.
- Times without a zone are read in `SOVRIUM_TIMEZONE`. An all-day event in `date` fields keeps its days.
- Changed rows start the table's record automations and webhooks.
- To send an invite for one event instead, see **Calendar Invites**.

## Prove it live

With a `run.json` of `{ "trigger": {} }`, `sovrium automations test pull-bookings --input run.json` runs it now; the run reports `{ created, updated, unchanged, skipped, total }` and the meetings table lists the feed's events.
