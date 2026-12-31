# The Sample Records of an App Are Removed in One Command

> **Feature Area**: CLI - `sovrium seed --remove`
> **Parent story**: [US-CLI-SEEDING-DATA](../seeding-data.md)
> **Source**: `src/cli/commands/seed.ts` and `src/cli/commands/seed/` (the verb and its flags); `src/domain/models/seed/seed-file.ts` (`sample`)
> **E2E Specs**: `specs/cli/seeding-data/remove-sample-records.spec.ts` **Decision**: DEC-2166, DEC-1894

---

## Overview

An app made from a ready-made template opens full: companies, people, deals, invoices. That is what makes it readable on the first day. On the second, those records stand between the person and her own.

`sovrium seed --remove` takes out the records the seed put there, and nothing a person wrote. It says how many first, table by table, and asks once. The people the samples are about go with them: their accounts could sign in.

---

## US-CLI-SEEDING-DATA-REMOVE-SAMPLE-RECORDS: Take Out the Sample Records, Keep Mine

**As a** person who tried an app with its sample records and now wants to work in it,
**I want to** remove every sample record in one go and keep those I added,
**so that** the app holds my business and nothing else.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-SEED-SAMPLE-001        | `sovrium seed --remove --yes` deletes for good every record `sovrium seed` created, and none a person added, on SQLite and PostgreSQL; the run says how many went, and a second one says there is none left                                                              | ✅     |
| CLI-SEED-SAMPLE-002        | Before anything goes, the run says how many records it will remove, in total and per table, and how many of them were changed since they were added; `--dry-run` stops there and writes nothing                                                                          | ✅     |
| CLI-SEED-SAMPLE-003        | With nobody to ask and no `--yes`, the run exits 1, saying so, and removes nothing                                                                                                                                                                                       | ✅     |
| CLI-SEED-SAMPLE-004        | A sample record that a person's own record is linked to stays, with the sample records it is itself linked to; the run counts them apart, and they are no longer sample records afterwards                                                                               | ✅     |
| CLI-SEED-SAMPLE-005        | A seed file marked `sample: false` holds the app's own settings: its records are not counted and stay                                                                                                                                                                    | ✅     |
| CLI-SEED-SAMPLE-006        | Records brought in by `sovrium import` (`seed/import/`) and records a replay only updated are not sample records, and stay                                                                                                                                               | ✅     |
| CLI-SEED-SAMPLE-007        | A sample record in the bin goes with the others; a person's own record in the bin still keeps the sample record it is linked to                                                                                                                                          | ✅     |
| CLI-SEED-SAMPLE-008        | The comments and the files of a removed record go with it, and those of a record that stays are untouched                                                                                                                                                                | ✅     |
| CLI-SEED-SAMPLE-009        | The activity log holds one entry for the removal, by the command line, with the number of records per table                                                                                                                                                              | ✅     |
| CLI-SEED-SAMPLE-010        | `--report <file>` writes the same counts as JSON: removed, changed and staying, in total and per table                                                                                                                                                                   | ✅     |
| CLI-SEED-SAMPLE-011        | In an app serving several organisations, `--organization <id>` is required and only the sample records of that organisation go                                                                                                                                           | ✅     |
| CLI-SEED-SAMPLE-012        | `--remove` beside `--mode`, `--table`, `--as`, `--dir`, `--baseline`, `--app` or `--remote` is refused, naming the flag, and removes nothing                                                                                                                             | ✅     |
| CLI-SEED-SAMPLE-013        | The accounts the seed created are signed out and deleted with the records, the access given to them included; an account that was there before the seed is not one of them                                                                                               | ✅     |
| CLI-SEED-SAMPLE-014        | An account given another email address since stays, and is the person's from then on; a record of the person's that a removed account wrote or is named in stays and names nobody, counted before the yes, on SQLite and PostgreSQL                                      | ✅     |
| CLI-SEED-SAMPLE-015        | While the app has no other administrator, those among the sample accounts stay, the run naming them and the command that makes one; run again afterwards, it takes them                                                                                                  | ✅     |
| CLI-SEED-SAMPLE-016        | What a load stopped halfway left is removed as a whole one is, and the removal still finds something to remove when only accounts are left                                                                                                                               | ✅     |
| CLI-SEED-SAMPLE-017        | The files that go are those attached to a removed record; a file that its text merely shows, attached to no record, stays, whoever put it there                                                                                                                          | ✅     |
| CLI-SEED-SAMPLE-018        | In an app whose sign-in was taken out, the sample accounts stay, the run saying how many and why; once sign-in is back, the same command takes them                                                                                                                      | ✅     |
| CLI-SEED-SAMPLE-019        | A sample record joined to a setting of the app (`sample: false`) by a many-to-many link goes with the others and is not counted as staying, whichever side holds the link; the setting stays; a setting that points at a sample still keeps it, on SQLite and PostgreSQL | ✅     |
| CLI-SEED-SAMPLE-REGRESSION | A person tries an app with its sample records, adds her own, reads what will go, and removes the samples in one go                                                                                                                                                       | ✅     |

### What a person reads

```console
$ sovrium seed --remove
Remove 24 sample records and 5 sample accounts?
  deals: 16 (2 changed since they were added)
  companies: 5
  people: 3
  accounts: 5 (they can no longer sign in)
3 stay, because records of yours are linked to them (companies: 2, people: 1). They become yours.
2 of your records name one of these people, and will name nobody.
Your own records stay. This cannot be undone: `sovrium backup` first keeps a copy.
Remove them? [y/N]
```

Tables carry the name the app gives them. After a yes: `Removed 24 sample records and 5 sample accounts.`, each half left out when it counts none, and one said as one (`1 sample account`). With neither: `No sample records to remove.`, and exit 0. An administrator who stays has a line of her own: `nora@quillmoor.example stays: the app would have no administrator. Make yours with sovrium admin create, then run this again.` In an app that no longer has sign-in: `2 sample accounts stay: the app has no sign-in. Put it back, then run this again.`

### What counts as a sample record

- **A record `sovrium seed` created from `seed/`**, whoever is named as its author, and one the `app/seed` action created. The run notes it as it creates it, beside the records and never in them: no column is added to a table. No page of the app shows which records are samples: the dry run counts them, table by table, without naming them.
- **Not** a record of `seed/import/` (the person's own data, moved from another tool), nor one `--mode upsert` found and updated (it was there before the seed).
- **Not** the records of a file that says `sample: false` at its top (or in the header line of a `.jsonl` file): the VAT rates, the opening hours, the list of networks. An app needs them on its first real day.
- **Changing a sample record does not make it yours.** It goes, counted among those changed. Linking one of your own records to it does: it stays.
- **An account `sovrium seed` created from `seed/users.yaml`**, noted in the same write. Not one that was there already, not the administrator the person made, and not one she gave another email address since: it became somebody's.

### What stays, exactly

A record of the person's keeps the sample record it points at, or that it is joined to by a many-to-many link, from either side. What a kept record itself points at is kept too, so nothing is left with a hole in it. A sample record that points at a record of the person's is not held by it: it goes, and the person's record stays whole.

A setting of the app (`sample: false`) is not the person's record: the seed wrote it, and its links to the samples. It keeps a sample it points at, which would leave it with a hole, and none it is only joined to by a many-to-many link: the list of networks stays, the posts published on them go. The links go with the posts.

An account is held by nothing: a record of the person's that names one stays and names nobody, whether in a field or as its author. Nothing she wrote goes with an account, even what she wrote while signed in as one of them. This is where the removal differs from the erasure of a person's account, which takes the records she wrote.

What hangs on what goes, goes: the links, the comments and the files attached to a removed record (a picture its text merely shows may be somebody else's, and stays); the sessions, the pending invitations and the access given to a removed account. A record that stays keeps its comments and its files; a comment by a removed account keeps its words and names nobody.

### Implementation References

- **Decision**: DEC-2166 (point 11 for `-019`)
- **Command**: `src/cli/commands/seed/flags.ts` (the flags), `src/cli/commands/seed/report.ts` (`--report`), `src/cli/runtime/confirm-prompt.ts` (the question)
- **The note of what was created**: written with the records, in `src/cli/commands/seed/create-rows.ts`
- **The header `sample`**: `src/domain/models/seed/seed-file.ts`, `src/domain/models/seed/seed-jsonl.ts`
- **Manual**: `src/cli/commands/cli-seed.docs.md`, `src/cli/commands/cli-seed-remove.docs.md`
- **E2E Spec**: `specs/cli/seeding-data/remove-sample-records.spec.ts`

### Notes

- **An app seeded by a version without this command carries no note.** Its sample records cannot be told from the others, and the command says there is none to remove, with the reason. It never guesses from the seed files: a person may have typed the same name.
- **Quietly.** As seeding does, a removal runs no automation and calls no webhook.
- **An app serving several organisations.** With `--organization`, the accounts noted for that organisation go, except one that belongs to another organisation too.
- **For good.** The records do not go to the bin; their comments, their files and what the engine keeps beside them go as in any permanent deletion.
- **`--mode replace` and a reset** drop the notes of the records they delete.
- **A bare `sovrium seed` afterwards seeds the empty tables again**: that is what it is asked.
- **In the desktop app** nothing calls this command (DEC-2182). A program reads `--report`: `{ dryRun, removed, changed, staying, tables, accounts: { removed, staying, named } }`, `named` being the person's records that will name nobody.
- **A run that finds nothing to take writes nothing**, even when samples stay because a record of the person's own is linked to them: they become hers only when a removal runs, and nothing on screen depends on it (DEC-2182 point 6).
