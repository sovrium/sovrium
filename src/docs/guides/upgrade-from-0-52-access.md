# Upgrade from 0.52: roles and row rules

> Which role counts on a table and on one record in Sovrium 0.53, and how a row rule reads a time, a date, a number, a link or an empty value.

Use when the person asks: "she can no longer change this record", "my row rule finds nothing since the update", "the rule accepts another day now", "a field left the table's definition".

## Operation

No operation ships for this yet: compare each table's `rowLevelPermissions` with the points below, then edit the config.

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: caseworker, level: 40 }]
  scopeTables: [families]
tables:
  - name: families
    fields: [{ name: name, type: single-line-text }, { name: visit_on, type: date }]
    permissions: { read: authenticated, update: [admin, caseworker] }
    rowLevelPermissions: # a role given on one record counts because this is here
      read: { when: { field: id, operator: in, value: $currentUser.assignments.families } }
```

## Upgrading from 0.52: which role counts

- **On a table without row rules, and on an outside table without row rules, a person holds what her account's role and her groups give her.** A role given on one record through `user_access` counts on tables that declare `rowLevelPermissions`. To let her in elsewhere, name her account's role or a group in the table's `permissions`.
- **On a table with row rules listed in `auth.scopeTables`, someone given a role on some records can change, delete or restore only those records under that role.** For any other record, her account's own role and her groups decide. Add the record to her grant, or name her account's role in `permissions`.
- A batch naming one record she may not write is refused whole.
- **The definition of a table or a view names a lookup, a rollup or a count only to a reader who may read what it copies.** Add her role to the `read` of the copied field and of its table.

## Upgrading from 0.52: how a row rule reads a value

- **A rule on a time, a date, a date and time, a checkbox, a link or a number gives the same answer in a list and on one record**, however the value is written: `17:30` is `17:30:00`.
- **A create or change rule on a date judges the day the record keeps**: the day in the field's `timeZone` if it has one, otherwise in `SOVRIUM_TIMEZONE`. An app that sends full instants near midnight may see a write accepted or refused differently: send the day, such as `2026-12-31`.
- **`neq ""` means "is filled in" on a text or a choice only.** On a time, a duration or a link it matches no record. Rewrite such a rule: on a link, `neq 0`; for a time or a duration, on a choice that says the same.
- **A rule value that cannot be read as the field's type matches no record**, under `neq` too. A moment with an offset of 16 hours or more counts as unreadable.
- These four points leave out a column whose type is declared under `postgres.columns`.

## Prove it live

Signed in as someone with a role on one record, change that record, then another: the second answers `404` unless her account's role or a group lets her write it.
