# Sheet Formulas

> What a formula in a sheet field can read and compute, the error values it shows, and goal seek, which finds the input that reaches a target.

Use when the person asks: "total column B of the budget sheet", "why does my cell show #NAME?", "what price makes the margin reach 10,000", "define a VAT function for the sheet".

## Operation

No operation ships for this yet: write a formula with `setCells` (`{ "formula": "=SUM(B2:B9)" }`) in a sheet batch (**Writing a Sheet Field**). A formula reads cells of its own document, named ranges and named functions: `=SUM(B2:B9)`, `=Costs!B2 * 2`, `='Q4 costs'!B2`, `=SUM(amounts)`, `=WITH_VAT(B2)`. Goal seek finds the value of `changing` that makes the formula in `set` reach `to`, writes it, and answers every formula it recomputed:

```json
{
  "version": 4,
  "operations": [
    {
      "op": "goalSeek",
      "sheet": "sheet1",
      "set": "B5",
      "to": 10000,
      "changing": "B2",
      "tries": 100
    }
  ]
}
```

## Constraints on formulas

- It cannot read a record's fields or another table. Dates, times, regular expressions and random numbers are not computed yet and show `#NAME?`.
- `#DIV/0!`: a division by zero. `#VALUE!`: a value of the wrong type, or a text over 32,768 characters. `#NUM!`: a number too large, or more than 32 nested function calls. `#N/A`: `ERROR()`, or a function called with the wrong number of arguments.
- `#REF!`: a cell outside the sheet, a missing sheet, or a formula that reads its own result. `#NAME?`: a function not computed yet, or a name the document does not define. `#ERROR!`: a formula that cannot be read.
- Comparing values of two kinds never fails: a number is less than any text, a text less than any boolean. `=A1=0` is FALSE when `A1` holds text.
- `INDEX(range, row, column)` counts from 1. Names and functions match in any letter case.

## Constraints on names and functions

- A named function never reads a cell; give the cell a name. It may call other functions and itself.
- A name or function uses letters, digits and underscores, does not start with a digit, and is not a cell address, an R1C1 reference, `TRUE`, `FALSE` or a built-in function name (`sheet-definition-name`). Two definitions, or two placeholders, cannot share a name (`sheet-definition-taken`).
- A name's range must sit inside a sheet of the document (`sheet-not-found`, `sheet-outside`).
- While the document holds a formula or a named range, inserting, deleting or moving rows, columns or cells, or renaming or deleting a sheet, is refused (`sheet-formula-references`). Clear the formulas and names first.

## Constraints on goal seek

- `goalSeek` must be alone in its batch (`sheet-goal-alone`).
- `sheet-goal-set`: `set` holds no formula. `sheet-goal-changing`: `changing` holds a formula or text. `sheet-goal-not-found`: no value within one ten-millionth was found.
- A goal seek made before a change that wrote `changing` answers `409`.

## Prove it live

With `B5` holding `=SUM(B2:B4)`, the goal seek above answers a new `B2` and `B5` reading `10000`.
