# View Access and Feeds

> Decide who may open a view, open one to visitors without an account, and publish a view as a file a spreadsheet reads live.

A view answers the table's readers. Give it its own `read` grant to open it to other roles, or `public: true` for visitors.

```yaml
tables:
  - id: 1
    name: campaigns
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
      - { id: 3, name: deadline, type: date }
      - { id: 4, name: owner_email, type: email }
      - { id: 5, name: disabled, type: checkbox }
    permissions:
      read: [admin, member]
    views:
      - id: open_campaigns
        name: Open campaigns
        fields: [name, status, deadline] # a public view must list its fields
        filters:
          and:
            - { field: disabled, operator: isFalse, value: false }
        sorts:
          - { field: deadline, direction: asc }
        permissions: { public: true }
```

A visitor reads the enabled campaigns' name, status and deadline, never `owner_email`:

```
GET /api/tables/campaigns/views/open_campaigns/records
```

## Granting a view

`read` replaces the table's `read` for this view, so it may admit roles the table refuses. Field grants and row rules still apply.

```yaml
permissions: { read: [admin, group:sales] }
```

:::details Who gets refused, and what a visitor sees

- `read` takes `'all'`, `'authenticated'`, or roles and `group:<name>` entries. `read: 'all'` means every signed-in role; only `public: true` admits visitors.
- Writes stay on the table's permissions.
- A caller the view does not admit gets `404`, as for a view that does not exist.
- `GET /api/tables/:t/views` answers the table's readers and lists only the views the caller may open.
- A visitor's own `filter` only narrows the view. A filter or sort on a column the view does not list is refused.
- On a table with `rowLevelPermissions`, a visitor gets the rows a rule without `$currentUser` keeps for everyone. A rule naming `$currentUser` keeps none for her.

:::

## Hidden fields in a view

A view still filters and sorts on a field its reader may not read. She sees the rows, never the field.

:::details What a reader sees of a hidden field

- A view never groups by such a field for her: she gets it ungrouped.
- The definition a view serves keeps only the fields she may read, in its `fields`, filters, `sorts` and `groupBy`. A filter value on a column she may read is shown as written.
- `sovrium validate` names each view that filters or sorts on a field some readers may not read, and who they are. The config still loads.

:::

## A view a spreadsheet reads live

A view with a `feed` is published as a file a spreadsheet links to and refreshes on its own schedule:

```yaml
views:
  - id: everyone
    name: Everyone
    feed: { readAs: feeds@acme.example, key: $env.REGISTRATIONS_FEED_KEY, formats: [csv, xlsx] }
```

In Google Sheets:

```
=IMPORTDATA("https://app.example.org/api/tables/registrations/views/everyone/feed.csv?key=…")
```

The feed holds what the `readAs` account's export of the view holds. Give it an account of its own.

The address is a secret. Change the key when someone who had it leaves; after a restart the old address answers `404`.

:::details Other spreadsheets and what a feed does not do

- In Excel use Power Query "From Web"; in LibreOffice, "Link to External Data". `feed.xlsx` answers a one-sheet workbook when `formats` lists `xlsx`.
- Sovrium does not push to the spreadsheet, and it cannot write back.
- Anyone with the address reads what `readAs` reads, and the spreadsheet's vendor sees it.

:::

:::details When a feed answers 404 or 429

- Every refusal is the same `404`: an unknown view, no feed, an unlisted format, a wrong or missing key, an unset variable, and a `readAs` account that is missing, banned, unverified, without a declared role, off an allowed domain, held for two-factor enrolment, or not admitted by the table's `export` permission.
- A key under 32 characters refuses the boot, naming the variable.
- Refusals share one budget per client address, 60 a minute, then `429`.
- A feed answers one read at a time (a second gets `429` with `Retry-After: 1`) and 60 reads a minute, then `429`. A wrong key never spends them.
- An answer holds at most `SOVRIUM_FEED_MAX_ROWS` rows (50,000 by default, 1 to 200,000). A cut answer carries `X-Sovrium-Feed-Truncated: true`, which a spreadsheet cannot read, so keep the view narrower.
- The table in the address may be its id, name, or database name (`workshop_registrations`), which needs no space in a formula.
- A signed-in browser's cookies change nothing, and the request log writes `key=[redacted]`.

:::

## Configuration

<!-- sovrium:options ViewPermissionsSchema -->

<!-- sovrium:options ViewFeedSchema -->
