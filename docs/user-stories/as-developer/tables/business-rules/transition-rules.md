# Transition Rules

> **Feature Area**: Tables — Business Rules (transition)
> **Schema**: `src/domain/models/app/tables/rules-transition.ts` (`TransitionRuleSchema`), listed under `rules` in `src/domain/models/app/tables/table.ts`

---

## US-TABLES-BUSINESS-RULES-TRANSITION-RULES: Allow Only the Moves a Workflow Field May Make

**As a** developer,
**I want to** list the values a status field may move to from each value it holds,
**so that** an invoice goes draft → validated → paid and never jumps from draft to paid, without a script checking every write.

### Configuration

```yaml
tables:
  - name: invoices
    fields:
      - {
          name: status,
          type: single-select,
          options: [draft, validated, paid, cancelled],
          default: draft,
        }
    rules:
      - name: invoice-status-flow
        kind: transition
        field: status
        initial: [draft]
        allow:
          - { from: draft, to: [validated] }
          - { from: validated, to: [paid, draft] }
          - { from: '*', to: [cancelled] }
        message: An invoice moves draft → validated → paid.
```

A number given at the move that makes an invoice final (`APP-TABLES-RULES-053`), with keys the config already has:

```yaml
tables:
  - name: billing_settings
    fields:
      - { name: first_number, type: integer } # the first number the business chooses, 41 say
  - name: invoices
    fields:
      - { name: number, type: integer }
      - { name: customer, type: single-line-text }
      - { name: issued_at, type: datetime }
      - { name: status, type: single-select, options: [draft, finalising, final], default: draft }
      - { name: requested_at, type: datetime }
    permissions:
      fields: # beside the table's own grants: no member writes the number or its date
        - { field: number, read: authenticated, write: [admin] }
        - { field: issued_at, read: authenticated, write: [admin] }
    unique: [{ fields: [number] }]
    constraints: # a number and the final state only ever come together
      - { name: chk_only_final_is_numbered, check: "(status = 'final') OR (number IS NULL)" }
      - { name: chk_final_is_numbered, check: "(status != 'final') OR (number IS NOT NULL)" }
    rules:
      - name: invoice-made-final
        kind: transition
        field: status
        initial: [draft]
        allow:
          - { from: draft, to: [finalising] }
          - { from: finalising, to: [final, draft] }
      - name: final-needs-customer
        kind: validate
        if: { field: status, operator: in, value: [finalising, final] }
        require: { field: customer, operator: neq, value: '' }
        message: Name the customer before making this invoice final.
      - name: final-invoice-kept
        kind: lock
        when: { field: status, operator: eq, value: final }
        blocks: [update, delete]
automations:
  - name: number-invoice
    concurrency: { limit: 1 } # one invoice is numbered at a time
    trigger: # the "Make final" button writes status: finalising and requested_at: now
      type: record
      table: invoices
      events: [update]
      watchFields: [requested_at]
      condition:
        conditions:
          - { field: '{{trigger.data.record.status}}', operator: equals, value: finalising }
    actions:
      - {
          name: settings,
          type: record,
          operator: list,
          props: { table: billing_settings, limit: 1 },
        }
      - name: last
        type: record
        operator: list
        props:
          table: invoices
          filter: { logic: and, conditions: [{ field: status, operator: equals, value: final }] }
          sort: [{ field: number, direction: desc }]
          limit: 1
      # any step that may fail goes here, before the number is written
      - name: makeFinal
        type: record
        operator: update
        props:
          table: invoices
          filter:
            logic: and
            conditions:
              - { field: id, operator: equals, value: '{{trigger.data.record.id}}' }
              - { field: status, operator: equals, value: finalising }
          data: # one write: the number, the date and the final state
            number: '{{max settings.record.first_number (add (default last.record.number 0) 1)}}'
            issued_at: '{{now}}'
            status: final
```

### Behaviour

- **The move is judged on the stored value and the sent value.** A change no `allow` entry lists is refused with `400` and the rule's message. A write that leaves the field out, or sends the value it already holds, passes.
- **`*` means any value**, an empty field included, as a `from`. It is never a destination.
- **Creates.** With `initial`, a new record must start on one of its values; without it, any option is accepted.
- **Which field.** A `single-select` or `status` field; every value named must be one of its options, and the field's `default` must be one of `initial`.
- **A number given at the move.** Numbers follow one another, so a missing number never has to be explained. An `autonumber` field cannot promise it: it numbers a record as it is created, drafts included, and a draft thrown away leaves a hole. An automation limited to one run at a time reads the last final number and writes the next one with the final state, in one write: a press refused, a draft deleted or a run failed before that write uses no number.
- **Pressing again.** A run that fails leaves the invoice `finalising`, without a number. Pressing again starts a new run, for the press writes `requested_at` anew; `finalising` also goes back to `draft`.
- **The owner.** The table refuses a number on a draft whoever writes it. An account allowed to write the number can still write one of its own choosing together with the final state, through the API or an AI assistant. To close that door, the automation runs as an account of a role of its own (`runAs`), and one more rule, which exempts that role, keeps everyone else from the final state.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                 | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-RULES-010 | A move an `allow` entry lists is saved, and a move none lists is refused with `400`, the rule's name and its message                                                                                                                                      | ✅     |
| APP-TABLES-RULES-011 | A `*` entry allows its destinations from every value, an empty field included                                                                                                                                                                             | ✅     |
| APP-TABLES-RULES-012 | A write leaving the field out, or sending the value it holds, is saved                                                                                                                                                                                    | ✅     |
| APP-TABLES-RULES-013 | A create starting on a value `initial` lists is accepted, and one starting on any other value is refused with `400`                                                                                                                                       | ✅     |
| APP-TABLES-RULES-014 | The config is refused when a transition moves a field that is not a single-select or a status, names a value that is not an option, or leaves the field's default out of `initial`                                                                        | ✅     |
| APP-TABLES-RULES-053 | Invoices numbered as they are made final follow one another from the chosen first number, with no double, no hole and no date going back, whether two people press at once, a draft is refused or thrown away, or a run fails midway and is pressed again | ✅     |
| APP-TABLES-RULES-054 | A draft is given a number by nobody, the owner included, and a final invoice is neither renumbered, put back to draft nor deleted                                                                                                                         | ✅     |
| APP-TABLES-RULES-055 | A rule exempting the role of the account an automation runs as (`runAs`) lets that automation alone make an invoice final, and refuses the owner writing the number herself                                                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/rules-transition.ts`
- **Config-time checks**: `src/domain/models/app/tables/business-rule-validation.ts`
- **Docs fragment**: `src/domain/models/app/tables/table-rules.docs.md`
- **Automation**: `src/domain/models/app/automations/run-identity-concurrency.docs.md` (one run at a time, `runAs`)
- **For `APP-TABLES-RULES-055`**: every record write of an automation's step is judged with the role and groups of whoever the run acts for (`rulesWriterOf` in `src/application/use-cases/automations/action-handlers/record/run-starter.ts`); a run acting for nobody has no role, and every rule binds it
- **Decision**: DEC-1045 and DEC-2122 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                                | Title                                          | Spec Count | Status   |
| ----------------------------------------- | ---------------------------------------------- | ---------- | -------- |
| US-TABLES-BUSINESS-RULES-TRANSITION-RULES | Allow Only the Moves a Workflow Field May Make | 8          | Complete |
| **Total**                                 |                                                | **8**      |          |
