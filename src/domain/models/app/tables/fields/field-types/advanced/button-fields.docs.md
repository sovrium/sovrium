# Button Fields

> A column that is a control rather than a value: it opens a URL, runs an automation or opens the record's call, and can be shown on some records only.

A `button` field draws a control on each record and stores nothing. `label` is the text printed on the button, and is required.

```yaml
- {
    id: 4,
    name: approve,
    type: button,
    label: Approve, # the text on the button
    action: automation,
    automation: approve_request,
  }
```

A button has no separate display name. To name its column, set `columns[].label` on a table or `recordFields[].label` on a record view.

<!-- sovrium:options ButtonFieldSchema -->

## Actions

`action: url` needs `url`, `action: automation` needs `automation`, and `action: call` needs nothing more. Any other value is refused at startup.

### Run an automation

The automation must carry a `manual` trigger. A press waits for the run and answers `200` with its id and outcome, so the person sees whether it completed.

:::details When a press answers `202`

A run still going about two seconds before the server's idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 seconds by default) answers `202` with `{ runId, status }`. The person reads _The action is under way._ The run completes on its own; find its outcome in the run history under that `runId`. Widening the guard widens the wait.

:::

### Open a URL that names its record

A `url` may read the record as `$record.<field>`, wherever the button is drawn:

```yaml
- {
    id: 3,
    name: open_case,
    type: button,
    label: Open case,
    action: url,
    url: '/cases/$record.id?ref=$record.reference',
  }
```

A value inside the address is URL-encoded. A token that is the whole `url` (`url: $record.portal`) is the address itself. `mailto:$record.email` or `tel:$record.phone` opens the reader's mail or phone program.

:::details When a URL button opens nothing

- A field the reader may not read resolves to nothing, and its value never reaches the page. On a grid bound to a view, a field the view does not serve counts as unreadable.
- A `url` naming only unreadable fields is not drawn for that reader.
- Only a same-site path, an `http(s)` URL, or a `mailto:` or `tel:` address the `url` itself writes opens. Anything else a record holds, such as `javascript:` or `mailto:…` in a whole-`url` token, opens nothing.
- A token in the host (`https://$record.host/…`) opens nothing. Keep tokens in the path or the query.
- A value holding a slash where the `url` expects one path segment opens nothing.
- A whole-`url` token holding an address of the app's API, other than a stored file, opens nothing.
- `\$record.reference`, with a backslash, prints the token as written.
- A whole-`url` token opens a page of the app in place and another site in a new tab. To open another site in the same tab, write the site in the `url` (`https://portal.example.com/c/$record.id`).
- A `mailto:` subject or body may be written in plain words (`?subject=Follow up`): spaces and accented letters are encoded for you.

:::

### Open the record's call

`action: call` draws a link that opens the record's room on your video service in a new tab. Name the service in `VIDEO_ROOM_URL`, such as a Jitsi Meet server.

```yaml
- { id: 2, name: discuss, type: button, label: Join the call, action: call }
```

Each record and button has one room, the same for every reader. Who may enter it is the video service's rule: on an open Jitsi server, anyone with the address can join, and a reader may forward it.

:::details Call route answers and room names

- Without `VIDEO_ROOM_URL`, no link is drawn and the route answers `404`. The config still validates.
- `GET /api/tables/{table}/records/{id}/buttons/{field}/call` answers `302` to the room for a reader of the record and the button field, and `401` without a session.
- It answers `404` for a record or field she may not read, a missing record, a hidden or disabled button, and a button whose action is not `call`.
- The room name is `sovrium-` plus 32 letters derived from the record, the button and the instance's auth secret. It carries no record value and never changes while the secret does not, so a former reader keeps the address. Changing the auth secret moves every room.

:::

## Showing a button on some records only

`visibleWhen` tests a record field with `eq`, `neq`, `in`, `notIn`, `contains`, `gt`, `lt`, `gte`, `lte`, `isEmpty: true` or `isNotEmpty: true`. Several operators must all hold. Without it, the button shows on every record.

```yaml
- {
    id: 5,
    name: ship,
    type: button,
    label: Ship,
    action: automation,
    automation: ship_order,
    visibleWhen: { field: status, eq: pending },
  }
```

A presence flag treats a missing value, an empty text, list or object alike. `visibleWhen` decides what is drawn, not what may run: the automation keeps its own permissions, checked again at the invoke endpoint.

## Disabling a button on some records

`disabledWhen`, in the same grammar, keeps the button drawn but disabled. `disabledReason` shows in a tooltip and as its accessible description:

```yaml
- {
    id: 6,
    name: buy,
    type: button,
    label: Buy,
    action: automation,
    automation: buy_credits,
    disabledWhen: { field: credit_balance, lt: 8 },
    disabledReason: You need at least 8 credits.,
  }
```

:::details What a press on a hidden or disabled button answers

- The server judges the condition on the whole record, even fields the reader may not read. The page only learns the button is disabled.
- A direct press answers `404` for a hidden button, and `409 ACTION_DISABLED` with the reason for a disabled one.
- A condition on a write-only field's own value (`disabledWhen: { field: api_key, isEmpty: true }`) prints a warning and is refused from 0.50.0. Use `visibility.record` on `_writeOnly.<field>`, and a guard step in the automation.

:::
