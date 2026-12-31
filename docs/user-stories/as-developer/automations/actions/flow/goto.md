# Action Type: Flow Go-To (Jump Back)

> **Feature Area**: Automations - Workflow Execution Control
> **Schema**: `src/domain/models/app/automations/actions/flow/goto.ts`
> **E2E Specs**: `specs/automations/actions/flow/goto.spec.ts`
> **Companion Story**: [flow.md](../flow.md) (`US-AUTOMATIONS-ACTIONS-FLOW` — `flow/stop`, which ends a run from any depth)

---

## US-AUTOMATIONS-ACTIONS-FLOW-GOTO: Jump Back While a Condition Holds

**As a** developer,
**I want to** send a run back to an earlier step while a condition holds, a bounded number of times,
**so that** an automation can check something again until it is ready, without a list to loop over and without ever running for ever.

### Overview

Baserow's "go to another node" sends a run back to an earlier step, which is how a workflow checks something again until it is ready: an export being built, a payment being settled, a label being printed. `flow/goto` names the earlier step in `step`, the `condition` under which the run jumps (the same condition group a filter takes) and an optional `maxJumps`, 10 by default and at most 1000. While the condition holds the run goes back, and every step from the target on runs again; a later step reads the newest output of each, never an earlier pass's. Once the condition no longer holds, the run carries on past the jump.

The target is an earlier step of the same sequence: the top level, or the same branch or loop body. A jump forward, to an unknown name, to itself or into another sequence is refused when the config is validated, because a sequence stays a list read top to bottom and a skip forward is what a `path` branch is for. The bound makes every run finite: a jump whose condition still holds once its jumps are spent fails the run, naming the jump, its target and the bound, since a poll that never converges is a defect to see rather than a run to let pass. A jump may sit after a pause: an approval or a long delay between the target and the jump does not stop it, and the run resumed after the pause goes back past it, so "ask the supervisor again until the label is ready" is a loop of its own. Each pass's approval records its own answer. Every pass counts toward the run's step ceiling (DEC-1379). Decision: DEC-1367.

```yaml
automations:
  - name: wait-for-label
    trigger:
      type: webhook
      method: POST
    actions:
      - name: askCarrier
        type: http
        operator: get
        props:
          url: 'https://carrier.example.com/labels/{{trigger.data.body.parcel}}'
      - name: checkAgain
        type: flow
        operator: goto
        props:
          step: askCarrier
          maxJumps: 20
          condition:
            conditions:
              - field: '{{askCarrier.response.body.status}}'
                operator: notEquals
                value: ready
      - name: storeLabel
        type: record
        operator: create
        props:
          table: labels
          data: { url: '{{askCarrier.response.body.url}}' }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-FLOW-GOTO-001 | While its condition holds, a `flow/goto` sends the run back to the earlier step it names: that step and every step after it run again, reading the newest outputs, and the run history lists each pass in order          | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-002 | A jump whose condition still holds once `maxJumps` jumps are spent fails the run, naming the jump step, its target and the bound, and the steps after it never run                                                       | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-003 | A jump to a later step, to an unknown step, to itself, or to a step of another sequence is refused when the config is validated, naming the jump step and its target                                                     | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-004 | A jump inside a loop body goes back within the same item: each item checks again on its own, and the next item starts from the body's first step                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-005 | A `flow/goto` placed after an approval goes back to a step before the pause: the steps from the target run again and the run pauses on a new request                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-006 | An approval answered after a jump records its decision on the step row of the pass that paused, never on an earlier pass row                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-007 | A step tolerated by `continueOnError` that succeeded on a first pass and fails on the pass after a jump is read by a later step as failed, with that pass's error, and the earlier pass's value is no longer readable    | ✅     |
| APP-AUTOMATION-ACTION-FLOW-GOTO-008 | A manual run's answer is built from what its steps stand by after a jump: a step tolerated by `continueOnError` that answered on the first pass and failed on the second lends none of its first-pass keys to the answer | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/flow/goto.ts`
- **Where a sequence runs**: `src/application/use-cases/automations/run/action-loop.ts` (the top level) and `src/application/use-cases/automations/action-handlers/nested-sequence.ts` (branch and loop bodies); the jump rewinds the cursor of the sequence it sits in, and its target check sits beside the other cross-step checks run at validation (`reserved-step-name-validation.ts` in `src/domain/models/app/automations/`)
- **Decision**: DEC-1367; a tolerated failure on a later pass replaces the earlier pass (`-007`, DEC-1379 Amendment A1 point 8); the run's output is rebuilt from the latest pass of each step, a pause after a jump included (`-008`, DEC-1421 point 21; the pause fold is a unit contract of `step-outcome.ts`)
