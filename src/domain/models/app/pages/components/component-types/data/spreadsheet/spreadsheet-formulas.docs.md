# Spreadsheet Formulas and Data Tools

> What a `spreadsheet` computes: formulas over its own cells, error values and limits, named ranges and functions, and the **Data** menu that cleans a range.

Use when the person asks: "total the column with a formula", "why does the cell say #REF!", "name the range of amounts", "remove the duplicate rows from the sheet".

## Operation

No operation ships for this yet: edit the config below. Named ranges and functions are written through the sheet operations endpoint with a `setSettings` operation.

## Config

```yaml
tables:
  - name: budgets
    fields:
      - { id: 1, name: workbook, type: sheet }
pages:
  - name: budget
    path: /budgets/:id
    components:
      - { type: spreadsheet, table: budgets, record: $param.id, field: workbook }
```

## Constraints on formulas

- Text starting with `=` is a formula. It reads cells of its own document (`B2`, `B2:B9`, `Costs!B2`, `'Q4 costs'!B2`), never another field or table.
- `INDEX` counts from 1, and a number sorts before any text.
- `#DIV/0!` divides by zero. `#VALUE!` gets a wrong type or a text over 32,768 characters. `#NUM!` is too large to compute.
- `#N/A` comes from `ERROR()` or a wrong argument count. `#REF!` reads outside the sheet, a missing sheet, or its own result.
- `#NAME?` calls an unknown name, a removed name or function, or a function a sheet does not compute yet: dates, times, regular expressions and random numbers.
- A formula holds at most 8,192 characters and 64 nested levels. A range covers at most 100,000 cells. One change computes at most 1,000,000 steps. A change over any limit is refused whole.
- While a document holds a formula or a named range, lines and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear the formulas and names first.

## Constraints on names and functions

- `settings.names` lists named ranges (`name`, `sheet`, `range`); `settings.functions` lists functions (`name`, `params`, `formula`, `description`). Then `=SUM(amounts)` reads a range and `=WITH_VAT(B2)` calls a function.
- A name uses letters, digits and underscores, starts with a letter or underscore, and is not a cell address, `TRUE`, `FALSE` or a built-in function name, in any case.
- Refused: two definitions sharing a name in any letter case.
- A function never reads a cell: name the cell and pass the name. At most 32 calls may be open at once.

## Constraints on the Data menu

- **Split text to columns**, **Remove duplicates**, **Trim whitespace**, **Randomize range** and **Goal seek…** each open a dialog proposing the range in use. **Spelling suggestions** turns the browser's spell check on or off for everyone editing the sheet.
- Refused: a split that would replace a formula, naming the cell. A plain number piece is stored as a number; `1.0` and `0123` stay text.
- Remove duplicates ignores letter case; `café` typed two ways is one text.
- A range holding a formula cannot have its rows removed or shuffled.
- Goal seek tries at most 100 values. When none works, nothing changes.

## Prove it live

Type `=SUM(B2:B4)` in B5 of `/budgets/<id>`: it shows the total, and `=1/0` in B6 shows `#DIV/0!`.
