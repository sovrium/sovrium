# Console Pages for Records, Runs and Submissions

> What the console's records, run history and form submission pages show, and where the old addresses of those pages now lead.

Use when the person asks: "where do I see the records in the admin", "show me the form answers people sent", "why did my automation fail", "where did the tables page go".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - id: 1
    name: tickets # adds Records, opening on tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
automations: [] # the same as no automations: no Runs page
```

## Constraints on records

- `/_admin/records` (with `tables`) opens on the first table. `/_admin/records/:table`: find, sort, filter, open a row in a drawer (Access and, for an administrator, Permissions tabs), **Add a record**, **Import a file**, **Download a copy**.
- `/_admin/records/:table/:id`: one record on its own page, read-only, as the records API returns it to you. **More** opens it in the drawer. A record or table that does not exist answers the console's Page not found.
- In an app declaring `auth.organizations`, the list and the page of a customer table name the organisation of each record. The list filters on one, or on the erased ones, and **Download a copy** holds what it keeps. You read these records and change none: their people do, in the app. A table in `sharedTables` keeps the pages above.
- On a record page, a value copied or counted from a record you may not read is left out, and a write-only field reads set or not set.

## Constraints on runs and submissions

- `/_admin/runs` (with `automations`): run history, newest first, refreshing every few seconds. Search and filter by automation and status; **Filters** holds trigger, period and **Show routine runs**. A second tab pauses an automation and marks **Needs setup** with its placeholders.
- `/_admin/runs/:id`: status, timing, what started it, the error and a Retry when it failed, each step with its log and data, and links to the record it touched.
- `/_admin/submissions` (with `forms`): the forms, with submission counts and completion rates. `/_admin/submissions/:form`: who sent each submission and its first answers, masked until **Reveal answers**; **Download a copy**; analytics on a second tab.
- The submissions inbox lists only answers sent through the form. Rows imported or seeded into the form's table are records of that table.

## Constraints on addresses that moved

Old addresses answer a permanent redirect, query string kept, so bookmarks still land. Under `/_admin`: `/tables` → `/records`; `/tables/{table}/access/{record}` → `/records/{table}?record={record}&tab=access`; `/forms` → `/submissions`; `/buckets` → `/files`; `/agents` → `/conversations`; `/automations` → `/runs` and `/automations/runs/{id}` → `/runs/{id}`; `/pages` → `/analytics`; `/users/invitations` → `/users?tab=invitations`. `/tables/{table}`, `/forms/{form}`, `/buckets/{bucket}` and `/agents/{agent}` keep their last segment. A caller the console would not serve gets `404`, not the redirect.

## Prove it live

```bash
curl -s -o /dev/null -w '%{redirect_url}\n' -H 'Cookie: <admin session>' http://localhost:3000/_admin/tables/tickets
```

It prints the records address of `tickets` (`/_admin/records/:table`), and that page lists the tickets.
