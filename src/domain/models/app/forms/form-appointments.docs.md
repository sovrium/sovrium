# Appointments

> A form question that books a time from your availability, with a private link to cancel or move it.

An `appointment` question lets a visitor book a time from your weekly hours. Each booking is a row of the form's table, with a private link to cancel or move it.

```yaml
tables:
  - id: 1
    name: bookings
    fields:
      - { id: 1, name: visitor_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
      - { id: 5, name: seat, type: integer }
      - { id: 6, name: status, type: single-select, options: [confirmed, cancelled] }
      - { id: 7, name: visitor_timezone, type: single-line-text }
    unique:
      - fields: [starts_at, seat] # lets exactly one visitor take the last place
forms:
  - id: 1
    name: consultation
    title: Book a consultation
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: visitor_name, label: Your name, required: true }
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: appointment
        name: slot
        label: Choose a time
        bind:
          { start: starts_at, end: ends_at, seat: seat, status: status, timezone: visitor_timezone }
        email: email # where the confirmation and its .ics go
        timezone: Europe/Paris
        duration: 30m
        bufferAfter: 15m
        weeklyHours:
          monday: [{ from: '09:00', to: '12:00' }, { from: '14:00', to: '17:00' }]
        dateOverrides:
          - { date: '2026-12-25', hours: [] } # closed
        manage: { cancel: true, reschedule: true, until: 2h }
```

The visitor picks a time in her own time zone. Her confirmation carries a `.ics` file and the private link, which works until the start, or until `manage.until` before it. `minimumNotice` defaults to 4 hours, `horizon` to 60 days and `capacity` to one visitor a slot.

:::details Limits and refusals

- The table needs `unique: [{ fields: [<start>, <seat>] }]`. A question or a `submitTo.mapping` writing a bound column, or `editAfterSubmit` on the same form, is refused.
- From one address, each form answers 60 reads of its free times a minute, 5 bookings an hour and 20 private-link requests a minute. Behind a reverse proxy, set `TRUSTED_PROXY_HOPS`, or every visitor shares the proxy's allowance.
- A booking can be moved 5 times. A used, expired or unknown link shows "This link no longer works."
- Without JavaScript the form lists the next free times as plain choices. Moving a booking needs JavaScript.
- The picker, booking pages and mails exist in English and French only; other languages read English.
- A row written by hand is honoured, but only bookings made through the form are protected from a race.

:::

Bookings hold personal data: give the table a `retention`. To erase one, delete its row for good (`?permanent=true`, or « Delete permanently » from the trash); its link stops working. Subscribe to the table's `calendarFeed` to see bookings in your own calendar.

## Busy times from your calendars

`busyTimes` hides the times you are busy in up to five calendars. Put each calendar's private iCal address in an environment variable declared under `env`, then name it.

```yaml
env:
  - { key: HOST_WORK_CALENDAR, description: Secret iCal address of the work calendar }
forms:
  - id: 1
    name: consultation
    title: Book a consultation
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: appointment
        name: slot
        bind: { start: starts_at, end: ends_at, seat: seat, status: status }
        email: email
        timezone: Europe/Paris
        weeklyHours:
          monday: [{ from: '09:00', to: '12:00' }]
        busyTimes:
          sources:
            - { name: work, url: $env.HOST_WORK_CALENDAR }
          whenUnavailable: close # offer no time while a calendar cannot be read
```

Find the address in Google Calendar under « Secret address in iCal format », in Outlook under Publish a calendar, « Can view when I'm busy », and elsewhere as the subscription link. Each calendar is read every five minutes and again when a visitor confirms. A booking is never written into your calendar.

:::details When busy times look wrong or a calendar is refused

- An Outlook calendar writing Windows time-zone names shows other-zone events at the wrong hour. Publish it from a client that writes IANA names, or set the question's `timezone` to the calendar's zone.
- A booking can still meet an event added seconds before, or one your service has not yet published. Outlook's published calendars can lag.
- A repeating rule within the day, by week number or by day of the year counts at its first occurrence only. The server log counts these.
- A calendar is read for at most 5 seconds and 5 MiB. Past 20,000 events, or 50,000 busy times once repeats are expanded, it cannot be read.
- With `whenUnavailable: close`, an unreadable calendar offers no time and refuses bookings and moves; a cancel always works. `open` ignores its busy times.
- An address written in the config, an undeclared variable or two calendars of one name are refused at load. A start refuses an empty variable, and an address that is not `https`, `http` or `webcal`, carries a password, or points at a private network, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it.

:::

<!-- sovrium:options AppointmentBusyTimesSchema -->

## Properties

<!-- sovrium:options AppointmentFieldSchema -->
