# Checking Who Can See What

Use when the person asks: "so a member can't see salaries now?", "can visitors see the price list?", "who can change the invoices?".

`sovrium check` answers, from the configuration alone, what one kind of person may see, add, change and delete, with the rules the running app applies. It needs no server, no database and no browser.

## Operation

```bash
sovrium check app.yaml --as member --about salaries
sovrium check app.yaml --as anyone --json
```

`--as` is a role the app has (admin, member, viewer or one of `auth.roles`) or `anyone`, a visitor who is not signed in. `--about` narrows the answer to one kind of thing or one detail, by the name the app shows, its stored name, or a word of the glossary. Without `--json` it prints the first sentence, then one line per kind of thing.

## The answer

```json
{
  "as": "member",
  "summary": "A member can see Employees, but not their Salary: it is hidden from them.",
  "tables": [
    {
      "name": "Employees",
      "hidden": false,
      "read": true,
      "create": false,
      "update": false,
      "delete": false,
      "hiddenDetails": ["Salary"],
      "readOnlyDetails": [],
      "because": [
        "every signed-in person may read Employees",
        "only admin may add Employees",
        "only admin may change Employees",
        "only admin may delete Employees",
        "only admin may read Salary"
      ]
    }
  ],
  "total": 1
}
```

`summary` is the sentence to read to the person. `hiddenDetails` are details this person cannot read, `readOnlyDetails` those they read but cannot change, `someRecords` (when present) the row rule that shows them only some records, and `because` the rules of the configuration that decided.

## Constraints

- Refused: a role the app does not have. The message lists the roles it has.
- Refused: a role in an app nobody signs in to. Ask with `--as anyone`.
- Refused: an `--about` name the app does not have. The message names the nearest names.
- Exit 0 for an answer, 1 for a refusal or a config that does not validate.
- The first sentence is at most 500 bytes and the whole answer at most 4,096. Past that, `total` keeps the true count and the text form says how many kinds of thing it left out: ask about one with `--about`.
- A kind of thing someone cannot see is `hidden`: asking for it, they are told it is not found.
- A named person's access (grants given to one user) is not answered here.
- It answers from the configuration alone. Two things only the running app decides are not in it: access a row rule gives to the people assigned to a record, and a kind of thing hidden because the person may read none of its details. Confirm those signed in as that person.
- `--about` naming a detail several kinds of thing have answers each of them.

## Prove it live

`sovrium check app.yaml --as member --about salaries` says the salary is hidden; signed in as a member, the employees come without it.
