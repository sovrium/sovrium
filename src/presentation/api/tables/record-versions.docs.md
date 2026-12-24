# Record Versions

> Bring a record back to an earlier version from its history, and name a version so it is easy to find again.

Use when the person asks: "undo the changes made to this plan yesterday", "go back to the version before the board review", "name this version", "restore the old price".

## Operation

No operation ships for this yet: call the routes. A version is the record just after a create, an update or a restore. Restoring writes it back as a new update, with no body; the answer is the record plus `restoredFrom`, `restoredFields` (what was written) and `skippedFields` (what differed but was not written).

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/plans/records/42/history/4f1d0c52-8a3b-4c7e-9b61-2d5e7a9c0f13/restore
curl -b cookies.txt -X PUT http://localhost:3000/api/tables/plans/records/42/history/4f1d0c52-8a3b-4c7e-9b61-2d5e7a9c0f13/label \
  -H 'content-type: application/json' -d '{"label":"Before the board review"}'
```

## Constraints on restore

- A restore is judged exactly as a `PATCH` of those values.
- Never written back: the id, autonumbers, created, updated and deleted stamps, computed and AI fields (they recompute), attachments, signatures, buttons, write-only fields, many-to-many and one-to-many links, fields the config no longer declares, and fields you may not read or write.
- A write-only field is recorded masked (`***`), so no version holds its value.
- A version equal to the record today answers `200` with an empty `restoredFields` and adds no entry.
- A lock or approval freeze answers `409`, as does a `unique` clash. A version of a locked record can still be named.
- Without a session: `401`. A record you may not read or update, a trashed record, an unknown or expired entry, or an entry of another record: `404`.
- An entry a deletion left answers `400`; restore the record from the trash instead.

## Constraints on labels

- A label holds up to 100 characters; `null` or empty text removes it. Over 100 characters, or not text, answers `400`.
- `GET …/history?named=true` lists only named versions. Named versions are kept one year, like every entry.
- A label is part of the record's history, not the namer's account: it stays when that account is erased, and goes when its entry does.

## Prove it live

After the restore, `GET /api/tables/plans/records/42` shows the old values, and its history ends with a new `update` entry.
