# `sovrium import` into the app's own tables

> **Feature Area**: CLI — migrate an app out of another tool: the records land where the app shows them
> **Schema**: `src/domain/models/import/import-match-file.ts` (the `import.yaml` file), `src/domain/models/import/import-match-report.ts` (the `match` section of the report)
> **E2E Specs**: `specs/cli/import/into-template.spec.ts`
> **Decision**: DEC-2078, DEC-2118 (two fields for one place, a name in two halves, a link its target does not settle, a name that becomes a link), DEC-2128 (what a later import remembers and leaves alone), DEC-2138 (any layout of the app file)
> **Siblings**: [tables](./tables.md), [data](./data.md), [starter pages](./starter-pages.md), [init from a source](../init-from-source.md)
> **Status**: `[x]` Complete

---

## Overview

A person starts from a sales template and brings the base she used until now. In an app that says nothing about its tables, the import writes hers beside the template's: the template's Contacts page stays empty while her contacts are on a second page, and a table of hers called Contacts stops the import altogether.

An app that says what its tables may be called elsewhere receives the records in its own tables. It says so in one small file, `import.yaml`, beside its config: the ordinary words, in English and French, for its tables, fields and choices. The import reads it, places what it recognises, adds what the person had and the app lacks, keeps apart what it cannot tell, and says all of it in plain words. It then writes what it decided under those words, so that the person, or the AI that helps her, can correct a decision and import again.

The file is what switches this on, whichever command runs the import: `sovrium init --from`, `sovrium import` or the desktop app. An app without it is imported into beside its own tables (`CLI-IMPORT-TABLES-005` still refuses a table of the same name).

### Inspiration

HubSpot, Pipedrive and Airtable's own CSV import all put a mapping screen between the file and the records: each column is matched by its name, and the person settles the rest by hand. The match by name is kept here; the screen is not, since the import must run from the command line with nobody in front of it. The recorded decisions take its place, and they are kept for the next import, which those screens ask again from nothing.

### The `import.yaml` file

At the project root, beside `app.yaml`. Its two parts have one writer each.

```yaml
# Written by the author of the app
words:
  companies:
    names: [company, account, accounts, client, clients, entreprise, société]
    fields:
      city: [town, ville]
    choices:
      status:
        Customer: [signed client, client signé]
  contacts:
    names: [person, people, client, clients, personne]
    fields:
      name: [full name, nom complet, first name + last name, prénom + nom]
      phone: [mobile, téléphone]
      company: [employer, entreprise, société]
    choices:
      role:
        Owner: [patron, propriétaire]

# Written by the import, followed by the next one
decisions:
  - from: airtable:appSales8RkWq2
    source: Contacts
    id: tblContacts000001
    into: contacts
    fields:
      Full name: name
      Phone number: phone
      Employer: company
      Dietary needs: dietary_needs
    choices:
      Role:
        Patron: Owner
        Sommelier: Sommelier
  - from: airtable:appSales8RkWq2
    source: Clients
    id: tblClients0000001
    into: clients # correct this to companies, and import again
    couldBe: [companies, contacts]
    fields:
      Name: name
      Town: town
```

| Key            | Meaning                                                                                                                                                                                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `words`        | Keyed by table name: `names` for the table, `fields` keyed by field, `choices` keyed by field then by choice. A table's own name and labels always match and need not be listed. In `fields`, a word with `+` in it, as in `prénom + nom`, names the source fields that make this one together, in the order they are read |
| `from`         | The address of the source, or the name of the imported file                                                                                                                                                                                                                                                                |
| `source`, `id` | The table's name in the source, and its own id there when it has one, so a table renamed there is still recognised                                                                                                                                                                                                         |
| `into`         | The table of the app its records are in. Changed by hand, it sends them elsewhere                                                                                                                                                                                                                                          |
| `couldBe`      | The tables it could have been, when the import could not tell                                                                                                                                                                                                                                                              |
| `identifiedBy` | The source field that tells one record from another, for a source with no id of its own                                                                                                                                                                                                                                    |
| `fields`       | Each source field, and the field of `into` that holds it. Two source fields with the same field are put together in it                                                                                                                                                                                                     |
| `choices`      | Each source choice, and the app's choice it became                                                                                                                                                                                                                                                                         |

---

## US-CLI-IMPORT-INTO-TEMPLATE: Find My Records in the App's Own Tables

**As a** person leaving a tool for an app started from a template,
**I want to** find my records in the tables and pages that app already has, and import again while I try it,
**so that** I can work in it with my own data straight away and move over when I am ready.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                  | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-IMPORT-INTO-TEMPLATE-001        | In an app with an `import.yaml`, a source table whose name is the name, a label or a listed word of a table of the app puts its records in that table, each value in its field; no second table and no second page is written for it, and the app's own page is unchanged                                                                                                                  | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-002        | A name matches whole, whatever its case, accents, spaces and punctuation, in English or French, and never because it contains a word: `Sociétés` fills Companies, `Contacts archive` is a list of its own                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-003        | A link follows the table it points to: whatever it is called, it fills the app's own link to that other table when it is the only one on each side, and no second link is added                                                                                                                                                                                                            | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-004        | A source table that could be two tables of the app is kept apart, in a list of its own with its page, and the report names the tables it could be; neither of them receives its records                                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-005        | A source table the app has no place for, and a second list for a table that already receives one, are added beside, each with its page and a free name; a name already taken never stops the import                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-006        | A field the source has and the app's table lacks is added to the app's table with its values; the fields only the app has are left empty; the rest of the table's file, comments included, is unchanged                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-007        | A choice equal to one of the app's, or to one of its listed words, becomes the app's choice; the others are added after the app's own, which keep their order and colours                                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-008        | A value the app's field cannot take is kept as written in an extra field beside it, `<field>_original`, and the values that fit are converted                                                                                                                                                                                                                                              | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-009        | A "required" or "unique" rule of the app that the source's records break is lifted, every record lands, and the report says which rule and how many records break it; a rule no record breaks is kept                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-010        | The text report says, by the names shown on screen, how many records are now in which table, which fields and choices came with them, which values were kept aside, what was kept apart, why and how to settle it, and which rule was lifted; from its first line to its last, what it says of the records uses none of the engine's own terms                                             | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-011        | The import writes one decision per source table in `import.yaml`, under the author's words, which stay byte for byte as they were; the file holds no value of any record                                                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-012        | A decision corrected in `import.yaml` is followed by the next import and kept; the list it had been kept apart in is left for the person to remove                                                                                                                                                                                                                                         | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-013        | Without `--write`, no file changes, `import.yaml` included, and the report says what the real run then does                                                                                                                                                                                                                                                                                | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-014        | An `import.yaml` that cannot be read as such is refused before anything is written, naming the file and the place in it                                                                                                                                                                                                                                                                    | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-015        | `sovrium init <dir> --from <tool>:<source>` into a template that ships an `import.yaml` puts the records in the template's own tables, and the app validates                                                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-016        | When `sovrium init --from` stops because the template, which has no `import.yaml`, already has a table of that name, the import command it prints finishes the import when run exactly as printed                                                                                                                                                                                          | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-017        | A list of several thousand records with empty cells, shared addresses, accents and long texts lands whole in the app's table                                                                                                                                                                                                                                                               | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-018        | A later import writes only the values changed in the old tool since the last one: a value changed only in the app stays, a new record arrives, no record comes twice, and a record nothing changed is not written to                                                                                                                                                                       | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-019        | A value changed on both sides since the last import stays as the app has it, and the report shows the old tool's value, once: the next import with nothing new does not repeat it                                                                                                                                                                                                          | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-020        | A record deleted in the app is not brought back by a later import, even when it changed in the old tool; a record deleted in the old tool stays in the app; the report counts both                                                                                                                                                                                                         | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-021        | The rows of a sheet with no id are recognised by a column the app keeps unique and that has a different value on every row; the column is recorded in `import.yaml`, and sorting the sheet another way changes no record                                                                                                                                                                   | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-022        | When nothing tells the rows of a sheet apart, the first import lands them and says the sheet cannot be imported again safely; importing it again changed writes over no record, and the report says it was left out                                                                                                                                                                        | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-023        | The comparison is with the last import that reached the app: one only written to files (`--write` without `--apply`) does not count                                                                                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-024        | When no trace of the last import is left, as on another machine, every value of the app stays, each difference is listed with the old tool's value, and new records still arrive                                                                                                                                                                                                           | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-025        | A field taken out of the app since the last import is not put back, and the report says what was left out                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-026        | When a table that receives records is shown by the app to people who are not signed in, whole or through a view, the report says so before anything is written, naming the table and the view                                                                                                                                                                                              | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-027        | A field of the app is filled by one source field: the one that has the app's own name or label, else the first in the source's order. Every other source field that could be it is added as a field of its own, with all its values, and the report says which one filled the app's and where the others are                                                                               | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-028        | In an app with one name field, a first name and a last name are put together in it, in the order the app's words give, an empty half leaving no trace; a source field holding the whole name is preferred, the halves then being added as fields. In an app with a first and a last name, each half goes in its own field                                                                  | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-029        | A link whose target does not settle its place, because it links a table to itself or because the source has several links to that table, fills a link of the app only when its name is that link's name, label or listed word. Otherwise it is added as a link of its own, still tied, and the report names the link it could be and how to settle it                                      | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-030        | Text in the place of a link is the name of a record: `Harbour Logistics` in a list of people ties each to that company. The name is looked up among the records of the same import and those the app holds, whatever its case and accents; a name found nowhere is added to the linked table, once, with its name only. The report says how many records were tied and how many were added | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-031        | A name that two records of the linked table share ties to neither: the link is left empty, the name is kept as written in `<field>_original`, and the report says why                                                                                                                                                                                                                      | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-032        | When the list a record belongs to is imported after a record was added by its name alone, that record receives its details; it is not there twice, and what was tied to it still is. One deleted in the app since stays deleted, and is not added again by a list that names it                                                                                                            | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-033        | In an app serving several customer organisations, a name only another organisation has is added for the one the import is for, and nothing says the other has it; a preview with names to look up is refused when it names no organisation                                                                                                                                                 | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-034        | A name that a table shared by every organisation lacks ties to nothing and adds nothing there: it is kept as written in `<field>_original`, and the report says why                                                                                                                                                                                                                        | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-035        | A choice taken out of a field of the app, and a rule put back on one, stay as the person made them on a later import, unless a record it writes needs otherwise                                                                                                                                                                                                                            | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-036        | A value emptied in the old tool since the last import is emptied in the app when nobody changed it there; one changed in the app stays and is listed. A whole field gone from the old tool empties nothing, and a link to a record deleted there stays                                                                                                                                     | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-037        | When a person names in `import.yaml` the column that identifies the rows of a sheet already imported, the next import recognises each record already there by it, adds only the new rows, and none is there twice                                                                                                                                                                          | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-038        | What the last import brought is remembered for each database apart: the same source imported into another database, or into one emptied since, brings every record, and the first database still receives only what changed                                                                                                                                                                | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-040        | A table of the app written on one line, in the app's list, in a file of its own or in a JSON file, receives fields, choices and lifted rules as one written a key per line does: what it had is unchanged, its comments are kept, and the records are in it                                                                                                                                | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-041        | A sign written tight between two digits is part of a name: `Branch 1.5` and `BRANCH 1,5` are one company, added once, and neither is tied to `Branch 15`                                                                                                                                                                                                                                   | ✅     |
| CLI-IMPORT-INTO-TEMPLATE-REGRESSION | A person moves the records of the tool she leaves into her app's own tables                                                                                                                                                                                                                                                                                                                | ✅     |

### Implementation Notes

**Matching**

- Two names are the same once case, accents, spaces and punctuation are removed, so `E-mail` is `email`. A sign between two digits stays (`1.5` is `1,5`, not `15`), as do a `+` closing a word and a `#` after a single letter (DEC-2146). Removed, not turned into `_`: `toSnakeName` alone gives `e_mail`.
- The order is: the decision recorded for that source table (by `from` and `id`, else by `from` and `source`), then the app's own names and labels, then the listed words. A word listed under two tables, or a name matching two, is "could be either". The same holds for fields: a source field that could be two is added as a field of its own.
- Several source fields for one field of the app (`-027`) are not kept apart as tables are: each could rightly be it, and leaving the app's field empty would hide what the person has. One of them fills it whole. Cells are never mixed from one column to the other, even when the first is empty: a mobile number found under Phone would be a statement nobody made. To have the other one, the person writes the app's field beside it in `import.yaml`, takes out the line of the first, and imports again.
- A word with `+` in it (`first name + last name`, `prénom + nom`) names the source fields that make one field (`-028`). It applies when all its parts are there and no other source field matches that field; it then wins over a part that also matches alone, as `nom` does. The values are joined by one space, in the order of the word and not of the columns. The words are the author's: the engine knows no first name by itself, and an app that shows the last name first writes `nom + prénom`. The first listed word whose parts are all there is the one used.
- Two source fields given the same text field in a decision are put together the same way, in the order they are written there. For a field that is not text, the first one written fills it and the others are added.
- What a link means is not said by where it points when a table links to itself: "Parent company", "Delivered with" and "Duplicate of" all point to a company (`-029`). A wrong guess there would tie records in a way the person never said, and it would look right. The same holds when a contact has both "Company" and "Introduced by". The name decides, or nothing does. The report names the app's link only when it was left free: once "Company" is filled, "Introduced by" is an added field like any other.
- Text in the place of a link (`-030`) is compared by the field the link shows (`displayField`), with the same rule as every other name. A cell is one name, never split at a comma. An empty cell ties nothing. When the linked table shows something that cannot be written, such as a formula, the text is kept as `-008` says.
- The names are looked up in the app as it is now, not in the files of an earlier import: a company renamed since, or typed by hand, is found by its present name. The preview looks there too (`-013`); on the import that starts a project there is nothing to find yet. Without `--apply`, the seed files hold the records to add.
- In an app serving several customer organisations (`auth.organizations`), "the records the app holds" are those of the organisation `--organization` names, and those of the tables every organisation shares. A company only another organisation has is found nowhere: it is added for this one, and nothing says the other has it. A shared table is searched and never added to, since a name out of one customer's list would then be read by the others: a name it lacks ties to nothing and is kept as written, as `-031` does, and the report says why. What the import itself brings to that table is found as usual.
- A preview, or `--write` alone, that has names to look up in a table whose records belong to organisations needs `--organization` as `--apply` does, and is refused in the same words before anything is written. Going on would announce as new the companies the customer already has (`-013`), and `--write` would leave them in the seed files as records to add. It is not refused when it has no such name to look up, nor while the app has no open organisation, since there is nothing to find. An organisation that is named is checked first, in a preview too: one that does not exist, or is closed, is refused as seeding refuses it.
- The app's rules are the same for every organisation, so one lifted by `-009` is lifted for all. It is judged on the named organisation's records alone, never on another's. A unique rule that holds between organisations (`across: all-organizations`) is not lifted: it protects the other customers, and a record that breaks it is refused as seeding refuses it.
- A record added by its name alone is keyed by that name, so the same list imported again finds it even once it is renamed. When its own list arrives (`-032`), it takes the id it has there. When that list holds the name twice, both arrive and the first record stays as it is.
- A table that receives records by their names is a table that receives records: `-009` lifts a "required" they leave empty, and `-026` tells when it is public. These records are not counted among those of a source table.
- By words alone, a table of the app receives one source table. Which of two lists is the person's contacts, and whether they hold the same people, is not the import's to guess. When two source tables of the same import match one table, the one matching by the app's own name or label wins over one matching by a listed word; at equal rank both are kept apart.
- A decision may send a second list into a table (`-012`). The key kept on each record must then tell the two lists apart: the first list keeps its bare ids, a later one is keyed `<source table>:<id>`.
- A decision's `fields` name fields of its `into`. When `into` was changed, a field it does not have is matched afresh.
- A file imported under another name (`contacts-december.csv` after `contacts-november.csv`) is another list. Correcting `from` to the new name makes it the next import of the same list.

**Writing**

- `import.yaml` applies to an app written in YAML. An app in TypeScript or JSON is imported into as an app without the file.
- A template keeps each table in a file of its own reached by `$ref`. The edits of `sovrium op` (`src/domain/models/app/edit-operation-yaml-service.ts`: `appendField`, `setFieldValue`, `replaceField`, `setFieldRule`) keep comments and are reused; `locateTable` also finds a table that is the root of its file.
- The layout of the file is not the person's concern (`-040`): a list or an entry on one line that must receive something is opened one entry per line, and the rest keeps its text. A table in a `.json` file is written back as JSON.
- All files are written together or not at all, after the single AppSchema decode every import goes through.
- An added field takes the next free field id of the table, the type the importer already gives it, and the source's name as its label. A page's grid keeps its columns; the record's own sheet shows the new field because it lists none.
- Computed fields of the app (lookup, rollup, count, formula, the far side of a link) receive nothing. The far side of a link the app already holds is not added again: `People` on Companies is the other end of `company` on Contacts.
- A link whose target was kept apart, or whose table has two links to that target, is added as a link of its own, unless its name is one of theirs (`-029`).
- A default the app's field declares applies to an imported record as to any new one.
- "Required" is lifted too when a value kept aside (`-008`) leaves the field empty.
- An import opens nothing: it changes no permission of the app. A table its author made public stays public, which is why the report says it in the preview (`-026`). A template meant for a person's own contacts publishes none of them.
- A page is written for every list added or kept apart, without `--pages`: without one the person would not see it. In an app with no sign-in no page is written, and the report says so.

**Report**

- The JSON report gains `match`, present only for an app with an `import.yaml`. The text report opens on the same facts:

```text
Your records (13):
  2 records are now in Companies.
  4 records are now in Contacts, with Dietary needs.
  3 records are now in Deals.
  Stage in Deals has one more choice: Tasting.
  1 amount in Deals is not a number; it is kept in Amount (original).
  2 records are in a list of their own, Clients (/clients): they could be Companies or Contacts, and nothing says which. To settle it, set `into` for Clients in import.yaml and import again.
  2 records are in a list of their own, Suppliers (/suppliers): the app has no table for them.
  Email in Contacts may now be the same twice: 2 records share one.
  Company in Deals may now be empty: 1 record has none.
```

And, for a sheet of people with their first and last name, two phones and the name of their company, or a base whose companies have a parent:

```text
  Name in Contacts is Prénom and Nom put together.
  Phone in Contacts is Téléphone. Portable could be it too: it is kept beside it, in Portable.
  3 records in Contacts are tied to their Company by the name in Société.
  2 records were added to Companies for it, with only their name.
  1 record in Contacts has a name that more than one of the Companies has: it is tied to none, and the name is kept in Company (original).
  Parent company in Companies is a link of its own: it may not mean the same as Delivered with. If it does, write delivered_with beside it in import.yaml and import again.
```

In JSON, `match` says the same with three additions to its schema, each left out when there is nothing to say: `couldBe` on an entry of `addedFields` (the app's field it could have been), `joinedFields` (`table`, `field`, `sources`), and `linkedByName` (`table`, `field`, `source`, `to`, `tied`, `added`). A name kept aside is an entry of `keptValues`, as any value is.

The rest of the text report follows `-010` too. The Tables section and "Simplified or left out" stay, since they are about the config. The Records and Seeded sections are not printed for such an import: they say again, in the engine's words, what the first part says. `--json` still holds both. What is left to do is said as a person would do it:

```text
Not in the app yet. Run the same import with --apply to put the records in it.
Nothing written (dry run). Run again with --apply to put the records in the app.
```

The first line is for `--write` alone. It never names `sovrium seed --dir seed/import --mode upsert`: that command writes every value of the source over the app's and leaves no trace of it.

A later import adds, in the first part:

```text
  5 records are now in Contacts: 1 is new, and 1 changed.
  Phone of Inès Moreau in Contacts was changed here and in Airtable. It stays +33 6 39 98 77 77; Airtable has +33 6 39 98 00 09.
  1 record deleted from Contacts was not brought back.
  1 record in Contacts is no longer in Airtable. It stays here.
  Dietary needs was left out of Contacts: the field was taken out of the app. To have it back, take its line out of import.yaml and import again.
  visits was left out: nothing in it tells one row from another. To import it again, set `identifiedBy` for visits in import.yaml to a column with a different value on every row.
```

- The source is called by its tool's name, or by the file's. With no trace left, the second line begins "Phone of Inès Moreau in Contacts is not the same here and in Airtable", since nothing says who changed it.
- The text lists 20 such values, then how many more there are and that `--json` has them all.

**Importing again**

- This holds for apps with the file only. In an app without `import.yaml`, a phone changed in the app is written over by the old tool's, and a deleted record comes back as a new one ([what the import leaves out](./README.md)).
- Three values are compared for each field: what the last import wrote, what the app holds, what the source holds now. The comparison is on the values as the app stores them, after the choices and links are placed, so a corrected decision is not seen as a change.
- What the last import wrote is personal data and local state: it is kept under the project's gitignored `.sovrium/import/last/`, never in `import.yaml` nor in the committed config. It is replaced only once the records are in the app.
- After a double change, the source's value becomes the one compared with next time; that is why it is told once.
- A record deleted for good, not only moved to the bin, is recognised by the last import's list and stays deleted too.
- A record's id in the source is the tool's own id, else a column named `id`, else `identifiedBy`. A person may set `identifiedBy` herself; a repeated or empty value in that column makes the sheet unsafe again.
- A table taken out of the app since is treated as a field is (`-025`): not put back, and named in the report.
- **One memory per database.** Each database has its own, side by side in `.sovrium/import/last/`, under a hash of its address without its credentials: a person who tries on her machine, then imports into production, then goes on trying loses neither. A database with none yet has no trace left (`-024`). So has one that holds none of the records remembered for it, live or in the bin: it was emptied. That is judged on all the tables remembered, not table by table, and the whole memory is then replaced once the records are in; else the next list would find its own records missing and take them for deleted.
- **One memory per organisation.** What went into the tables of an organisation is remembered for it alone, and a run for another never reads it. A shared table's is kept once for the app, and so is the list of the tables and fields filled, which holds no value: the config is the same for every organisation.
- **No value of a person who is gone.** Of a record the app no longer holds, live or in the bin, only the id is remembered.
- **What was never brought counts as empty.** A record already imported whose field was not (a column added since, a record added by its name alone) receives the value if the app's is empty, and otherwise keeps the app's, which is listed. A field the import has just added to the app takes all its values. With no trace at all, an empty value of the app is a value like another: it stays, and is listed.
- **A field or table missing from the app.** With a trace, one that an import had filled is left out, on this import and the next ones, for as long as its line is in `import.yaml`. With no trace, nothing says whether it was taken out or `into` was changed, so a missing field is added as the first import does, and told as such: an extra field is easier to take out than a value never seen is to find. Taking its line out of `import.yaml` brings a field back, with all its values.
- **Choices and rules (`-035`).** On a later import, with or without a trace, a choice is added only when a value it writes has it. A rule is judged on what the app will hold once the import is done, not on the source's rows: a "unique" put back once the shared addresses were corrected stays. The extra field of `-008` comes back in the same way, only for a new value to keep.
- **A value emptied (`-036`).** With a trace, it is emptied in the app unless the app changed it; that one is listed with an empty source value. With no trace, an empty source value is not listed: there is nothing to show. A column gone from the source empties nothing. Nor does a link that went because the record it pointed to is gone from the source: that record stays in the app, so the tie does.
- **A name whose record was deleted.** A name is looked up among the live records first, then those in the bin. One found in the bin is tied to that record, as the records tied before are, so restoring it brings the ties back. One deleted for good leaves the link of a new record empty, with the name kept as written. In both cases it is not added again, and the report says so. When its own list arrives, it stays deleted and is counted in `leftDeleted`.
- **`identifiedBy` set on a sheet that landed by row number (`-037`).** Each record already there is recognised by what the last import brought in that column, or, with no trace, by what the app holds in it, and takes its new id. A value two of them share leaves the sheet unsafe, and it is left out as `-022` says. The import picks a column by itself (`-021`) only for a list that has not landed yet.

### Implementation References

- **The file**: `src/domain/models/import/import-match-file.ts`, read and written beside the config.
- **The report**: `src/domain/models/import/import-match-report.ts`, the `match` section of `src/domain/models/import/import-report.ts`; its text beside `src/cli/commands/import/report-text.ts`.
- **Planning**: `src/cli/commands/import/plan.ts` and `src/cli/commands/import/plan-merge.ts`, where a table of the same name is refused in an app without the file.
- **Writing**: `src/cli/commands/import/write.ts`, through the edits of `src/domain/models/app/edit-operation-yaml-service.ts`.
- **Records**: `src/cli/commands/seed/upsert.ts`.
- **The printed commands**: `src/cli/commands/init/from-source.ts` (`-016`).

---

## Known limits

- A whole name is never cut in two. An app with a first and a last name, given a single "Full name", adds it as a field of its own and leaves its two fields empty, "required" lifted. An app with one `name` receives both kinds of source, which is why an app made to receive contacts from elsewhere is better with one.
- Once a first and a last name are put together, the app no longer says which is which. A person who needs them apart adds the two fields to her app, names them beside `Prénom` and `Nom` in `import.yaml`, and imports again.
- A cell naming several records ("Harbour, Vogt") is read as one name, and added as one.
- A database restored from an older backup lacks records its memory has: they are taken for deleted. Removing `.sovrium/import/last/` brings them back, every value of the app staying as it is.
- Removing the first list after a correction (`-012`) is the person's to do: an import never deletes.

---

## Coverage Summary

| User Story                  | Title                                   | Spec Count        | Status   |
| --------------------------- | --------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-INTO-TEMPLATE | Find My Records in the App's Own Tables | 40 + 1 regression | Complete |
