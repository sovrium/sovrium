# Appointments calendar

> See records with a date on a month, week or day calendar.

Use when the person asks: "see my appointments on a calendar", "a calendar of bookings", "show the planning week by week".

## What it means

An appointment is a record of `appointments` with a start and an end (`datetime` fields). An `event-calendar` component places each record on its date.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: appointments
    fields:
      - { id: 1, name: client_name, type: single-line-text, required: true }
      - { id: 2, name: starts_at, type: datetime, required: true }
      - { id: 3, name: ends_at, type: datetime }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: calendar
    path: /calendar
    access: { require: authenticated, redirectTo: /login }
    components:
      - type: event-calendar
        dataSource: { table: appointments }
        dateField: starts_at
        endDateField: ends_at
        labelField: client_name
        defaultView: week
```

## Engine features

- **Date & Time Fields**: `datetime` and `date`.
- **Calendars**: `dateField`, `endDateField`, `labelField`, `defaultView`.

## Prove it live

`sovrium validate` passes. Signed in, `/calendar` opens on this week, with each appointment in its time slot, labelled with the client's name.

## When they say it's wrong

- "The times are an hour off": the operator sets `SOVRIUM_TIMEZONE`; a calendar draws times in that zone.
- "Whole-day events": use a `date` field for `dateField`, or add a checkbox and `allDayField`.
- "Open the month first": `defaultView: month`.
