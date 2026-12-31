# Transition and Validation Rules

> List the moves a status may make, and state a condition a record must meet after a write, each refused with the author's own message.

Use when the person asks: "an invoice goes draft, then validated, then paid", "you can't jump straight to paid", "a validated invoice must have at least one line", "any invoice can be cancelled".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - {
          id: 1,
          name: status,
          type: single-select,
          options: [draft, validated, paid, cancelled],
          default: draft,
        }
      - { id: 2, name: line_count, type: integer }
    rules:
      - name: invoice-status-flow
        kind: transition
        field: status
        initial: [draft] # where a new record may start
        allow:
          - { from: draft, to: [validated] }
          - { from: validated, to: [paid, draft] }
          - { from: '*', to: [cancelled] } # any value, an empty field included
        message: An invoice moves draft, then validated, then paid.
      - name: validated-needs-lines
        kind: validate
        on: [update]
        if: { field: status, operator: eq, value: validated }
        require: { field: line_count, operator: neq, value: 0 }
        message: A validated invoice needs at least one line.
```

## Constraints on a transition

- A transition lists the moves a `single-select` or `status` field may make. `*` as a `from` stands for any value, an empty field included.
- A move no entry allows is refused. A write that leaves the field out, or sends its current value, passes.
- With `initial`, the field's `default` must be one of its values.

## Constraints on a validation

- A validation states a condition, `require`, the record must meet after the write. With `if`, it applies only to records matching `if` after the write.
- `message` is required.
- A rule may test a formula: it is judged on the value the write gives.
- To judge a value computed from other records, read it through a `count` or `rollup` field.
- A rule cannot compare a value with the one it replaces.
- A number given only when the record reaches its last state, with no hole: **Number Invoices Without Gaps**.
- Who rules bind, and locks: **Table Rules**. What a refused write returns: **Rule Refusals and Locks**.

## Prove it live

`PATCH /api/tables/invoices/records/<id>` moving a `draft` invoice to `paid` answers `400` with `"rule": "invoice-status-flow"`; moving it to `validated` with `line_count` 0 answers `400` with `"rule": "validated-needs-lines"`.

<!-- sovrium:options TransitionRuleSchema -->

<!-- sovrium:options ValidateRuleSchema -->
