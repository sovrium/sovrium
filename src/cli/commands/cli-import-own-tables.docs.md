# Importing Into the App's Own Tables

> With an `import.yaml` beside its config, an app takes imported records in the tables it already has, under the names a person used elsewhere.

Use when the person asks: "put my contacts in the Contacts I already have", "my old tool calls them Accounts, here they are Companies", "the import kept my clients apart", "that column went to the wrong field".

## Operation

No typed operation writes this file: edit `import.yaml`, then run the import.

```bash
sovrium import ./people.csv --config app.yaml                   # preview: where each table and field goes
sovrium import ./people.csv --config app.yaml --write --apply   # import, and record the decisions
```

## Config

`import.yaml` sits beside `app.yaml`. You write `words`. The import writes `decisions` below them and leaves your lines and comments as they are.

```yaml
words:
  contacts: # a table of the app
    names: [people, person, personnes]
    fields:
      phone: [mobile, portable]
      role: [job]
      name: [first name + last name] # two columns put together in one field
    choices:
      role:
        Buyer: [purchasing, acheteur]

decisions:
  - from: people.csv # the file, or the address a snapshot was fetched from
    source: people # the table's name there, exactly; for a CSV, the file's name
    into: contacts # the table of the app its records are in
    fields: { First name: name, Last name: name, Mobile: phone, Job: role }
    choices: { Job: { Purchasing: Buyer } }
```

- `id`, in a decision, is the table's own id in the source, so a table renamed there is still recognised.
- `identifiedBy`, in a decision, is the column that tells rows apart when the source has no id. The import sets it when a column fills a `unique` field; set another by hand.
- `couldBe`, in a decision, lists the tables it could have been, when it was kept apart.

## Constraints on matching

- A name matches whole, once capitals, accents, spaces and punctuation are set aside: `E-mail` is `email`, and `Contacts archive` is not `Contacts`. A sign between two digits counts: `1.5` is `1,5`, not `15`.
- The names and labels the app shows always match. Do not list them.
- A table that could be two, or whose place is taken, is kept apart in a table of its own. A word listed under two tables always does that.
- A table nothing matches is added beside the app's own.
- The Import button of a page reads `words` too, never `decisions`: see **Records Import and Export**.
- One column fills one field. Any other that could fill it is added as a field, with its values.
- A name with `+` counts only when the source has every part, and no column for the whole.
- A choice the field lacks is added after its own.
- Text in the place of a link is the name of a record. The record is tied, or added with its name alone.

## Constraints on the file

- YAML apps only. An app in TypeScript or JSON, or with no `import.yaml`, gets a new table for each imported one.
- A table of the app may be written in any YAML layout, in `app.yaml` or in a file of its own, and is changed where it is. A table the import adds gets its own file. In a `.json` file of its own, it stays JSON.
- An empty `import.yaml` is enough: the app's own names then match alone.
- Refused, with nothing written: a key the file does not have. Correct the one the message names.
- It never holds a record. Commit it with the config.
- An app that keeps organisations apart needs `--organization <id>`.

## Correcting a decision

- Change `into`, a field or a choice in `decisions`, then run the same import again. The correction is followed and kept.
- A table kept apart: set `into` to one of its `couldBe`. The table it had first is left in the app. Remove it, and its page, from the config.

To import the same source later, see **Importing Again Without Losing Edits**.

## Prove it live

The preview opens with "Your records": the table that takes each list, what is added to it and what is kept apart. After `--write --apply`, the table's page shows the records.
