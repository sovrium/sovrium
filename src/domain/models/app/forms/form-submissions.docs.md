# Form Submissions

> The built-in submission ledger, its lifecycle statuses, and the transaction that keeps a ledger row from promising a record that was never written.

Use when the person asks: "where do form answers go?", "keep a copy of every submission", "don't store submissions from the page form", "why does this submission say failed?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: incidents
    fields: [{ id: 1, name: summary, type: long-text }]
forms:
  - id: 2
    name: report-incident
    title: Report an incident
    submitTo:
      table: incidents
      storeSubmission: true # also keep reports sent through a page placement
    fields: [{ kind: table-field, column: summary, required: true }]
```

## Constraints

- A submission on a form's own page goes into the ledger, and into the bound table when the form names one. The two writes commit in one transaction: if the table write fails, neither is kept, and the submitter sees an error naming the column.
- A bound automation runs after the commit; the submitter does not wait. An automation failure keeps the submission.
- `storeSubmission` omitted: stored on the form's own route, not through a `formRef` placement. `true`: stored on both. `false`: on neither. Table rows and automations are unaffected.
- Refused: `storeSubmission: false` with neither a table nor an automation.
- The ledger keeps each answer as typed, a password in an ordinary question included. Do not ask for one: invite the person with `auth/inviteUser` (**Auth Actions**).
- With no ledger row, `$submission.id` is empty in the success message and redirect.
- A form with `availability.maxSubmissions` always writes its ledger row, since the cap counts those rows.
- Sent twice: **Duplicate Submissions**. A public summary: **Form Results Summary**.

## Constraints on the ledger

- Columns: `id` (UUID, surfaced to success templates), `form_name`, `form_id`, `submitted_at` (server clock), `submitter_user_id`, `submitter_ip_hash` (salted and hashed; the raw address is not kept), `user_agent`, `data` (the validated payload), `linked_record_table`, `linked_record_id`, `status`, `status_reason`.
- `received`: accepted and written; moves to `processing` or `done`. `processing`: the bound automation is running; moves to `done` or `failed`.
- Terminal: `done` (every write and the automation completed); `spam` (kept for moderation); `failed` (the automation failed, used its retries, timed out or was cancelled).
- `status_reason` is set on `failed` or `spam`; the platform writes `honeypot` and the two `rate_limit_*` reasons.
- `status` is a plain text column, not a database enum.

## Prove it live

Submit `/forms/report-incident`: a new incident and a ledger entry with `status` `done` appear together.
