# Sub-Workflow Actions

> One workflow invoking another: calling a target, returning a result, and the depth guard that stops a chain calling itself.

The `automation` family lets one workflow call another, so a step five automations share becomes one automation they all call.

```yaml
- name: enrich
  type: automation
  operator: call
  props:
    name: enrich-lead
    inputData: { email: '{{trigger.data.record.email}}' }
    mode: sync
    maxDepth: 10
```

## Calling

`automation/call` runs another automation of the app. Give the target an `automation-call` trigger: its `inputSchema` checks the input, read at `{{trigger.input.*}}`.

`mode: sync` (the default) waits for the callee; `async` fires and continues. A failed `sync` callee fails the call step, and the run with it unless `continueOnError` is set. Bound a call's duration with the step's `timeout`.

<!-- sovrium:options AutomationCallActionSchema -->

To start one run per item, put an `async` call inside a `loop`. A called run's detail names its caller as `parentRunId`.

:::details When a call is refused or fails

- A call that would re-enter an automation already running in the chain fails as a circular reference.
- A call past `maxDepth` (1 to 100, 10 by default) fails before the callee starts. The callee reads `{{trigger.depth}}` and `{{trigger.caller}}`.
- A call from a run someone started by hand runs the callee as that person, at every depth: a record she may not read fails as missing. A run nobody started calls as the system.
- The person who started the chain cannot read the called run unless she is an admin or a named approver: it answers `404`.

:::

## Returning

`automation/return` hands `data` back to the caller, which reads it at `{{<call step>.result.*}}`: `{{enrich.result.score}}` here.

<!-- sovrium:options AutomationReturnActionSchema -->

```yaml
- name: done
  type: automation
  operator: return
  props:
    data:
      score: '{{computeScore.result}}'
      tier: '{{classify.result}}'
```

:::details When a return is refused

`data` is required; a return without it is refused at load. The property is `data`, not `output`: `output` belongs to `flow/stop`, which ends a run.

:::

## Which tool to reach for

| You want                                      | Reach for                     |
| --------------------------------------------- | ----------------------------- |
| Reuse a step across several automations       | A call in `sync` mode         |
| Start long work without blocking this run     | A call in `async` mode        |
| Be notified when some other automation breaks | An automation-failure trigger |
| Recover from a failing step inside _this_ run | A per-action retry            |
