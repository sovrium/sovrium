# Approval & Delay Actions

> The two families that pause a running workflow: one waiting on a person, the other on time or on an external system.

## Approval: a human in the loop

`approval/request` pauses the run, notifies the approvers, and resumes once someone decides or the timeout fires. Approvers are accounts, so the app needs an `auth` block.

```yaml
- name: approveRefund
  type: approval
  operator: request
  props:
    approvers: all-admins
    message: 'Approve refund of {{trigger.data.amount}} for order {{trigger.data.id}}?'
    options:
      - { value: approve, label: 'Approve refund' }
      - { value: reject, label: 'Deny' }
    timeout: 48h
    onTimeout: reject
    notifyVia: email
```

`approvers` is `all-admins` (the default) or a list of addresses and role names. `options` defaults to approve and reject. Without `timeout`, the request waits indefinitely.

<!-- sovrium:options ApprovalRequestActionSchema -->

### Branching on the decision

The step's output reads `decision` (`approved` or `rejected`), `resolvedBy` (`user`, `timeout` or `quorum`) and `resolverId`. A rejection ends the run unless `onReject: continue`:

```yaml
- name: managerDecision
  type: approval
  operator: request
  props:
    message: 'Time off for {{trigger.data.subject}}?'
    onReject: continue
- name: recordDecision
  type: record
  operator: create
  props:
    table: time_off_decisions
    data: { decision: '{{managerDecision.result.decision}}' }
```

The paused run resumes in its own row, where it stood, even inside a loop or a branch. Earlier steps keep their outputs.

### Deciding from the email

With `notifyVia: email` (the default) or `both`, each approver gets an email restating the message. `decideByEmail: true` adds **Approve** and **Reject** links that decide without signing in.

```yaml
- name: askManager
  type: approval
  operator: request
  props:
    approvers: ['{{trigger.data.body.manager}}']
    message: 'Refund {{trigger.data.body.amount}} EUR on {{trigger.data.body.order}}?'
    decideByEmail: true
    timeout: 48h
    onTimeout: reject
```

`reminders: { every: 24h, max: 3 }` emails the approvers who have not answered again while the request waits.

:::details Limits of approval email

- At most 50 accounts are emailed per request; the others answer in the app.
- One automation sends at most `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` approval emails an hour (200; `0` sends none). Emails past it are never sent, and the server logs a warning.
- A link only opens a confirmation page: a mail scanner fetching it decides nothing. Do not forward the email.
- A link expires at the deadline, or after 72 hours. A forged or expired link, or a recipient no longer an approver, gets `404`. An already-decided request gets `409`.
- An approver who must still enrol in two-step verification, or whose `auth.networkAccess` excludes the address, gets `404` until that is settled.
- `decideByEmail` or `reminders` with `notifyVia: webhook`, an `every` under an hour, or a `max` outside 1 to 10 is refused at validation.

:::

### Who may resolve it

A named approver, the timeout, or an admin (the `admin` role or the app's top role, never `admin-viewer`). An admin can always release a request whose approvers left. Anyone else gets `404`. `GET /api/automations/approvals?status=pending` lists what waits on the caller.

:::details Who counts as an approver

- A listed address counts for the account that held it when the request was made. An account registered later with that address does not.
- `require: all`, `majority` or a number from 1 to 50 counts each approver once; by default the first answer decides. An approver who can no longer answer leaves the count; once it cannot be reached, the request is rejected with `resolvedBy: quorum`.
- A `require` above the number of approvers fails the step at once. `require` with custom `options` is refused.
- An app with no `auth` block has nobody to resolve its requests.

:::

### Decide what a timeout means

A `timeout` (`24h`, `7d`) must name its `onTimeout`, `approve` or `reject`: only you know which is safe. The request resolves within a minute of its deadline, and an answer after it gets `409`.

:::details When a timeout is refused

- A `timeout` without `onTimeout`, or `onTimeout: escalate`, is refused at validation.

:::

Raising the request on a record or on whole tables, and freezing them while it waits, is in **Approvals on Records & Tables**.

## Delay: wait, queue, callback

<!-- sovrium:options DelayActionSchema -->

### `wait`

`delay/wait` pauses for a `duration` (`30m`, `2d`) or `until` an ISO 8601 instant. An `until` without an offset is read in `SOVRIUM_TIMEZONE`; one already past continues at once.

```yaml
- name: waitUntilDayBefore
  type: delay
  operator: wait
  props: { until: '{{steps.dayBefore.instant}}' }
```

A wait over one minute parks the run as `waiting-delay`. The trigger is answered at once, and a sweep resumes the run within a minute of `resumeAt`, in its own row.

:::details What a long wait changes

- 90 days at most: a longer `duration` is refused at validation; a further `until` fails the step. Use a `cron` trigger reading due records instead.
- It resumes against the config of the day it resumes. If the automation, the step or a loop or branch around it was renamed or removed, the run is cancelled.
- A secret a step returned before the wait comes back masked.
- A paused automation keeps its due runs waiting. A loop that waits once per item parks once per item.

:::

### `queue`

`delay/queue` spaces the next step by `interval`, at most one minute, for a rate-limited API.

```yaml
- name: paceApiCalls
  type: delay
  operator: queue
  props: { interval: 1s }
```

Runs started together are not spaced from one another; a throttle in minutes belongs on a `cron` trigger.

### `webhook`

`delay/webhook` answers a `callbackUrl` and waits up to `timeout` for an outside system.

```yaml
- name: awaitProcessing
  type: delay
  operator: webhook
  props:
    callbackId: 'job-{{trigger.data.id}}'
    timeout: 2h
    onTimeout: continue
```

:::details What a callback wait does today

No route receives the callback yet, so the timeout is the outcome: the run continues and the step reads `timedOut: true`. Without `timeout`, it continues at once.

:::
