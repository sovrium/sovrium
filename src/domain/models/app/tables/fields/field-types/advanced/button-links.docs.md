# Button Links and Calls

> A button that opens an address naming its record (a page, a site, an email or a phone call), or the record's video call.

Use when the person asks: "a button that emails the client", "open the case page from each row", "call the client from the record", "a Join the call button on each meeting".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: reference, type: single-line-text }
- { id: 2, name: email, type: email }
- {
    id: 3,
    name: open_case,
    type: button,
    label: Open case,
    action: url,
    url: '/cases/$record.id?ref=$record.reference',
  }
- {
    id: 4,
    name: write,
    type: button,
    label: Email the client,
    action: url,
    url: 'mailto:$record.email?subject=Follow up',
  }
- { id: 5, name: discuss, type: button, label: Join the call, action: call } # needs VIDEO_ROOM_URL
```

## Constraints on URL buttons

- A `url` reads the record as `$record.<field>` wherever the button is drawn; a value inside the address is URL-encoded. A token that is the whole `url` (`url: $record.portal`) is the address itself.
- `mailto:$record.email` or `tel:$record.phone` opens the reader's mail or phone program. A `mailto:` subject or body may be in plain words: spaces and accents are encoded.
- A field the reader may not read resolves to nothing and never reaches the page; on a grid bound to a view, a field the view does not serve counts as unreadable. A `url` naming only unreadable fields is not drawn.
- Opens: a same-site path, an `http(s)` URL, or a `mailto:` or `tel:` address the `url` itself writes. Opens nothing: anything else a record holds (`javascript:`, or `mailto:…` in a whole-`url` token); a token in the host (`https://$record.host/…`); a value holding a slash where one path segment is expected; a whole-`url` token holding an address of the app's API other than a stored file.
- `\$record.reference`, with a backslash, prints the token as written.
- A whole-`url` token opens a page of the app in place and another site in a new tab. For the same tab, write the site in the `url` (`https://portal.example.com/c/$record.id`).

## Constraints on call buttons

- `action: call` opens the record's room on the video service named by `VIDEO_ROOM_URL` (such as a Jitsi Meet server), in a new tab. Each record and button has one room, the same for every reader.
- Who may enter is the video service's rule: on an open Jitsi server anyone with the address can join, and a reader may forward it.
- Without `VIDEO_ROOM_URL`, no link is drawn and the route answers `404`; the config still validates.
- `GET /api/tables/{table}/records/{id}/buttons/{field}/call` answers `302` to the room for a reader of the record and the button field, `401` without a session, and `404` for a record or field she may not read, a missing record, a hidden or disabled button, or an action that is not `call`.
- The room name is `sovrium-` plus 32 letters derived from the record, the button and the instance's auth secret. It carries no record value and never changes while the secret does not, so a former reader keeps the address. Changing the auth secret moves every room.

## Prove it live

The record's "Open case" button links to `/cases/42?ref=C-1042`; with `VIDEO_ROOM_URL` set, the call route answers `302`.
