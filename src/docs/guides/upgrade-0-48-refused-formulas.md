# Upgrade to 0.48: refused formulas and patterns

> The formulas, classes, patterns, SQL pieces, views and names Sovrium 0.48 refuses because it could not run them safely, each with its fix.

Use when the person asks: "my formula is refused since 0.48", "validate refuses my class with a semicolon", "my matches pattern is refused", "a field named rowid is refused".

## Operation

No operation ships for this yet: edit the config where `sovrium validate` points; the refusal names the fix.

```bash
sovrium validate app.yaml   # with 0.48
```

## Upgrading from 0.47 to 0.48: refused formulas

- **A formula that holds `SELECT`, reads another table, or names in double quotes something that is not a field of its table.** Write text between single quotes, and read another table with a `lookup`, `rollup` or `count` field.
- **A formula over a write-only or encrypted field, in any spelling.** Remove the field from the formula.
- **A formula calling, under a field's name, a function outside the formula language.** Call a formula function; write the field without parentheses to read it.
- **Two formulas reading each other through double-quoted names.** Make one of the pair stop reading the other.
- **A formula holding, outside single quotes, a character the formula language does not use** (a non-breaking space, an accented letter, `#` or `@`). Move it into quoted text, or use a plain space.
- **A piece of SQL holding a second statement.** A check constraint, and the `where` of a unique rule, must also be a formula over its table's fields.

## Upgrading from 0.47 to 0.48: refused values and patterns

- **`$currentUser` spelled any way but `.id`, `.email`, `.role`, `.isUnrestricted` or `.assignments.<table>`.** A business rule may not name it at all.
- **A form without `quiz` whose message holds `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`.** Remove the token or add a `quiz`.
- **A class holding a backslash, a double quote, a semicolon, a brace or a control character**, or calling `src()`, `image()`, `cross-fade()` or `element()`. Write quoted values in single quotes (`content-['open']`).
- **A `matches` condition or an `extract.pattern` using back-references, look-around, Unicode properties, inline flags or a control escape**, an escaped letter that names nothing, a class range ending in a class, or too long or too large to run. The refusal suggests a rewrite.
- **A short link destination written as a path a browser sends elsewhere** (`/\example.com`) warns until 0.51, which refuses it, and is no longer followed. Write `https://example.com`.

## Upgrading from 0.47 to 0.48: refused names and views

- **A view written as a `query` with `permissions`, a `feed` or a page binding.** Describe the view with fields, filters and sorts instead.
- **A field named `rowid`, `oid`, `ctid`, `xmin`, `xmax`, `cmin`, `cmax` or `tableoid`.** Rename it under its id, and change the formulas that read it in the same edit. Do not start that edit on 0.30 to 0.52.0: they empty a field renamed beside a changed formula.
- **A table stored under the name of one of the engine's indexes on SQLite, such as `account_userid_idx`, or under a name starting with `sqlite_`.** A start on SQLite refuses it; elsewhere 0.48 to 0.50 warn and 0.51 refuses it. Rename the table under its id.
- **Two unique rules of one table giving the same `name`.** One index could hold only one of them. Give each rule its own name, or leave one unnamed.

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
