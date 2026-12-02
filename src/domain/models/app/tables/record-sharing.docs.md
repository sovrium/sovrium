# Record Sharing

> Let a person share one record with another account or a group, at a level never above her own access, checked again on every request.

`permissions.share` names who may share a table's records at run time. A person in it gives one account or one declared group access to one record. Sharing is off on every table until you declare it, admins included.

```yaml
tables:
  - name: budgets
    permissions:
      read: [admin, member]
      comment: [admin, member]
      update: [admin, member]
      share: [admin, member] # who may share a record she can read
```

A share is data the server stores, never config. `share` cannot be `all`, and cannot name a role or group `read` does not admit.

## Levels

| Level     | The recipient may                                      |
| --------- | ------------------------------------------------------ |
| `view`    | read the record                                        |
| `comment` | read it, read its comments and add her own             |
| `edit`    | also change its fields                                 |
| `full`    | also share it further, and change or remove its shares |

No level deletes, trashes, restores, duplicates, exports or prints. A person gives at most what she holds: `comment` needs her comment permission, `edit` her update permission, `full` both update and share.

## Checked on every request

A share works only while its sharer still holds the access it gives. Demote, ban or remove the sharer, or trash the record, and her shares stop at the next request. Restore the access and they work again.

The recipient stays herself. She reads only the fields her own role and every sharer up the chain may read, masked where any of them reads it masked.

:::details What a recipient sees of the record

- A write-only field is never shown.
- A link, and any lookup, rollup or count through it, shows only when her own role reads the linked table.
- A file field shows only when her own role reads its bucket.
- A formula shows only when every field it reads is shown.
- A share made by a `full` recipient is capped by her access in turn. Lower one link and every share below it lowers; remove it and they stop.
- A record passes on at most three shares deep; a fourth answers `share_chain_too_long`.

:::

:::details What a share opens, and what it does not

- It opens the record's read, its update (`PATCH` and the edit form), and its place in the table's records list.
- From `comment` up, it opens the approved comments: read, add, mark read, edit or delete her own. Moderation and mention lists stay by her own role.
- In the list, a search finds a shared record only through the fields it shows. A list filtering or sorting on a hidden field, or asking for figures or groups, leaves it out. It carries no unread count and `expand` embeds nothing.
- An `edit` change may name only fields she and every sharer may write, and must keep the record inside each sharer's row rule. Otherwise it answers `404` and writes nothing.
- The change, a comment and the activity entry are recorded under her name.
- A share only adds access. Someone whose own row rule hides the record still reads, lists and changes it through a live share.
- Every other route answers as if she had no share: delete, restore, duplicate, export, print, history, batch, upsert, import, views, search, aggregates, realtime, the console, MCP, automations and AI.

:::

## In your pages

A share never opens a page. On a page she may open, a table component and a record sheet bound to the table also show her shared records. A list, board, gallery or calendar does not.

:::details Why a shared table loads after the page

A page sends none of a shareable table's records with its markup, for any reader. Its components show their loading state, then read once the page has loaded.

:::

Her sheet opens at her level: read-only below `edit`, with « Shared with you · {level} » under its title. A record sheet declaring `share: true` draws a Share button for whoever may list the record's shares.

:::details The Share dialog and an ended share

- The dialog shares with an address, or a declared group, at a level up to the highest she may give, until an optional date.
- People with access lists each share with Remove, and its level to change where she made it or is an admin.
- When her share ends while the record is open, Save is refused, nothing is written, her typing stays, and the sheet says « You no longer have access to this record. ».
- The dialog always mails a person recipient when the instance sends mail.

:::

## How a share ends

- Its sharer, anyone who may list the record's shares, an admin, or its person recipient removes it.
- `expiresAt` passes. It must be after now and at most 366 days ahead, or `share_expiry_invalid`.
- Either account is deleted. Erasure removes the shares she made or received, and the activity entries naming her as recipient. Group entries stay.
- You remove `share` from the table. Its shares stop at once and the next boot deletes them.

Her data export (`GET /api/account/export`) lists her shares under `recordShares`, without the name or address of who made them. A share to her group is not listed.

## The API

All routes need a signed-in session and answer `Cache-Control: no-store`.

| Route                                                      | Does                                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/tables/{table}/records/{id}/shares`              | Lists the record's live shares, to whoever may share it now, `full` recipients and admins, with `maxLevel`, the highest level the caller may give |
| `POST /api/tables/{table}/records/{id}/shares`             | Shares it with `{ email }` or `{ group }` at a `level`, with an optional `expiresAt`; the same recipient again changes her share (200, same id)   |
| `DELETE /api/tables/{table}/records/{id}/shares/{shareId}` | Removes one share (204)                                                                                                                           |
| `GET /api/shares`                                          | Lists the live shares naming the caller, as a person or through a group                                                                           |

A person recipient gets one mail naming the sharer, the record and the level, with a link to the record, unless the request sends `notify: false`. A group is not mailed.

:::details Refusals and limits

- An unknown record, one the caller cannot read, a table without `share`, another record's share and a caller who may not list shares all get the same `404`.
- `400`: `share_level_too_high`, `share_chain_too_long`, `share_expiry_invalid`, `share_recipient_unknown` (no account or group by that name), `share_recipient_self`. They are checked in that order.
- `409`: `share_limit_reached` past 25 shares on one record; `share_exists` when someone else's share already names the recipient. Only that sharer or an admin changes it.
- `429` with `Retry-After`: past 30 shares made or changed by one person in an hour, or after ten addresses she typed matched no account within an hour. A restart resets both counts.
- Naming one recipient twice at once makes one share.

:::

:::details Who sees share activity

Each share writes a `share` entry on the record's activity, each removal an `unshare` entry, naming who acted, the recipient and the level. Only an admin reads them, on `GET /api/activity` (`action=share`, `action=unshare`) and in the record's history.

:::
