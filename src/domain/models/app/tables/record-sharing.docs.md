# Record Sharing

> Let a person share one record with another account or a group, at a level never above her own access, checked again on every request.

Use when the person asks: "let me share one budget with a colleague", "give an outside reviewer access to just this record", "share this project with the finance group so they can comment", "let people share their own records".

## Operation

No operation ships for this yet: edit the config below. Once declared, people share at run time from a record sheet or the sharing API: **Record Sharing API**.

## Config

```yaml
tables:
  - name: budgets
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions:
      read: [admin, member]
      comment: [admin, member]
      update: [admin, member]
      share: [admin, member] # who may share a record she can read
```

## Constraints on declaring it

- Sharing is off on every table until `permissions.share` is declared, admins included. A person in it gives one account or one declared group access to one record.
- A share is data the server stores, never config. `share` cannot be `all`, and cannot name a role or group `read` does not admit.
- Levels: `view` reads the record; `comment` also reads its comments and adds her own; `edit` also changes its fields; `full` also shares it further, and changes or removes its shares.
- No level deletes, trashes, restores, duplicates, exports or prints.
- A person gives at most what she holds: `comment` needs her comment permission, `edit` her update permission, `full` both update and share. On a table without row rules, that is what her account's role or a group gives her.

## Constraints on what a recipient sees

- A share works only while its sharer still holds the access it gives. Demote, ban or remove the sharer, or trash the record, and her shares stop at the next request. Restore the access and they work again.
- The recipient stays herself. She reads only the fields her own role and every sharer up the chain may read, masked where any of them reads it masked.
- A write-only field is never shown. A link, and any lookup, rollup or count through it, shows only when her own role reads the linked table. A file field shows only when her own role reads its bucket. A formula shows only when every field it reads is shown.
- A share made by a `full` recipient is capped by her access in turn. Lower one link and every share below it lowers; remove it and they stop.
- A record passes on at most three shares deep; a fourth answers `share_chain_too_long`.
- What a share opens and how it shows in pages: **Shared Records in Pages**.

## Constraints on how a share ends

- Its sharer, anyone who may list the record's shares, an admin, or its person recipient removes it.
- `expiresAt` passes. It must be after now and at most 366 days ahead, or `share_expiry_invalid`.
- Either account is deleted. Erasure removes the shares she made or received, and the activity entries naming her as recipient. Group entries stay.
- You remove `share` from the table. Its shares stop at once and the next boot deletes them.
- Her data export (`GET /api/account/export`) lists her shares under `recordShares`, without the name or address of who made them. A share to her group is not listed.

## Prove it live

As a member, `POST /api/tables/budgets/records/<id>/shares` with `{ "email": "<viewer address>", "level": "view" }` for a `viewer`, whose role cannot read `budgets`; signed in as that viewer, `GET /api/shares` lists the share and `GET /api/tables/budgets/records/<id>` answers `200`.
