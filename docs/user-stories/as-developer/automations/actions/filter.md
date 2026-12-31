# Action Type: Filter

> **Feature Area**: Automations - Filter Action
> **Schema**: `src/domain/models/app/automations/actions/filter/index.ts`

## US-AUTOMATIONS-ACTIONS-FILTER: Filter Action

**As a** developer,
**I want to** configure filter actions with the `continue` operator,
**so that** automations can conditionally stop or skip remaining actions based on runtime conditions.

### Overview

The filter action evaluates a condition and determines whether the automation should continue or stop. When the condition evaluates to false, the `onFalse` property controls the behavior: `stop` halts the entire automation, while `skip` marks the action as skipped and continues to the next action. This enables conditional execution without branching.

### Condition Group Logic (`and` / `or`)

A `condition` is a **condition group** (`ConditionGroup`) whose combinator is declared by the **`logic`** key (`'and'` | `'or'`, default `'and'`). This is the same key used by record-trigger filters and the `path` branching action:

- `logic: 'and'` (or omitted): the group passes only when **every** condition matches.
- `logic: 'or'`: the group passes when **any** condition matches, and stops only when **none** match.

The combinator key is `logic` (per `src/domain/models/app/automations/conditions.ts` → `ConditionGroupSchema`); an `operator` key on the group is not part of the schema and must not be consulted.

### Configuration

```yaml
automations:
  - name: premium-only-flow
    trigger:
      type: webhook
    actions:
      - name: fetchUser
        type: http
        operator: request
        props:
          url: https://api.example.com/users/{{trigger.data.userId}}
          method: GET

      - name: checkPremium
        type: filter
        operator: continue
        props:
          condition:
            conditions:
              - field: '{{fetchUser.response.body.plan}}'
                operator: equals
                value: premium
          onFalse: stop
```

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                         | Status |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-001          | Filter action stops or skips based on conditions (run status: skipped)                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-002          | Filter action evaluates AND/OR condition groups correctly                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-003          | Filter `logic: 'or'` group passes when ANY single condition matches                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-004          | Filter `logic: 'or'` group stops only when NO condition matches                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-005          | A filter on a record list stops the run when the list is empty and lets it continue when it has rows, reading `{{<step>.records}}`                                | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-006          | A filter with `in` or `notIn` reads a list the request fills through one whole template as a list, and a list holding an object fails the run naming the operator | ✅     |
| APP-AUTOMATION-ACTION-FILTER-CONTINUE-REGRESSION-2 | A reminder is logged only when its task list has rows                                                                                                             | ✅     |

### Continuing only when a list has rows (`-005`)

`isEmpty` and `isNotEmpty` read emptiness by the rule every surface shares: a value is empty when it is missing, null, `''`, `[]` or `{}`, and nothing else is (the path story's `-008` pins the boundaries). To let a run go on only when a `record/list` step found something, test `{{<step>.records}}`, the list. The whole step output `{{<step>.result}}` is an object with keys, so it is a value even when its list is empty.

### Lists a run fills (`-006`)

The value of `in` or `notIn` may be one whole `{{template}}` that resolves to a list, such as a list the webhook caller sends. It reaches the condition as a list, never as the text its members join into: a plan spelt `team,enterprise` is not in the list `["team", "enterprise"]`. Every member must be a plain value (text, a number, true/false or null); a list holding an object or a nested list fails the run with an error naming the operator, and nothing after the filter runs.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/filter/continue.ts`
- **Index**: `src/domain/models/app/automations/actions/filter/index.ts`
- **Conditions**: `src/domain/models/app/automations/conditions.ts`
- **Evaluator**: `src/application/use-cases/automations/action-handlers/filter.ts`
