# Approval Emails & Approvers

> Let approvers decide from the email, remind those who have not answered, and say who may resolve a request and how many must agree.

Use when the person asks: "let the manager approve straight from the email", "remind them every day until they answer", "two of the three partners must agree", "the approver left the company, release it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
automations:
  - name: refund-check
    trigger: { type: webhook, method: POST }
    actions:
      - name: askManager
        type: approval
        operator: request
        props:
          approvers: ['{{trigger.data.body.manager}}', finance@riverside.example, admin]
          message: 'Refund {{trigger.data.body.amount}} EUR on {{trigger.data.body.order}}?'
          notifyVia: email # default; or both, or webhook
          decideByEmail: true # Approve and Reject links, no sign-in
          reminders: { every: 24h, max: 3 }
          require: majority # or all, or a number from 1 to 50
          timeout: 48h
          onTimeout: reject
```

## Constraints on email

- With `notifyVia: email` (the default) or `both`, each approver gets an email restating the message. `decideByEmail: true` adds **Approve** and **Reject** links that decide without signing in. `reminders` emails the approvers who have not answered again while the request waits.
- At most 50 accounts are emailed per request; the others answer in the app.
- One automation sends at most `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` approval emails an hour (200; `0` sends none). Emails past it are never sent, and the server logs a warning.
- A link only opens a confirmation page: a mail scanner fetching it decides nothing. Do not forward the email.
- A link expires at the deadline, or after 72 hours. A forged or expired link, or a recipient no longer an approver, gets `404`. An already-decided request gets `409`.
- An approver who must still enrol in two-step verification, or whose `auth.networkAccess` excludes the address, gets `404` until that is settled.
- Refused at validation: `decideByEmail` or `reminders` with `notifyVia: webhook`, an `every` under an hour, or a `max` outside 1 to 10.

## Constraints on approvers

- A request is resolved by a named approver, the timeout, or an admin (the `admin` role or the app's top role, never `admin-viewer`). An admin can always release a request whose approvers left. Anyone else gets `404`. With `auth.passkeys.requireForAdmin` on, an admin signed in without a passkey, or using an API key, answers only the requests that ask her; the emailed links work as before.
- A listed address counts for the account that held it when the request was made. An account registered later with that address does not.
- `require: all`, `majority` or a number from 1 to 50 counts each approver once; by default the first answer decides. An approver who can no longer answer leaves the count; once it cannot be reached, the request is rejected with `resolvedBy: quorum`.
- A `require` above the number of approvers fails the step at once. `require` with custom `options` is refused.
- An app with no `auth` block has nobody to resolve its requests.

## Prove it live

`GET /api/automations/approvals?status=pending` lists what waits on the caller. Each approver receives one email with the two links; opening one shows a confirmation page, and confirming resumes the run.
