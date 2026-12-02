# Calendar Feed

> Publish a table as a calendar each reader subscribes to from Proton, Google or Apple Calendar, with their own private address and only the rows and fields they may read.

Add `calendarFeed` to a table whose rows are events, such as meetings or leave. Every person who may read the table can then subscribe to it from their own calendar app.

```yaml
tables:
  - id: 1
    name: meetings
    labelPlural: Meetings # the calendar's name (else label, else name)
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: ends_at, type: datetime }
      - { id: 4, name: notes, type: long-text }
      - { id: 5, name: room, type: single-line-text }
      - { id: 6, name: join_link, type: url }
    calendarFeed:
      start: starts_at
      end: ends_at
      title: title
      description: notes
      location: room
      url: join_link
```

## Getting an address

A signed-in person asks for their address with `POST /api/tables/{table}/calendar-feed/token`. The `201` answer holds `url`, ending in `.ics`, shown this once. They paste it into their calendar app's "subscribe by URL" (Proton: _Add calendar from URL_; Google: _Other calendars → From URL_; Apple: _File → New Calendar Subscription_).

Asking again replaces the address, and the old one stops working. `DELETE` on the same path revokes it (`204`). `GET` answers `{ active, createdAt }` without showing it.

:::details When the address is wrong or refused

- The address starts with `BASE_URL`, else the host and scheme a declared proxy (`TRUSTED_PROXY_HOPS`) forwarded. Behind a proxy that ends HTTPS, set one of the two, or the address starts with `http://`.
- Without a session, each call answers `401`.
- A person who may not read the table, a table without `calendarFeed`, or a `DELETE` with no address answers `404`.

:::

## Subscribing from a page

A button with a `calendarFeed` action gives the reader her address without a script. The press makes it and copies it as a `webcal://` address. She pastes it into her calendar app.

```yaml
tables:
  - id: 1
    name: meetings
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: starts_at, type: datetime }
    calendarFeed: { start: starts_at, title: title }
pages:
  - name: home
    path: /
    components:
      - type: button
        content: Subscribe in my calendar
        action:
          type: calendarFeed
          table: meetings # a table that declares calendarFeed
          onSuccess:
            toast: { message: Address copied. Paste it in your calendar app. }
```

Each press makes a new address, and the one before stops working. The button shows only to a signed-in reader who may read the table.

:::details When the button is missing or refused

- A visitor, or a reader who may not read the table, sees no button.
- A `calendarFeed` action naming a table without `calendarFeed` is refused. Add the feed to the table.
- The action runs from a button only. Move it off the menu item.

:::

## What the feed shows

The address answers as the person who made it, on every fetch: **Table Permissions**, row rules and field permissions apply as for their own requests. A row they can no longer read leaves their calendar on the next refresh.

`start`, `end` and `title` may read a related row through a lookup, and `title` may also name a relationship to show the related row's label. A lookup through a one-to-many or many-to-many relationship is refused.

A `datetime` start gives a timed event, placed in each reader's own zone. A `date` start gives an all-day event, and a `date` end is the last day covered. Editing a row moves its event instead of duplicating it.

:::details Rows and fields left out

- A row with an empty `start`, a trashed row, or a row whose start the reader may not read is left out.
- A field the reader may not read is left out of the event.
- The feed holds at most 5 000 events, the latest-starting first.

:::

## How fresh it is

The calendar app decides when to refresh. The feed asks for one hour, which Apple Calendar honours. Google Calendar and Proton Calendar refresh every 12 to 24 hours, and offer no way to force it.

## Privacy

The address is the only credential, so treat it like a password. It never appears in the server log or exported traces.

:::details When an address stops working

- It stops when replaced or revoked, when its owner is banned or their account deleted, and when `calendarFeed` or the table leaves the config.
- Removing the feed deletes every address of that table. Declaring it again revives none of them: each person asks for a new one.
- A dead address answers `404`, as one that never existed.

:::

## Configuration

<!-- sovrium:options TableCalendarFeedSchema -->
