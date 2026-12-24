# Duplicating a Record

> Copy a record, optionally with its child records, from a script or from a row action on a page.

Use when the person asks: "duplicate this project with its tasks", "copy last month's quote", "a button that clones the row", "start a new record from an old one".

## Operation

No operation ships for this yet: call `POST /api/tables/{table}/records/{id}/duplicate`, or put the button below on a page. It answers `201` with the copy, plus `duplicatedFrom` and `children`. `fields` replaces copied values; `children` copies linked child records too.

```json
{ "fields": { "code": "HBS-2" }, "children": [{ "table": "tasks", "field": "project" }] }
```

## Config

```yaml
tables:
  - name: projects
    fields: [{ id: 1, name: code, type: single-line-text }]
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects, mode: single, param: id }
    components:
      - type: button
        content: Duplicate
        action:
          type: fetch
          method: POST
          url: /api/tables/projects/records/$record.id/duplicate
          onSuccess: { type: toast, message: Duplicated }
```

The same `action` works as a row action on a grid, which then shows the copy on its own.

## Constraints on the copy

- The copy gets a new id, autonumber and timestamps; its formulas, rollups, lookups, counts and AI fields recompute.
- Attachments, signatures, buttons, sheets, write-only fields and colours set by hand are never copied. A field you may not read takes its default. A link is copied only to records you may read.
- A copied `unique` value collides with `409`; send a new value in `fields`.
- `children` names up to five many-to-one links pointing at the duplicated table. A child's unique fields take their defaults, and grandchildren are not copied.
- Over 500 children answers `422` ("A record can be duplicated with at most 500 child records"). An entry that is not such a link answers `400`.
- The copy and its children are stored together or not at all. A child's unique clash answers `409` only when you may read every record holding the value, else `404`.

## Constraints on who may duplicate

- A record you may not read, a deleted record, or a table or child table you may not create in answers `404`.
- With sign-in, you must be signed in. Without it, a visitor may duplicate on a table open to everyone, within the create limits (10 per address and 1,000 per table every 60 seconds), then `429`.

## Prove it live

`POST /api/tables/projects/records/7/duplicate` with the body above answers `201`; the copy's `duplicatedFrom` is `"7"` and `children` lists the copied tasks.
