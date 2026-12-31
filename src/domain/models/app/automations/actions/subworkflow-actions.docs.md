# Sub-Workflow Actions

> One workflow invoking another: calling a target, returning a result, and the depth guard that stops a chain calling itself.

Use when the person asks: "five automations do the same enrichment, make it one", "run the scoring automation and use its answer", "start one run per customer without waiting".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: enrich-lead
    trigger: { type: automation-call, inputSchema: { email: { type: string } } }
    actions:
      - name: done
        type: automation
        operator: return
        props: { data: { score: 42, tier: gold } } # read by the caller
  - name: new-lead
    trigger: { type: record, table: leads, events: [create] }
    actions:
      - name: enrich
        type: automation
        operator: call
        props:
          name: enrich-lead
          inputData: { email: '{{trigger.data.record.email}}' }
          mode: sync # default; async fires and continues
          maxDepth: 10
      - name: note
        type: email
        operator: send
        props:
          {
            to: sales@riverside.example,
            subject: 'Lead tier {{enrich.result.tier}}',
            body: 'Score {{enrich.result.score}}',
          }
tables:
  - { name: leads, fields: [{ id: 1, name: email, type: email }] }
```

<!-- sovrium:options AutomationCallActionSchema -->

<!-- sovrium:options AutomationReturnActionSchema -->

## Constraints on calling

- `automation/call` runs another automation of the app. Give the target an `automation-call` trigger: its `inputSchema` checks the input, read at `{{trigger.input.*}}`.
- `mode: sync` (the default) waits for the callee; `async` fires and continues. A failed `sync` callee fails the call step, and the run with it unless `continueOnError` is set. Bound a call's duration with the step's `timeout`.
- One run per item: an `async` call inside a `loop`. A called run's detail names its caller as `parentRunId`.
- A call that would re-enter an automation already running in the chain fails as a circular reference.
- A call past `maxDepth` (1 to 100, 10 by default) fails before the callee starts. The callee reads `{{trigger.depth}}` and `{{trigger.caller}}`.
- A call from a run someone started by hand runs the callee as that person, at every depth: a record she may not read fails as missing. A run nobody started calls as the system.
- The person who started the chain cannot read the called run unless she is an admin or a named approver: it answers `404`.

## Constraints on returning

- `automation/return` hands `data` back; the caller reads it at `{{<call step>.result.*}}`, here `{{enrich.result.score}}`.
- `data` is required; a return without it is refused at load. The property is `data`, not `output`: `output` belongs to `flow/stop`, which ends a run.
- Reuse a step across automations: a `sync` call. Long work without blocking: an `async` call. Hear when another automation breaks: an `automation-failure` trigger. Recover a failing step inside this run: a per-action retry.

## Prove it live

Creating a `leads` record runs `new-lead`; its run detail shows the `enrich` step's result `{ score: 42, tier: gold }`, and the called run's detail names it as `parentRunId`.
