# Approval & Delay Actions

> The two families that pause a running workflow: one waiting on a person, the other on time or on an external system.

Use when the person asks: "a manager must approve refunds first", "wait two days, then send the follow-up", "send the reminder the day before the appointment", "the API allows one call a second".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
automations:
  - name: refund-request
    trigger: { type: record, table: refunds, events: [create] }
    actions:
      - name: approveRefund
        type: approval
        operator: request
        props:
          approvers: all-admins # default; or addresses and role names
          message: 'Approve refund of {{trigger.data.record.amount}}?'
          timeout: 48h
          onTimeout: reject # or approve: only you know which is safe
          onReject: continue
      - name: log
        type: record
        operator: update
        props:
          table: refunds
          id: '{{trigger.data.record.id}}'
          data: { decision: '{{approveRefund.result.decision}}' }
      - { name: waitTwoDays, type: delay, operator: wait, props: { duration: 2d } } # or until: an instant
      - { name: pace, type: delay, operator: queue, props: { interval: 1s } }
tables:
  - name: refunds
    fields:
      [{ id: 1, name: amount, type: decimal }, { id: 2, name: decision, type: single-line-text }]
```

<!-- sovrium:options ApprovalRequestActionSchema -->

<!-- sovrium:options DelayActionSchema -->

## Constraints on approval

- `approval/request` pauses the run, notifies the approvers, and resumes once someone decides or the timeout fires. Approvers are accounts, so the app needs an `auth` block. `options` (a list of `{ value, label }`) defaults to approve and reject.
- The output reads `decision` (`approved` or `rejected`), `resolvedBy` (`user`, `timeout` or `quorum`) and `resolverId`. A rejection ends the run unless `onReject: continue`.
- Without `timeout`, the request waits indefinitely. A `timeout` (`24h`, `7d`) must name its `onTimeout`, `approve` or `reject`; one without it, or `onTimeout: escalate`, is refused at validation. The request resolves within a minute of its deadline; an answer after it gets `409`.
- The paused run resumes in its own row, where it stood, even inside a loop or a branch. Earlier steps keep their outputs.
- Emails, reminders and who may decide: **Approval Emails & Approvers**. On one record or whole tables, frozen while it waits: **Approvals on Records & Tables**.

## Constraints on delay

- `delay/wait` pauses for a `duration` (`30m`, `2d`) or `until` an ISO 8601 instant. An `until` without an offset is read in `SOVRIUM_TIMEZONE`; one already past continues at once.
- A wait over one minute parks the run as `waiting-delay`. The trigger is answered at once; a sweep resumes the run within a minute of `resumeAt`, in its own row.
- 90 days at most: a longer `duration` is refused at validation; a further `until` fails the step. Use a `cron` trigger reading due records.
- A long wait resumes on that day's config. If the automation, the step or a loop or branch around it was renamed or removed, the run is cancelled. Later steps read what earlier ones returned; the history shows `***` for a password or secret.
- A paused automation keeps its due runs waiting. A loop that waits once per item parks once per item.
- `delay/queue` spaces the next step by `interval`, at most one minute, for a rate-limited API. Runs started together are not spaced from one another; a throttle in minutes belongs on a `cron` trigger.
- `delay/webhook` answers a `callbackUrl` and waits up to `timeout`. No route receives the callback yet, so the timeout is the outcome: the run continues and the step reads `timedOut: true`. Without `timeout`, it continues at once.

## Prove it live

`GET /api/automations/approvals?status=pending` lists the refund request to an admin; once decided, the run detail shows `decision`, then `waitTwoDays` as `waiting-delay`.
