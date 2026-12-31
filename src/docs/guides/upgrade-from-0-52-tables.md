# Upgrade from 0.52: tables and fields

> Which edits of a table Sovrium 0.53 asks about before it touches the values, and how to make the edits it refuses in one go.

Use when the person asks: "it says my field can hold only part of the value", "I changed a formula and now the app won't start", "my field is empty after I changed its type", "can I swap the names of two fields?".

## Operation

No operation ships for this yet: edit the config, then ask what the start would do.

```bash
sovrium migrate app.yaml --dry-run   # names the values at stake, and changes nothing
```

`allowDestructive: true`, below, is a key of the table. Set it for the edit you want, start, then take it out: while it is there, no loss is asked about.

## Upgrading from 0.52: edits that ask first

Each stops the start with nothing changed, on SQLite and PostgreSQL, and passes with `allowDestructive: true`.

- **A new type that keeps only part of a value**: `19.99` made an `integer`, a date and time made a `date`. 0.52 made the change without a word. With the flag, each value becomes the nearest the type can hold. The closed list: **Schema Migrations**.
- **A field renamed and given another type in one edit**, when a value does not fit the new type.
- **A field renamed while it loses a choice records hold.** 0.52 on PostgreSQL kept the lost choice.
- **A field that holds values replaced by a formula, a lookup or a total of the same name.** The values go. To keep them, give the new field another name and another `id`.
- **A formula removed in the same edit as another formula changes.**
- **A `translatable` field made single-language, renamed or not.** Each record keeps the text of the default language, or the first it has, and drops the others. To keep them all, keep `translatable: true`.

## Upgrading from 0.52: with allowDestructive already set

On such a table, a choice taken out of the list or a new type now clears the values that no longer fit, where 0.52 refused to start. A `required` field takes its `default`; with none, the change is refused. Take `allowDestructive` out of each table whose change is made, to be asked again.

## Upgrading from 0.52: edits to make in steps

`allowDestructive` does not help here, or would lose the values. Start the app after each step.

- **Two fields that exchange their names**: give the first a temporary name, then the second its new name, then the first its own.
- **A table and one of its fields renamed**: the table first, then the field, with the formula that reads it.

## Upgrading from 0.52: what a changed field holds

- **A stored field in the place of a formula, a lookup, a rollup or a count starts empty**, and the start says so in one line; 0.52 kept the results of a formula. To keep them, add the stored field beside the formula with a name and an `id` of its own, copy the results, then remove the formula with `allowDestructive: true`. When a record holds another value than the formula gives today, such as a result from an earlier day, the start asks first.
- **A field renamed in the same edit as a formula that reads it keeps its values.** 0.30 to 0.52 emptied it. On one of these versions, change its `label` only, or go in three starts: a formula that does not read the field, then the rename, then the formula again.
- **The history of a record follows a renamed field.** What it recorded of a removed field goes with the field. A field added later, or turned from stored to computed or back, starts with no history.
- **A value of a `writeOnly` field that an earlier save of a sheet replaced cannot be recovered.** No page shows such a value: check that the services using it still answer, and set it again where needed.

## Prove it live

After the start, `sovrium migrate app.yaml --dry-run` reports nothing to do, and a record you know shows the values you expect.
