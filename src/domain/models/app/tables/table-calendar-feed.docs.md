# Calendar Feed

> Publish a table as a calendar each reader subscribes to from Proton, Google or Apple Calendar, with their own private address and only the rows and fields they may read.

Use when the person asks: "see our meetings in my Google Calendar", "subscribe to the leave calendar from my phone", "sync bookings to Apple Calendar", "an iCal link for our events".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: meetings
    labelPlural: Meetings # the calendar's name (else label, else name)
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: ends_at, type: datetime }
      - { id: 4, name: notes, type: long-text }
      - { id: 5, name: room, type: single-line-text }
      - { id: 6, name: join_link, type: url }
    calendarFeed:
      {
        start: starts_at,
        end: ends_at,
        title: title,
        description: notes,
        location: room,
        url: join_link,
      }
```

## Constraints on what the feed shows

- Every person who may read the table can subscribe, each at her own address: **Calendar Feed Address**.
- The address answers as the person who made it, on every fetch: table permissions, row rules and field permissions apply as for their own requests. A row they can no longer read leaves their calendar on the next refresh.
- `start`, `end` and `title` may read a related row through a lookup, and `title` may also name a relationship to show the related row's label. A lookup through a one-to-many or many-to-many relationship is refused.
- A `datetime` start gives a timed event, placed in each reader's own zone. A `date` start gives an all-day event, and a `date` end is the last day covered. Editing a row moves its event instead of duplicating it.
- A row with an empty `start`, a trashed row, or a row whose start the reader may not read is left out. A field the reader may not read is left out of the event.
- The feed holds at most 5 000 events, the latest-starting first.
- The calendar app decides when to refresh. The feed asks for one hour, which Apple Calendar honours. Google Calendar and Proton Calendar refresh every 12 to 24 hours, and offer no way to force it.

## Constraints on privacy

- The address is the only credential, so treat it like a password. It never appears in the server log or exported traces.
- It stops when replaced or revoked, when its owner is banned or their account deleted, and when `calendarFeed` or the table leaves the config.
- Removing the feed deletes every address of that table. Declaring it again revives none of them: each person asks for a new one.
- A dead address answers `404`, as one that never existed.

## Prove it live

Signed in, `POST /api/tables/meetings/calendar-feed/token` answers `201` with a `url` ending in `.ics`; fetching that `url` returns an iCalendar file with one event per meeting you may read.

<!-- sovrium:options TableCalendarFeedSchema -->
