# Code Actions

> Running custom TypeScript as a step, with a typed context that can invoke other actions, and the two things that context deliberately does not carry.

Use when the person asks: "compute the lead score with my own formula", "no action does this, write a bit of code", "call the API and keep only the score".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: score-lead
    trigger: { type: record, table: leads, events: [create] }
    actions:
      - name: enrichLead
        type: code
        operator: runTypescript
        props:
          inputData:
            url: '{{trigger.data.record.profile_url}}'
            ref: 'lead-{{trigger.data.record.id}}' # text around a reference stays text
            amount: '{{number trigger.data.record.budget}}' # a helper: arrives as a number
          timeout: 30000 # 1000 to 300000 ms
          code: |
            async function execute(context) {
              const res = await context.actions.http.get({ url: context.inputData.url })
              context.log.info('scored', res.body.score)
              return { score: res.body.score, status: res.status }
            }
tables:
  - {
      name: leads,
      fields: [{ id: 1, name: profile_url, type: url }, { id: 2, name: budget, type: decimal }],
    }
```

<!-- sovrium:options CodeRunTypescriptActionSchema -->

## Constraints on the code

- Write a named `execute(context)` function; Sovrium type-checks it when the server starts. The return value is the step's output; a thrown error fails the step.
- In a TypeScript config, `String(function execute(context: CodeContext) { … })` gives editor autocompletion.
- `context.inputData`: the template-resolved `inputData`. One reference (`'{{listTasks.records}}'`) arrives as the list itself; a relationship (`'{{trigger.data.record.contact}}'`) as the related id.
- `context.actions`: native actions and reusable templates (**Calling Actions from Code**). `context.env`: environment variables, sensitive values redacted in logs. `context.run`: this call's metadata; `context.run.attempt` is the 1-indexed retry attempt.
- `context.log` has `info`, `warn`, `error` and `debug`; it keeps at most 200 entries of 2,000 characters per step, secrets replaced by `***`, in `steps[].logs` of the run.
- In an app serving customer organisations, only an automation with `organizations: all` gets `context.actions`; the code of any other computes on its input alone.
- There is no `context.trigger` and no `context.steps`. Pass the trigger data and earlier outputs through `inputData`, so the run history shows what the code saw.
- A `$env.NAME` or `{{…}}` string the code passes to `context.actions` is sent as written. Read `context.env` and render templates in the code first.
- Refused at validation: a `{{…}}` in the code of a step in a loop or a branch: use `inputData`. The comment lines at the top of the code are not read. In any other step it stays plain text.

## Constraints on isolation

- Each code step runs on its own thread. `props.timeout` (30,000 ms by default) and the step's `timeout` stop it, even in a tight loop; the smaller wins. The step fails with `code action exceeded timeout of <n>ms`, and the app keeps answering meanwhile.
- Actions called before a timeout keep their effect; nothing is rolled back.
- Nothing left in a variable survives into the next run.
- The thread sees only the variables the app's `env` declares, never one the server keeps for itself, even when declared.
- A value in `context` that cannot be copied as plain data fails the step before the code runs.
- It is not a sandbox. Code uses the server's memory, and reaches the network without the private-network guard, internal addresses included. Never let an untrusted author write a code step.
- Code an agent writes is not a code step: it reaches only what the agent's `tools` list, with an empty `context.env` and no network, file or timer. The agent needs `code.runTypescript` in `tools.actions` and `permissions.trigger: none`, else the config is refused at load (**Agent Tools**).

## Prove it live

`sovrium validate` type-checks the code. `sovrium automations test score-lead --input run.json` shows the step's output `{ score, status }` and the `scored` line in its logs.
