# Managing Customer Organizations from the Shell

> List, open, export, close and erase the customer organisations of an app from its host, and give one the records that belong to none.

Use when the person asks: "open an organisation for our new client", "which customers do we have?", "the app refuses to start because records belong to none", "put our old records under our own company", "close and erase the client who left".

## Operation

The person's AI runs it on the host, next to the database. The server may be stopped:

```bash
sovrium organizations list
sovrium organizations create "Atelier Nord" --owner lea@atelier-nord.example
sovrium organizations assign <id>
sovrium organizations export <id> --output atelier-nord.zip
sovrium organizations close <id>
sovrium organizations erase <id>
```

The config is discovered in the folder, or named last: `sovrium organizations list app.yaml`.

## What each verb does

- `list` prints each organisation: its id, name, status, number of people and owners. It then names the records of no organisation, and each organisation or describing record left without the other. `--json` prints one line of JSON.
- `create <name> --owner <email>` opens one for an existing account and prints its id. The person or company running the app has an ordinary organisation too, made this way.
- `assign <id>` gives it every record that has no organisation, with their comments, history and files. An access grant that names no organisation goes with the records it opens, or to this one when they are gone. A record or a grant that has one is never moved.
- `export <id> --output <file>` writes everything it holds as one ZIP, open or closed: see **Exporting an Organization**.
- `close <id>` does what its owner's own closing does: see **Closing an Organization**.
- `erase <id>` deletes a closed one for good: see **Erasing an Organization**. It asks for the organisation's name first.

## An app that already has records

Adding `auth.organizations` to an app holding records leaves them with no organisation, so the app refuses to start and lists the tables. Run `create`, then `assign` with the id it prints, then start again. For a table every customer reads, such as a price list, add it to `auth.organizations.sharedTables` instead.

From then on, a program that writes a link must send the id as the API writes it. A UUID in capitals or without hyphens, or a number with zeros before it, was accepted before and is now refused with `400`, except for a shared table's record.

To load records for one customer, name it: `sovrium seed --organization <id>`, or `sovrium import … --apply --organization <id>`.

## Constraints

- Refused: `erase` on an open organisation. Close it first.
- Refused: `erase` while records of other organisations hold a `required` link to its own. It names each table and how many records, and nothing is erased.
- Refused: `erase` in a script without `--yes`. Nothing is erased.
- Refused: `create` when no account has that address, when its owner already belongs to as many organisations as `AUTH_ORGANIZATIONS_PER_PERSON` allows, or when the describing table requires a value the command cannot give.
- Refused: `assign` to a closed organisation.
- Refused: `export` to a file that already exists. Name another one.
- Refused: `export` and `erase` with storage settings that do not reach its files. Each names the storage holding them; nothing is written or erased. Use the settings the server runs with.
- `erase` ends with an error while the storage keeps some of its files, or one is still being stored or replaced, and says how many. The organisation stays closed: run `erase` again to finish.
- `export` names each file its storage no longer has, and writes the rest.
- An app without `auth.organizations` refuses every verb, and never checks its records at start.
- An erasure cut short is finished by running `erase` again.

## Prove it live

After `assign`, `sovrium organizations list` names no record of no organisation, and `sovrium start` starts.
