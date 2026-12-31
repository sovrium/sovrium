# Validate Rules

> **Feature Area**: Tables — Business Rules (validate)
> **Schema**: `src/domain/models/app/tables/rules-validate.ts` (`ValidateRuleSchema`), listed under `rules` in `src/domain/models/app/tables/table.ts`

---

## US-TABLES-BUSINESS-RULES-VALIDATE-RULES: Refuse a Write After Which the Record Would Be Invalid

**As a** developer,
**I want to** state a condition a record must meet once a write is applied, with the message the person who wrote it reads,
**so that** an invoice cannot be validated without lines, and the refusal says why in my words rather than a database error.

### Configuration

```yaml
tables:
  - name: invoices
    fields:
      - { name: status, type: single-select, options: [draft, validated] }
      - { name: lines, type: relationship, relatedTable: invoice_lines, relationType: one-to-many }
      - { name: line_count, type: count, relationshipField: lines }
    rules:
      - name: validated-needs-lines
        kind: validate
        on: [update]
        if: { field: status, operator: eq, value: validated }
        require: { field: line_count, operator: neq, value: 0 }
        message: A validated invoice needs at least one line.
```

### Behaviour

- **Judged after the write.** On an update, the stored record with the write applied; on a create, the new record.
- **`if` narrows the rule** to the records that match it after the write; `require` must then hold.
- **Other records** are read through a `count` or `rollup` field of the table, or one many-to-one relationship deep.
- **Every rule is judged.** A write breaking several rules is refused once, listing each broken rule in `errors`.
- **Reach comes first.** A caller who may not reach the record is answered `404` before any rule is judged, so a `400` never tells her a record exists.
- **Judged against the record as it is written.** The stored record is read inside the write's own transaction and held until it commits, so of two writes reaching the same record at once the second is judged on the record the first left: two changes each valid alone cannot together leave the record invalid.
- **The parent is held too.** The parent records a write names are held before a rule reads them, until the write is stored or refused, on every road a write takes. Of a line and its invoice's change made at once, one waits for the other: the invoice changes once the line is stored, or the line is judged on the invoice as changed and refused with the rule's message. Two lines of one invoice do not wait for each other. A line moved to another invoice in the middle of its write, or two writes each waiting for the other, is answered `409`, to send again. What a parent computes from other records (a `count`, a `rollup`, a lookup) is read once the parent is held, but those records are not held.
- **Upsert and restore.** The records an upsert matches are judged like any update, and a row matching no record like any create, inside the write, and one refused row writes none of its rows; a row changing a record an earlier row of the same upsert matched or created is judged on the record those earlier rows leave. Restoring a record from the trash is judged as an update that changes no field: a rule judging updates holds a record that breaks it in the trash, and a rule judging only creates does not.
- **A line belongs to a draft.** `require: { field: invoice.status, operator: eq, value: draft }` on the lines table refuses a new line under an invoice that is no longer a draft, and a line moved to it. A lock cannot say it, for a lock never judges a create; pair the two to keep the existing lines as they are.
- **`message` is required.**
- **A refusal names only what its writer may read.** The `field` of a refusal, and of each of its `errors`, is left out when the writer may not read that field — by her role or by a group she belongs to, on every door, a batch and an upsert included — as the record's `_locks` never lists one; the rule's name and its message stay. A hosted form's `fieldErrors` follows the same rule.
- **A formula is read as the write leaves it** (`-058`). A formula over the record's own fields is worked out again on the values the write leaves before the rules are judged, on a create, an update, a batch, an upsert and an import row alike. A `count`, a `rollup` or a `lookup` is unchanged: it reads other records, which this write does not touch.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                               | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-RULES-015 | An update after which the record breaks `require` is refused with `400`, the rule's name and its message, and the record keeps its values                                               | ✅     |
| APP-TABLES-RULES-016 | A create breaking `require` is refused with `400`, and nothing is written                                                                                                               | ✅     |
| APP-TABLES-RULES-017 | A record that does not match `if` after the write is saved whatever `require` says                                                                                                      | ✅     |
| APP-TABLES-RULES-018 | A rule judging only `update` lets a create through, and one judging only `create` lets an update through                                                                                | ✅     |
| APP-TABLES-RULES-019 | A requirement on a `count` field reads the related records: the invoice is validated once it has a line                                                                                 | ✅     |
| APP-TABLES-RULES-020 | A write breaking two rules is refused once, with both rules listed in `errors`                                                                                                          | ✅     |
| APP-TABLES-RULES-021 | A caller whose row-level rule keeps the record from her is answered `404`, not the rule's `400`                                                                                         | ✅     |
| APP-TABLES-RULES-039 | A refusal names no `field` its writer may not read, in its body or its `errors`, while a reader of that field is told which one                                                         | ✅     |
| APP-TABLES-RULES-041 | Of two writes reaching the same record at once, the second is judged on the record the first left, so two changes valid alone cannot together break `require`                           | ✅     |
| APP-TABLES-RULES-043 | Of two upserts matching the same record at once, the second is judged on the record the first left, and a refused upsert writes none of its rows                                        | ✅     |
| APP-TABLES-RULES-045 | A restore is judged as an update changing no field: a record breaking `require` stays in the trash; a create-only rule lets it back                                                     | ✅     |
| APP-TABLES-RULES-049 | An upsert row changing a record an earlier row of the same upsert matched or created is judged on what those rows leave, so two rows valid alone cannot together break `require`        | ✅     |
| APP-TABLES-RULES-050 | A refusal by batch update or upsert names the `field` to a writer who reads it through her group, as a single update does                                                               | ✅     |
| APP-TABLES-RULES-051 | An upsert row matching no record is judged by the `create` rules, as a single create is, and a refused upsert writes none of its rows                                                   | ✅     |
| APP-TABLES-RULES-056 | A new line under a validated invoice, or a line moved to it from a draft, is refused with `400` and the rule's message, and the invoice keeps the lines it had                          | ✅     |
| APP-TABLES-RULES-057 | A line written while its invoice is being validated never lands under the validated invoice: a rule reading the parent record is judged on the parent as it stands when the write lands | ✅     |
| APP-TABLES-RULES-058 | A rule reading a formula of the record is judged on what the formula gives after the write, on a create as on an update                                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/rules-validate.ts`
- **Config-time checks**: `src/domain/models/app/tables/business-rule-validation.ts`
- **Docs fragment**: `src/domain/models/app/tables/table-rules.docs.md`
- **For `APP-TABLES-RULES-057`**: the rule gate holds the parents a write names, then reads them (`prepareRuleJudge`, `src/application/use-cases/tables/permissions/business-rule-gate.ts`), in one transaction with the write (`judgedAsOneWrite`, `src/application/use-cases/tables/write-as-one.ts`)
- **Decision**: DEC-1045 and DEC-2122 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                              | Title                                                  | Spec Count | Status   |
| --------------------------------------- | ------------------------------------------------------ | ---------- | -------- |
| US-TABLES-BUSINESS-RULES-VALIDATE-RULES | Refuse a Write After Which the Record Would Be Invalid | 17         | Complete |
| **Total**                               |                                                        | **17**     |          |
