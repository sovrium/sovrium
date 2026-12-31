# The Record Sheet

> A `sheet` bound to a record: a panel opened from a table row that shows and edits its fields, creates a record, and keeps its address shareable.

Use when the person asks: "open the contact in a side panel when I click the row", "let me edit the client without leaving the list", "add a New contact panel", "send a link that opens this record".

## Operation

No operation ships for this yet: edit the config below.

## Config

Give a `sheet` a `dataSource` and it shows one record: a control per field, saved back through the records API. Reference: shadcn/ui Sheet.

```yaml
tables:
  - name: contacts
    fields:
      - { id: 1, name: full_name, type: single-line-text }
      - { id: 2, name: email, type: email }
pages:
  - name: contacts
    path: /contacts
    components:
      - type: table
        dataSource: { table: contacts }
        onRowClick: { action: openSheet, component: contact-detail }
      - type: sheet
        id: contact-detail
        dataSource: { table: contacts }
        title: $record.full_name # follows the open record
        recordFields: # leave out to show every field
          - { name: full_name, type: single-line-text }
          - { name: email, type: email }
```

<!-- sovrium:options type:sheet depth=3 -->

## Constraints on fields and saving

- Each reader sees only the fields they may read, and edits only those they may write (**Table Permissions**). A reader who may change none gets no Save button.
- Save sends only the fields that changed, and refuses a required field left blank.
- A sheet with no `title` is headed by its record's first text field holding a value; with no text value, by the table's `label` and its id: "Quote 3".
- With neither `recordFields` nor `related`, the sheet lays out the whole table: tabs for Details, Activity, Comments (when the table declares `comments`) and Access (for an admin, on a table in `auth.scopeTables`). Under the fields, "Linked from" lists the records pointing at it.
- Its header holds one row of icon buttons: Previous and Next when the sheet steps through a list, More actions, and Close. More actions offers Copy link first, then Export as CSV, and Delete for a reader the table lets delete.
- The footer shows Save, and once a field is edited, Discard changes, which closes the sheet and drops the edit. `drawerSize` sets the width; without it a record sheet is 32rem wide.
- While a field holds an unsaved edit, or a create sheet holds a typed value, Escape, a click outside, Close, Previous and Next first ask "Discard changes?". Keep editing returns to the edit; Discard drops it, and a new record is not created. Save never asks.

## Constraints on the address and errors

- Opening a sheet writes `?record=<id>&drawer=<sheet id>` into the address, so a copied link reopens it. On a page with several record sheets, a bare `?record=<id>` opens the first one declared: add `&drawer=<sheet id>`.
- `&tab=activity` opens a tab. On a page whose `query` declares its own `tab`, the sheet uses `&drawerTab=activity` instead.
- `?record=new`, or an `openSheet` button with no record, opens it empty to create one; the button shows only to readers the table lets create.
- A missing record and one the reader may not read both say "This record could not be found." (`sovrium.recordDrawer.notFound`).
- A failed read is retried once, then says "This record couldn't be read." with a Retry (`sovrium.recordDrawer.readFailed`, `sovrium.recordDrawer.retry`). No field and no Save show until the record arrives.
- A save refused as not found or forbidden says "You can't change this record, or it no longer exists." and keeps the sheet open.
- A save that gets no answer, the connection lost, says "Your change was not saved: the connection was lost." (`sovrium.write.offline`), keeps what was typed, and is not sent again by itself. Every refusal said in one sentence shows just above Save.
- `type: record-drawer` is the old name. Rename it `sheet` and keep every key.

## Prove it live

Open `/contacts` and click a row: the sheet opens, headed by the contact's name, and the address ends in `&drawer=contact-detail`. Reload: the same sheet reopens.
