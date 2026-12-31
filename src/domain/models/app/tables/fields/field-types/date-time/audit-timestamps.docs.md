# Audit Timestamps

> The `created_at`, `updated_at` and `deleted_at` dates Sovrium keeps on every record, and how to show them.

Use when the person asks: "show when each record was created", "sort by last modified", "show the creation date in Paris time", "keep the creation dates from our old system".

## Operation

No operation ships for this yet: edit the config below. Every table already has these dates; declare one only to reach it from the rest of the config (a grid column, a field permission).

## Config

```yaml
- { id: 1, name: created_at, type: created-at, timeZone: Europe/Paris, dateFormat: European }
- { id: 2, name: updated_at, type: updated-at }
- { id: 3, name: deleted_at, type: deleted-at } # empty while the record is not in the trash
```

<!-- sovrium:options CreatedAtFieldSchema -->

<!-- sovrium:options UpdatedAtFieldSchema -->

<!-- sovrium:options DeletedAtFieldSchema -->

## Constraints

- Sovrium fills them. Soft delete works on every table without declaring anything: see **Records: Soft Delete and Restore**.
- They take the display options of `datetime` (`timeZone`, `dateFormat`, `timeFormat`, `weekday`, `format`) with the same meaning. The stored instant and the API answer do not change.
- Sovrium matches them by name, not type. `{ name: archived_at, type: deleted-at }` replaces nothing: the table keeps its own `deleted_at`, and `archived_at` is never written. Name them exactly `created_at`, `updated_at` and `deleted_at`.
- Refused with `400` (`Cannot write to readonly field '<name>'`), nothing written: a create, update, batch, import or upsert naming a `created-at`, `updated-at` or `deleted-at` field. Whatever the field's name, whether or not the table declares it, for every caller, admins included.
- Refused by `sovrium validate` and at start: a form question, an appointment's start or end, or `dateDependencies` bound to one of these dates, since the value would never be written. Bind a date field of your own.
- A field named `created_at`, `updated_at` or `deleted_at` with another type (such as `datetime`) is that same date, filled by Sovrium. An API request or page form sending a value for it is refused; elsewhere (an automation, a version restore) the value is dropped and the rest is written. `sovrium validate` warns; it is refused from 0.54.0. Use the type above, or another name.
- On a database an earlier version built, the next start gives these dates their default back. A record saved without one keeps none.
- A field closed to the reader answers as any other field closed to them.
- Trash and restore go through the delete and restore routes.
- To keep creation dates from another system, put them in the app's seed files: `sovrium seed` writes the `created_at` each row gives.

## Prove it live

`PATCH /api/tables/clients/records/1` with `{ "fields": { "created_at": "2020-01-01" } }` answers `400` `Cannot write to readonly field 'created_at'`.
