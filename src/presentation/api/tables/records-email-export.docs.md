# Emailing a List as a File

> A button that emails a table or view as a CSV or Excel file to one to ten people, with a message, under the sender's own permissions.

Use when the person asks: "email the registrations list to the organiser", "send this view as an Excel file", "a button to mail the export to my accountant", "share the list by email without giving access".

## Operation

No operation ships for this yet: put an `openEmailExport` button on a page. It opens a dialog that mails the file and calls `POST /api/tables/:tableId/export/email` with `{ to, format, view?, message? }`.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: registrations
    fields: [{ id: 1, name: full_name, type: single-line-text }]
    permissions: { read: [admin], export: [admin] }
    views: [{ id: everyone, name: Everyone }]
pages:
  - name: registrations
    path: /registrations
    components:
      - type: button
        content: Email this list
        action: { action: openEmailExport, table: registrations, view: everyone }
```

## Constraints on who may send

- The file is the sender's own export of the view, with her permissions. It goes from the instance's mail address, with her address as `Reply-To` once verified. A sent mail cannot be recalled.
- The route answers only when a page the sender may open has an `openEmailExport` for that table, view and format. With no such button, no route sends mail.
- The button shows only to signed-in accounts the table's `export` permission admits.
- `401` without a session. `404` to anyone no page admits, who may not read the table or view, whom `export` leaves out, who is impersonating, or on an instance that sends no mail.

## Constraints on limits

- The body takes `to`, `format`, `view` and `message`. Another name answers `400` naming it and nothing is sent. Without `view`, the whole table is sent.
- One to ten addresses of at most 254 characters, no line breaks, else `400`. A repeated address is mailed once. A message holds at most 2,000 characters.
- Per hour: 50 addresses per account, 200 per instance (shared by every sender), 3 mails to one address. Past that, `429` with `Retry-After`. Counts reset on restart and are per instance.
- At most `SOVRIUM_FEED_MAX_ROWS` rows and `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` bytes (10 MiB by default, 64 KiB to 25 MiB); a larger view answers `413`.
- Each send is audited as "Records emailed as a file", without the addresses.

## Prove it live

Signed in as an admin on `/registrations`, the button sends the file to one address; the console's audit log shows "Records emailed as a file".
