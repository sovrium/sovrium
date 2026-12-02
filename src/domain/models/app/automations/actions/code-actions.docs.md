# Code Actions

> Running custom TypeScript as a step, with a typed context that can invoke other actions, and the two things that context deliberately does not carry.

A `code` step runs TypeScript for logic the declarative actions do not cover. Write a named `execute(context)` function; Sovrium type-checks it when the server starts.

```yaml
- name: enrich-lead
  type: code
  operator: runTypescript
  props:
    inputData: { url: '{{trigger.data.profile_url}}' }
    timeout: 30000 # 1000 to 300000 ms
    code: |
      async function execute(context) {
        const res = await context.actions.http.get({ url: context.inputData.url })
        context.log.info('scored', res.body.score)
        return { score: res.body.score, status: res.status }
      }
```

The return value is the step's output. A thrown error fails the step. In a TypeScript config, `String(function execute(context: CodeContext) { … })` gives editor autocompletion.

<!-- sovrium:options CodeRunTypescriptActionSchema -->

## The context

| Member              | Carries                                                                             |
| ------------------- | ----------------------------------------------------------------------------------- |
| `context.inputData` | The template-resolved inputs declared in the `inputData` property                   |
| `context.actions`   | Native actions and reusable templates, invocable from inside the code               |
| `context.env`       | Environment variables, with sensitive values redacted in logs                       |
| `context.log`       | `info`, `warn`, `error` (and `debug`): each call is kept in the step's run log      |
| `context.run`       | Metadata for this call; `context.run.attempt` is the 1-indexed retry attempt number |

There is no `context.trigger` and no `context.steps`. Pass the trigger data and earlier outputs through `inputData`, so the run history shows what the code saw.

```yaml
inputData:
  tasks: '{{listTasks.records}}' # one reference: arrives as the list itself
  amount: '{{number trigger.data.amount}}' # a helper: arrives as a number
  ref: 'order-{{trigger.data.id}}' # text around a reference: stays text
  contact: '{{trigger.data.record.contact}}' # a relationship: the related id
```

:::details What `context` does not resolve

- A `$env.NAME` or `{{…}}` string the code passes to `context.actions` is sent as written. Read `context.env` and render templates in the code first.
- `context.log` keeps at most 200 entries of 2,000 characters per step, with secrets replaced by `***`. They appear in `steps[].logs` of the run.

:::

## Calling actions from code

`context.actions.<family>.<operator>(props)` takes the same props as the configured step and resolves to its output.

```yaml
- name: qualify
  type: code
  operator: runTypescript
  props:
    inputData: { membershipId: '{{trigger.data.record.id}}' }
    code: |
      async function execute(context) {
        const result = await context.actions.record.update({
          table: 'memberships',
          id: context.inputData.membershipId,
          data: { status: 'Qualified' },
        })
        return { qualified: result.updated }
      }
```

| Call                                           | Names the row(s) by                                    | Resolves to                                              |
| ---------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| `record.create({ table, data })`               | —                                                      | `{ id }` of the new row                                  |
| `record.update({ table, id, data })`           | `id`, or a `filter` such as `id equals`                | `{ updated, ids }`: how many rows changed, and their ids |
| `record.upsert({ table, id or filter, data })` | `id` or `filter`; creates the row when nothing matches | `{ operation: 'created' or 'updated', id }`              |
| `record.delete({ table, filter })`             | `filter`                                               | `{ deletedCount }`                                       |

`context.actions.automation.call({ name, inputData, mode, maxDepth })` calls another automation; see **Sub-Workflow Actions**. `context.actions.auth.addToGroup` and `removeFromGroup` resolve to `{ userId, group, changed }`.

:::details When a call from code is refused

- Every call is checked against the settings of the same configured step, before anything is sent or written, and nothing is adjusted: an `http` `timeout` outside 1000 to 120000 or written as `'5000'`, a `paginate` above 1000, `http.request` without `method`, a `pdf` step without `output`, an `opacity` above 1, `width: '800'` as text. The step fails naming the setting, and is not retried.
- An `update` naming neither `id` nor `filter` fails. One whose filter matches nothing succeeds with `{ updated: 0, ids: [] }`.
- A group the config does not declare rejects `addToGroup`.
- A circular `automation.call`, or one past `maxDepth`, rejects before the callee starts.
- A browser agent's `credentials` take only `$env.NAME` and `{{totp $env.NAME}}`. A whole `$env.NAME` in the code source is replaced by its value and then refused; build it as `'$' + 'env.PORTAL_PASSWORD'`.

:::

:::details What a rejected `http` call carries

- It resolves on `2xx` and rejects otherwise. The rejection has `code` (`http-error`, `private-host`, `insecure-scheme`, `blocked-host`, `timeout`, `dns`, `connection`, `tls`) and, when an answer arrived, `status` and `headers`, so a retry can read `headers['retry-after']`.
- Those `headers` are not masked beyond `set-cookie`. Do not return them whole: whoever reads the run would see a secret the upstream echoes.

:::

## Timeouts and isolation

Each code step runs on its own thread. `props.timeout` (30,000 ms by default) and the step's `timeout` stop it, even in a tight loop; the smaller wins. The step fails with `code action exceeded timeout of <n>ms`, and the app keeps answering meanwhile.

:::details What a code step can and cannot reach

- Actions called before a timeout keep their effect; nothing is rolled back.
- Nothing a run leaves in a variable survives into the next run.
- The thread sees only the variables the app's `env` declares, never the server's own.
- A value in `context` that cannot be copied as plain data fails the step before the code runs.
- It is not a sandbox. Code uses the server's memory, and reaches the network without the private-network guard, internal addresses included. Never let an untrusted author write a code step.

:::

## Code an agent writes

An agent may hold `code.runTypescript` in its `tools.actions` only when no person can reach it: its `permissions.trigger` is `none`. An agent people can chat with or call refuses the action at load.
