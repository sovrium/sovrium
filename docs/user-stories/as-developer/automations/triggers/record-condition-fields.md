# Record Trigger: Condition Field Resolution

> **Feature Area**: Automations - Record Trigger - Condition Field Resolution
> **Schema**: `src/domain/models/app/automations/trigger/record.ts`, `src/domain/models/app/automations/conditions.ts`

## US-AUTOMATIONS-TRIGGERS-RECORD-CONDITION-FIELDS: A trigger condition field that names no column is refused, not silently answered

**As a** developer,
**I want to** have a record trigger whose `condition` names a column that does not exist be **refused at boot**,
**so that** a single typo cannot silently turn my automation into one that fires on everything — or into one that never fires at all.

### Overview

A record trigger has **two** field-name surfaces, and both are checked when the config loads:

| Surface                     | Checked at boot?                                                     | Checked at run time? |
| --------------------------- | -------------------------------------------------------------------- | -------------------- |
| `trigger.watchFields`       | **Yes** — `src/domain/models/app/index.ts`                           | n/a                  |
| `trigger.condition[].field` | **Yes** — `src/domain/models/app/app-automation-field-validation.ts` | n/a                  |

The condition field is resolved in memory by `evaluateRecordTriggerCondition`
(`src/application/use-cases/automations/record-trigger-filters.ts`), so unlike a record **action**'s
filter field it never becomes a SQL identifier. `COMPARATORS` answers on the resolved VALUE alone,
and an unknown field would resolve to `undefined`, which gives an answer in **both** directions
without an error:

| Operator on an unknown field | Answer         | Consequence                                                                         |
| ---------------------------- | -------------- | ----------------------------------------------------------------------------------- |
| `isEmpty` / `isNull`         | always `true`  | The automation **over-fires** — on every event, as if no condition had been written |
| `isNotEmpty` / `isNotNull`   | always `false` | The automation **never fires** — permanently dead                                   |

Neither leaves an error to alert on, so the config is refused before the app starts. An absent VALUE and an absent FIELD are indistinguishable at the value level (`comparison-operators.ts`); they are distinguishable at **config** level, which is where the check runs.

### Configuration

```yaml
tables:
  - name: projects
    fields:
      - { name: status, type: single-line-text }
      - { name: archived, type: checkbox }

automations:
  # REFUSED AT BOOT — `staus` is a typo of `status` and names no column.
  # With `isEmpty` it would fire on EVERY update; with `isNotEmpty`, never.
  - name: archive-projects
    trigger:
      type: record
      table: projects
      events: [update]
      watchFields: [status]
      condition: { conditions: [{ field: staus, operator: isEmpty }] }
    actions:
      - name: setArchived
        type: record
        operator: update
        props:
          table: projects
          data: { archived: true }
          filter:
            { conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }] }

  # ACCEPTED AT BOOT — a `{{...}}` field is resolved by the template engine at
  # run time, and a system column exists without appearing in `fields[]`.
  - name: archive-templated
    trigger:
      type: record
      table: projects
      events: [update]
      condition: { conditions: [{ field: '{{record.status}}', operator: isNotEmpty }] }
    actions: [...]
```

### Acceptance Criteria

| Spec ID                                                                                                                                    | Criterion                                                                                           | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-001                                                                                         | A condition field naming no column is refused at boot, in the over-firing direction (`isEmpty`)     | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-002                                                                                         | A condition field naming no column is refused at boot, in the never-firing direction (`isNotEmpty`) | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-003                                                                                         | A correct condition field fires the automation when it matches                                      | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-004                                                                                         | A correct condition field does not fire the automation when it does not match                       | ✅     |
| APP-AUTOMATION-TRIGGER-RECORD-CONDITION-FIELDS-005                                                                                         | A `{{...}}` template and a system-column condition field still boot and serve                       | ✅     |
| -003 and -004 are controls. Together they make -002 falsifiable: "no run happened" is worthless evidence unless the suite can demonstrate, |
| through exactly the same wiring, that a run **does** happen — and that a non-matching condition really does suppress one.                  |

### Implementation Notes

The rule is an AppSchema cross-validation, beside the `watchFields` one. It applies the two exemptions of the record-**action** filter rule:

1. `isRuntimeResolvedValue` — a value containing `{{` or starting with `$env.` is resolved by the
   template engine at run time and cannot be adjudicated at config time. The predicate is the
   runtime's own, so validator and engine cannot reach opposite verdicts on one string.
2. `isResolvableColumnName` — system columns (`id`, the timestamps, the authorship columns) exist without appearing in `fields[]`.

### Implementation References

- **Condition evaluation**: `src/application/use-cases/automations/record-trigger-filters.ts` (`resolveLhs`, `evaluateRecordTriggerCondition`)
- **Operator semantics**: `src/domain/models/app/automations/comparison-operators.ts` (`COMPARATORS`)
- **Trigger schema**: `src/domain/models/app/automations/trigger/record.ts`
- **Boot-time check**: `src/domain/models/app/app-automation-field-validation.ts`
- **System column namespace**: `src/domain/models/app/tables/system-fields.ts` (`isResolvableColumnName`)
- **E2E Spec**: `specs/automations/triggers/record-condition-fields.spec.ts`
