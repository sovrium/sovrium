# Shared Records in Pages

> What a share opens for its recipient, which page components show a shared record, the record sheet's Share dialog, and what happens when a share ends while the record is open.

Use when the person asks: "add a Share button to the record page", "why doesn't the shared record show on my board", "can she edit the record I shared", "what can someone do with a record I shared".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: budgets
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions: { read: [admin, member], update: [admin, member], share: [admin, member] }
pages:
  - name: budgets
    path: /budgets
    access: { require: authenticated }
    components:
      - { type: table, dataSource: { table: budgets } }
      - { type: sheet, id: budget-detail, dataSource: { table: budgets }, share: true } # a Share button
```

## Constraints on what a share opens

- It opens the record's read, its update (`PATCH` and the edit form), and its place in the table's records list.
- From `comment` up, it opens the approved comments: read, add, mark read, edit or delete her own. Moderation and mention lists stay by her own role.
- In the list, a search finds a shared record only through the fields it shows. A list filtering or sorting on a hidden field, or asking for figures or groups, leaves it out. It carries no unread count and `expand` embeds nothing.
- An `edit` change may name only fields she and every sharer may write, and must keep the record inside each sharer's row rule. Otherwise it answers `404` and writes nothing.
- The change, a comment and the activity entry are recorded under her name.
- A share only adds access. Someone whose own row rule hides the record still reads, lists and changes it through a live share.
- Every other route answers as if she had no share: delete, restore, duplicate, export, print, history, batch, upsert, import, views, search, aggregates, realtime, the console, MCP, automations and AI.

## Constraints on pages

- A share never opens a page. On a page she may open, a table component and a record sheet bound to the table also show her shared records. A list, board, gallery or calendar does not.
- A page sends none of a shareable table's records with its markup, for any reader. Its components show their loading state, then read once the page has loaded.
- Her sheet opens at her level: read-only below `edit`, with « Shared with you · {level} » under its title.
- A record sheet declaring `share: true` draws a Share button for whoever may list the record's shares. The dialog shares with an address, or a declared group, at a level up to the highest she may give, until an optional date. It always mails a person recipient when the instance sends mail.
- People with access lists each share with Remove, and its level to change where she made it or is an admin.
- When her share ends while the record is open, Save is refused, nothing is written, her typing stays, and the sheet says « You no longer have access to this record. ».

## Prove it live

Open a budget's sheet on `/budgets` as a member: its header shows Share. Share at `view` with a viewer; signed in as that viewer, the sheet opens read-only with « Shared with you · view ».
