# Calling Actions from Code

> From a code step, update records, call HTTP or another automation through `context.actions`, with the same props and checks as a configured step.

Use when the person asks: "in the code, mark the membership as qualified", "the code should call the API and retry when it is rate-limited", "add the user to a group from the code".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: qualify-member
    trigger: { type: record, table: memberships, events: [create] }
    actions:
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
tables:
  - { name: memberships, fields: [{ id: 1, name: status, type: single-line-text }] }
```

## Constraints on calls

- `context.actions.<family>.<operator>(props)` takes the same props as the configured step and resolves to its output.
- `record.create({ table, data })` resolves to `{ id }` of the new row.
- `record.update({ table, id, data })` names the rows by `id`, or a `filter` such as `id equals`, and resolves to `{ updated, ids }`. One naming neither `id` nor `filter` fails; one whose filter matches nothing succeeds with `{ updated: 0, ids: [] }`.
- `record.upsert({ table, id or filter, data })` creates the row when nothing matches and resolves to `{ operation: 'created' or 'updated', id }`.
- `record.delete({ table, filter })` resolves to `{ deletedCount }`.
- `context.actions.automation.call({ name, inputData, mode, maxDepth })` calls another automation (**Sub-Workflow Actions**). A circular call, or one past `maxDepth`, rejects before the callee starts.
- `context.actions.ref('<name>', { label })` calls a named action (**Reusable Actions**). Where that action is code, its source takes a text between quotes, `'$label'`, and refuses it outside them.
- `context.actions.ssh.command({ connection, command, args, stdin })` runs `command` as written, the script's own options in it. Text that comes from outside goes in `args`, after a literal `--`, or in `stdin` (**SSH Command Action**).
- `context.actions.auth.addToGroup` and `removeFromGroup` resolve to `{ userId, group, changed }`. A group the config does not declare rejects `addToGroup`.

## Constraints refused

- Every call is checked against the settings of the same configured step, before anything is sent or written, and nothing is adjusted: an `http` `timeout` outside 1000 to 120000 or written as `'5000'`, a `paginate` above 1000, `http.request` without `method`, a `pdf` step without `output`, an `opacity` above 1, `width: '800'` as text. The step fails naming the setting, and is not retried.
- A browser agent's `credentials` take only `$env.NAME` and `{{totp $env.NAME}}`. A whole `$env.NAME` in the code source is replaced by its value and then refused; build it as `'$' + 'env.PORTAL_PASSWORD'`.
- An `http` call resolves on `2xx` and rejects otherwise. The rejection has `code` (`http-error`, `private-host`, `insecure-scheme`, `blocked-host`, `timeout`, `dns`, `connection`, `tls`) and, when an answer arrived, `status` and `headers`, so a retry can read `headers['retry-after']`. A call of `loop.each`, `loop.repeat` or `path.branch` rejects with those of the action that failed in it.
- Those `headers` are not masked beyond `set-cookie`. Do not return them whole: whoever reads the run would see a secret the upstream echoes.

## Prove it live

Creating a `memberships` record runs `qualify-member`; the step's output reads `{ qualified: 1 }` and the record's `status` is `Qualified`.
