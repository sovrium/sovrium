# Importing Again Without Losing Edits

> In an app with an `import.yaml`, a second import of the same source writes only what changed there. The app's own edits stay.

Use when the person asks: "bring in what changed in my old tool since last week", "import again without losing my edits", "I still use both for now", "why did the import leave that value alone".

## Operation

No typed operation runs an import: use the command, with the same source as the first time.

```bash
sovrium import ./people.csv --config app.yaml                   # preview: what is new, changed or kept
sovrium import ./people.csv --config app.yaml --write --apply   # put it in the app
```

## Config

Rows with no id of their own need a column that tells them apart, in `import.yaml`:

```yaml
words: { contacts: { names: [people] } }
decisions:
  - from: people.csv
    source: people
    into: contacts
    identifiedBy: Email # a column with a different value on every row
    fields: { Name: name, Email: email }
```

The import sets `identifiedBy` itself when a column fills a `unique` field of the app.

## What stays and what changes

- Changed in the source only: written.
- Changed in the app only: kept.
- Changed on both sides: the app's value is kept, and the report shows the source's once.
- Emptied in the source: emptied in the app, unless the app changed it.
- Deleted in the app: not brought back. Gone from the source: kept in the app.
- A field or table taken out of the app: left out. To have it back, take its line out of `decisions` and import again.
- A choice taken out of a field: added again only when a record being written has it.
- Records added by their name alone, such as the companies a list of people named, receive their details when their own list is imported.

## Constraints

- Left out: a sheet where nothing tells one row from another, once its rows are in the app. Set `identifiedBy`.
- What was last imported is kept in `.sovrium/import/last/`, one folder per database. It holds personal data: never commit it. The import adds `.sovrium/` to `.gitignore`.
- Without that folder, no value of the app is written over, and the report lists each difference.
- `--write` alone changes files, not the app: the next import does not count it.
- `sovrium seed --dir seed/import --mode upsert` compares nothing and writes every value of the source. Use `sovrium import --apply`.
- After restoring a database from an older backup, delete `.sovrium/import/last/` first. Records added since that backup would count as deleted.
- In an app with no `import.yaml`, importing again writes the source's values over the app's.

## Prove it live

Run the import twice. The second report says `nothing changed` for each table, and a phone number edited in the app in between is still the edited one.
