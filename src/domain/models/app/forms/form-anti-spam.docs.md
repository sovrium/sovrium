# Anti-Spam, Attribution & Analytics

> Keeping junk out of a public write endpoint, recording who submitted, and excluding a form from aggregate reporting.

Use when the person asks: "stop the spam on the contact form", "who filled in this form?", "keep the health form out of the charts", "why does my form say too many requests?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: leads
    fields: [{ id: 1, name: email, type: email, unique: true }]
forms:
  - id: 1
    name: contact
    title: Contact Sales
    submitTo: { table: leads }
    analytics: { enabled: false } # out of the console's aggregate charts; submissions still listed
    fields: [{ kind: table-field, column: email, required: true }]
```

<!-- sovrium:options FormAnalyticsSchema -->

## Constraints on spam

- Every form carries a hidden honeypot and accepts at most 10 submissions per visitor and 1,000 for the whole form, per rolling minute. A signed-out visitor is counted by address, so an office behind one address shares the ten; a refused submission counts too.
- Honeypot filled: `400`, "invalid request", ledger `spam` / `honeypot`. Per-visitor limit: `429` with `Retry-After`, `spam` / `rate_limit_per_ip`. Per-form limit: `429`, `spam` / `rate_limit_per_form`.
- A spam-flagged submission writes nothing and fires nothing; its reason is kept for a moderator.
- A test posting more than ten times a minute from one address meets the limit: spread the posts, or run behind `TRUSTED_PROXY_HOPS` with a forwarded address per post.
- A browser running no scripts gets the form back with its `429`, answers kept and a notice to retry.
- The limits cannot be changed. Refused at load: the removed `antiSpam` block; delete it.
- A duplicate answered from its idempotency key (**Form Submissions**) counts against neither limit.

## Constraints on attribution

- With a session, the submission records the user id and fills the bound table's created-by column; without one it reads `system`.
- One answer per account or browser: `availability.oneResponsePer` (**Form Availability**). One registration per email: a unique constraint on the column.
- A value already on file: a submitter who may read that field is told under it; anyone else reads the form's generic refusal. The field's `takenMessage` tells everyone, so it reveals that the value exists.
- Tracking pixels: **Form Tracking Pixels**.

## Prove it live

Post the form eleven times in a minute from one address: the eleventh answers `429` with `Retry-After`.
