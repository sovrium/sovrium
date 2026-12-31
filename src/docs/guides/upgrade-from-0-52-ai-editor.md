# Upgrade from 0.52: the AI editor

> What the AI that edits an app no longer does, asks first, or writes elsewhere in Sovrium 0.53: in the desktop app, with `sovrium op` or through `sovrium mcp`.

Use when the person asks: "where did Undo go?", "my AI says the undo tool does not exist", "the AI asks before it removes a choice", "why does the AI write new files in config/?".

## Operation

The operations keep their names. To take a choice out, `change` sends the choices that stay, in order:

```console
$ sovrium op change --json '{"thing":"Status","in":"Invoices","setting":"choices","value":["Draft","Sent"]}'
{"status":"needs-consent","summary":"Dropping Late from Status would take it from 2 invoices that hold it. Nothing was written: …"}
```

## Upgrading from 0.52: no undo

- **The tool `config_undo` of `sovrium mcp` is gone, and so is Undo in the desktop app.** Take it out of the instructions you gave your AI. A wrong change is corrected in one of three ways:
  - ask the AI for another change;
  - in the desktop app, open **History** and press **Go back to before this change**, which also brings back values the change took: **Going Back on a Change**;
  - in a terminal, `sovrium history`, then `sovrium history restore <version> app.yaml`, which puts the files back without the values: **Config History and Reset**.

## Upgrading from 0.52: questions before a loss

- **In the desktop app, taking out a choice that records hold asks the person first, with their number**, where 0.52 refused. After a yes, those records are left empty, or on the `default` of a `required` detail; required with none, it is refused.
- `sovrium op` and `sovrium mcp` answer `needs-consent` and write nothing: the person allows it in the desktop app. Without that app, edit the file by hand, as **Upgrade from 0.52: tables and fields** says.
- A choice is taken out in a call of its own: a list that also adds one is refused. **Changing and Removing What the App Has** says what else asks first.
- `_config_write_file` on a table that carries `allowDestructive: true` needs `acknowledgeDataLoss: true` to change a type or the choices, when records hold values that no longer fit.

## Upgrading from 0.52: where a change is written

- **Each table, page, form and automation the AI or an import adds gets a file of its own under `config/`**, which `app.yaml` names with `$ref`. What an older `app.yaml` already holds stays there and is changed in place. A script of yours that reads `app.yaml` alone misses the new parts: follow its `$ref`, and copy the whole folder, not the one file.

## Upgrading from 0.52: apps opened from a link

- **An app opened from a shared package link in the desktop app opens with no record**, and the person who opens it makes their own account. To see the records its sender put in, open the package from a terminal: `sovrium init my-app --from-bundle <file> --with-demo-data`.

## Prove it live

Ask your AI which tools it has for the config: it names no undo. Ask it to take out a choice records hold: it says how many before anything changes.
