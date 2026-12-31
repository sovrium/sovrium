# Appointment Busy Times

> Hide the times you are busy in up to five of your own calendars from an appointment question, with `busyTimes`.

Use when the person asks: "don't offer times when I already have a meeting in Google Calendar", "check my Outlook before taking a booking", "use both my work and personal calendars".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: HOST_WORK_CALENDAR, description: Secret iCal address of the work calendar }
tables:
  - name: bookings
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: ends_at, type: datetime }
      - { id: 4, name: seat, type: integer }
      - { id: 5, name: status, type: single-select, options: [confirmed, cancelled] }
    unique: [{ fields: [starts_at, seat] }]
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
        duration: 30m
        weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] }
        busyTimes:
          sources: [{ name: work, url: $env.HOST_WORK_CALENDAR }]
          whenUnavailable: close # offer no time while a calendar cannot be read
```

<!-- sovrium:options AppointmentBusyTimesSchema -->

## Constraints

- The address: Google Calendar « Secret address in iCal format »; Outlook, Publish a calendar, « Can view when I'm busy »; elsewhere the subscription link.
- Each calendar is read every five minutes and again when a visitor confirms. A booking is never written into your calendar.
- `close`: an unreadable calendar offers no time and refuses bookings and moves; a cancel always works. `open` ignores its busy times.
- A calendar is read for at most 5 seconds and 5 MiB; past 20,000 events, or 50,000 busy times once repeats expand, it cannot be read.
- Refused at load: an address written in the config, an undeclared variable, two calendars of one name. Refused at start: an empty variable; an address not `https`, `http` or `webcal`, carrying a password, or on a private network unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it.
- An Outlook calendar writing Windows time-zone names shows other-zone events at the wrong hour: publish from a client writing IANA names, or set the question's `timezone` to the calendar's zone.
- A booking can still meet an event added seconds before, or not yet published; Outlook's published calendars can lag.
- A repeating rule within the day, by week number or by day of year counts at its first occurrence only; the server log counts these.

## Prove it live

Add a Monday 10:00 meeting to the work calendar: within five minutes, 10:00 is no longer offered.
