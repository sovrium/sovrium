# Code Read Models

> Write a read in TypeScript when a query cannot say it: the code reads records as the reader and returns rows, and can never write.

Use when the person asks: "score each account's health", "a read the query options cannot express", "compute a figure in code", "why does my code read model fail?".

## Operation

No operation ships for this yet: edit the config below.

## Config

Prefer a `query` read model: it is declared, never SQL, and `sovrium validate` checks every name it uses. For what it cannot say, a `code` read model is TypeScript that only reads:

```yaml
tables:
  - name: tickets
    fields:
      [
        { id: 1, name: account, type: single-line-text },
        { id: 2, name: status, type: single-select, options: [open, closed] },
      ]
readModels:
  - name: account-health
    kind: code
    params: [{ name: account, type: text, required: true }]
    reads: [tickets]
    code: |
      async function execute(context) {
        const tickets = await context.actions.record.list({
          table: 'tickets',
          filter: { conditions: [{ field: 'account', operator: 'equals', value: context.params.account }] },
        })
        const open = tickets.records.filter((ticket) => ticket.status !== 'closed').length
        return { account: context.params.account, open_tickets: open, health: open > 1 ? 'at risk' : 'healthy' }
      }
```

`execute(context)` returns a list of rows, or one row. `reads` lists the tables the code reads.

## Constraints on what the code may do

- It sees only `context.params` and `context.actions.record.list`, `.read` and `.aggregate`, each judged as the records API judges the reader. No network, file, environment variable, timer or module.
- Each record read applies the reader's table access, row rules and field permissions, and a visitor's rules for a visitor.
- Creating, updating or deleting a record, or calling `http`, an AI, an email, a connection or another automation, fails the run, naming the action. Nothing is written or sent, even when the code catches the error.
- A run that reads a table outside `reads` fails, naming it. `reads` is a check, never a grant.
- A reader who may read none of its tables gets the 404 of an unknown name, and the code does not run. Params are checked before it runs.
- `sovrium validate` and app start type-check the code. Params are typed as declared: `text` and `id` as text, `date` as ISO 8601 text, `number`, `boolean`. Anything else (`context.log`, `context.inputData`, a record write) refuses the config, naming the read model. Code that reaches an action past the type check still fails the run.
- Its answer is paged and ordered by `limit`, `offset` and `sort` after the code returns, over the columns of the rows it returned. A `sort` naming a column the rows lack is refused after the run, `400` naming `sort`.

## Prove it live

`GET /api/read-models/account-health?account=acme` answers one row with `open_tickets` and `health`. Its limits, `429`, `503` and the run history are in **Code Read Model Limits**.

<!-- sovrium:options ReadModelCodeSchema depth=2 -->
