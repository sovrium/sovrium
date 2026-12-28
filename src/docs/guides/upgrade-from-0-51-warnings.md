# Upgrade from 0.51: warnings refused from 0.53.0

> The seven configs and settings Sovrium 0.52.0 still starts with a warning, each with its fix, and what an app that adds customer organisations must correct first.

Use when the person asks: "what must I fix before 0.53?", "my server prints a warning about AUTH_SECRET", "the link I import by id is refused".

## Operation

No operation ships for this yet: correct each place `sovrium validate` or the start names. A new secret comes from:

```bash
sovrium secret generate auth
```

## Upgrading from 0.51: the seven warnings

0.51 said 0.52.0 would refuse these. They still start, with the same warning, for one more release.

- **An `AUTH_SECRET` shorter than 32 characters, or published in examples.** Generate one. Replacing it signs everyone out.
- **A `defaultRole` that administers the app.** Give new accounts `member`, or a role below `admin`.
- **An empty `confirm` on a bulk action.** Write the question, or remove the key.
- **`maxEventsPerDay` on an `event-calendar`.** Remove it.
- **A `$design.colors.<name>` the design does not declare.** Declare it.
- **A template holding a data component, placed in a card.** Place the component on the page.
- **A `created_at`, `updated_at` or `deleted_at` field of another type, or a form, an appointment or a date dependency that writes one.** Declare it as `type: created-at`, and write a field of your own.

## Upgrading from 0.51: an app that adds `auth.organizations`

Without this key, nothing here applies. In an app that declares it:

- On PostgreSQL, saving a run can wait while an organisation is being erased. The erasure asks for its turn up to 10 times, half a second apart, for about 25 seconds in all, and each time holds a save back for about 2 seconds at most. So one save waits about 2 seconds, and a run that saves again and again meanwhile about 20 in all. If its turn never comes, the erasure fails and the organisation stays closed: run it again to finish. On SQLite, nothing waits for this.
- A link names a record by its id exactly as the API writes it. The same UUID in capitals or without hyphens, or a number with zeros before it, is refused as an unknown id and nothing is stored. Correct the ids in your imports and programs first. Links to a table listed under `sharedTables` are not concerned.
- Erasing an organisation empties the past runs of an `organizations: all` automation that totalled over every organisation, or whose agent read across them, and cancels one that waits for an approval. To keep the figures of a nightly report, save them in a record of a shared table; to keep its approval, ask before the total.

## Prove it live

`sovrium validate app.yaml` and `sovrium start` print none of these warnings.
