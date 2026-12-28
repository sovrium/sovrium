# Exporting an Organization

> The owner of a customer organisation downloads everything it holds as one ZIP: its records, their comments and history, its files and its people.

Use when the person asks: "a customer wants a copy of their data", "give them everything before they leave", "can they take their files with them?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: staff } # exporting needs nothing more declared
```

## The route

`GET /api/organizations/<id>/export`, by its owner, signed in, answers a ZIP named after the organisation. The operator writes the same for an open or a closed one, on the host: `sovrium organizations export <id> --output customer.zip`.

## What the ZIP holds

- `organization.json`: its id, its name and when the export was made.
- `members.json`: each person, with her address, her role and the day she joined.
- `records/<table>.json`: the records of each table that is not shared, 500 a file, then `<table>-2.json` and so on. Each has its fields, its comments and its history.
- `files/`: every file a record or a comment names. The record says where: `"file": "files/1-contract.pdf"`.

## Constraints

- The owner's download holds what she may read and export in the app: a field or a table closed to her role is left out. The operator's holds everything.
- Not in it: records in the trash, files no record or comment names, shared tables, share links and keys.
- A file the storage no longer has does not stop the export: its record says `"file": null`.
- It is written while people work: a record changed meanwhile appears as it was when its page was read.
- A member, an owner of another organisation and an API key get `404`. So does the former owner of a closed one: export first, then close, or ask the operator.
- Refused by the command: a file that already exists, and an erased organisation.
- Run the command with the storage settings of the server. When they do not reach the storage holding its files, it names that storage and writes nothing. A file that storage lost is left out, and the command names it.

## Prove it live

Signed in as its owner, open `/api/organizations/<id>/export`: the ZIP opens, and `records/` has one file for each table holding records. Signed in as a member of it, the same address answers `404`.
