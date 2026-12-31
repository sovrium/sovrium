# Removing the Sample Data

> Take the sample records and sample accounts out of an app with `sovrium seed --remove`, and keep every record you added.

Use when the person asks: "remove the sample data", "start with my own records", "delete the demo clients but keep mine".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium backup               # a copy: the removal cannot be undone
$ sovrium seed --remove --dry-run
Remove 24 sample records and 5 sample accounts?
  deals: 16 (2 changed since they were added)
  companies: 5
  people: 3
  accounts: 5 (they can no longer sign in)
3 stay, because records of yours are linked to them (companies: 2, people: 1). They become yours.
2 of your records name one of these people, and will name nobody.
$ sovrium seed --remove --yes
Removed 24 sample records and 5 sample accounts.
```

Without `--yes` it asks once, and Enter keeps everything. With no terminal to ask in, it exits 1 and names `--yes`.

No page of the app shows which records are samples. The dry run counts them per table and does not name them; add `--report samples.json` for the same counts in a file.

## Config

Records the app needs on its first real day are not samples. Say so at the top of their seed file, before seeding:

```yaml
# seed/vat_rates.yaml
sample: false
records:
  - key: standard
    fields: { name: Standard, rate: 20 }
```

In a `.jsonl` file, `"sample": false` goes in the header line. A file that says nothing holds samples.

## What goes

- Every record `sovrium seed` or an `app/seed` action created, changed since or not, the bin included, with its comments, links and attached files. No automation runs, no webhook is sent.
- Every account `seed/users.yaml` created, signed out and deleted with the access given to it.
- The activity log keeps one entry: how many records per table, how many accounts.

## What stays

- Every record you added, `sovrium import` brought in, or `--mode upsert` only updated.
- A sample record one of yours is linked to, with the samples that one is linked to. They are yours once the others are removed.
- A setting (`sample: false`) keeps a sample it points at. A sample it is only joined to by a many-to-many link goes; the setting stays.
- A record of yours that names a sample account, or that you wrote signed in as one. It then names nobody. So does a comment, which keeps its words.
- An account given another email address since: it is somebody's own.

## Constraints

- An app seeded by a version without `--remove` has none to remove: its samples cannot be told from your records. Delete them in the app.
- `nora@example.com stays: the app would have no administrator.` Make yours with `sovrium admin create`, then run it again.
- `2 sample accounts stay: the app has no sign-in.` Put `auth` back, then run it again.
- A picture a removed record's text shows, attached to no removed record, stays in its bucket.
- An account stays while one of your records names it in a required `user` field. Name someone else there, then run it again.
- Required in an app declaring `auth.organizations`: `--organization <id>`. Only that organisation's samples go; an account that belongs to another one too stays.
- Refused beside `--mode`, `--table`, `--as`, `--dir`, `--today`, `--request`, `--baseline`, `--app` and `--remote`: it takes `--yes`, `--dry-run`, `--report` and `--organization` only.
- `sovrium seed` run afterwards fills the empty tables again.

## Prove it live

`sovrium seed --remove --dry-run` answers `No sample records to remove.`, and the app lists only your records.
