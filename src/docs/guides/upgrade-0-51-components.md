# Upgrade to 0.51: components and browser agents

> What Sovrium 0.51 draws or runs differently with the same config: selected states, date pickers, graphs, sliders, bulk and row actions, list paging, search, and browser agents that type credentials.

Use when the person asks: "since 0.51 my date picker starts on Monday", "my bulk delete now asks for confirmation", "my browser agent can no longer sign in", "the list's Next button is a link now".

## Operation

No operation ships for this yet: edit the config below where the new behaviour is not what you mean.

```yaml
pages:
  - name: book
    path: /book
    components:
      - { type: calendar, name: delivery_date, weekStartsOn: 0 } # 0 = Sunday; a Monday-first page opens on Monday
```

## Upgrading from 0.50 to 0.51: components

- A `states.selected` entry under `design.components` now styles a time picker's chosen time, a command palette's highlighted row and a record picker's chosen record. If your design has one for `time-picker`, `command` or `record-picker`, check how it looks.
- Rotate in a file preview is a switch. Space turns it on and off.
- On a French or other Monday-first page, the date pickers open on Monday. A `calendar` starts its week the same way in every browser. Set `weekStartsOn` to choose another day.
- A graph's node corners follow the design's base radius: 4 px by default, where they were 8. A `radius.base` of `0` also squares boxes and edges.
- A slider named through `props.name` now submits its value, so its form receives it.
- A bulk action that deletes or is marked `destructive` asks before it runs, with its own `confirm` or a question in the page language.
- An `icon` on a row or bulk action is now drawn, before its label.
- On a list drawn from its own rows, the numbered pages, « Next » and « Load more » are links, no longer buttons. Check custom CSS or tests that target them.
- A signed-out visitor comments only where the table's `comment` is `all`, its own or inherited. If yours comment on a table that leaves `comment` out, write `comment: all` under its `permissions` to keep that.
- A records search that found nothing tries again allowing one typo per word, so it may show a near match.

## Upgrading from 0.50 to 0.51: browser agents

A `browser/agent` presses named keys only (`Enter`, `Shift+Tab`, `Space`), never a one-character key or a shortcut such as `Control+a`.

One that types `credentials` behaves differently too. No config is refused, but some runs stop working:

- The model never reads a page it typed a credential into. It is next shown the page that opens, or the same address opened anew.
- A sign-in spread over several model turns on one page no longer works: an identifier, then a password, then a code, with no new page between them. Write that sign-in as **Browser Actions** steps that save a `session`, and start the agent from it.
- After a credential is typed, the browser history behind that page is forgotten: no "Go back" control or script returns to it.
- A credential written alone belongs to the host of `startUrl` only. In an agent with several `allowedHosts` entries it is no longer typed on the others. Write `{ value: $env.ID_PASSWORD, hosts: [id.example.com] }` for a credential typed on another host; `sovrium validate` names each one to check.

## Prove it live

Open the page in a browser with 0.51: the calendar's first column is the day `weekStartsOn` names.
