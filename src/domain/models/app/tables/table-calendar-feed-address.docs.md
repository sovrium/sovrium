# Calendar Feed Address

> How a reader gets, replaces and revokes her private calendar address, from the API or from a Subscribe button on a page.

Use when the person asks: "add a Subscribe in my calendar button", "give me the link to paste into Google Calendar", "my calendar link was leaked, make a new one", "stop my calendar subscription".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: meetings
    fields:
      [{ id: 1, name: title, type: single-line-text }, { id: 2, name: starts_at, type: datetime }]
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
          onSuccess: { toast: { message: Address copied. Paste it in your calendar app. } }
```

## Constraints on the API

- A signed-in person asks for her address with `POST /api/tables/{table}/calendar-feed/token`. The `201` answer holds `url`, ending in `.ics`, shown this once.
- She pastes it into her calendar app's "subscribe by URL" (Proton: _Add calendar from URL_; Google: _Other calendars → From URL_; Apple: _File → New Calendar Subscription_).
- Asking again replaces the address, and the old one stops working. `DELETE` on the same path revokes it (`204`). `GET` answers `{ active, createdAt }` without showing it.
- Without a session, each call answers `401`. A person who may not read the table, a table without `calendarFeed`, or a `DELETE` with no address answers `404`.
- The address starts with `BASE_URL`, else the host and scheme a declared proxy (`TRUSTED_PROXY_HOPS`) forwarded. Behind a proxy that ends HTTPS, set one of the two, or the address starts with `http://`.

## Constraints on the button

- A button with a `calendarFeed` action gives the reader her address without a script. The press makes it and copies it as a `webcal://` address; she pastes it into her calendar app.
- Each press makes a new address, and the one before stops working.
- The button shows only to a signed-in reader who may read the table; a visitor, or a reader who may not read the table, sees no button.
- A `calendarFeed` action naming a table without `calendarFeed` is refused. Add the feed to the table.
- The action runs from a button only. Move it off a menu item.

## Prove it live

Signed in, press Subscribe in my calendar on `/`: the toast shows, the clipboard holds a `webcal://` address, and `GET /api/tables/meetings/calendar-feed/token` answers `{ "active": true, ... }`.
