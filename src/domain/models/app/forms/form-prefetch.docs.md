# Prefetching a Respondent's Data

> Fill a signed-in respondent's form from her own row with `prefetch.record`, or let her start from one of her earlier submissions with `prefetch.earlierSubmission`.

Use when the person asks: "members should see their details already filled in", "start this year's form from last year's answers", "don't make them retype their address".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: members
    fields: [{ id: 1, name: email, type: email }, { id: 2, name: phone, type: phone-number }]
forms:
  - id: 1
    name: renewal
    title: Membership renewal
    access: { require: authenticated } # required
    submitTo: { storeSubmission: true }
    prefetch:
      record: { table: members, match: { email: $user.email }, fields: { phone: phone } } # question: column
      earlierSubmission: { limit: 5, labelField: phone }
    fields: [{ kind: standalone, name: phone, inputType: phone }]
```

## Constraints

- Both need a form only signed-in accounts open; neither works on a form placed with `formRef`.
- Refused at load: a write-only, masked or restricted column, or a formula reading one.
- The row is read with her rights. No single match (none, or several) leaves the questions empty, silently.
- Sending files a new submission; the source row or submission is never changed. Files and signatures are not carried over.
- `earlierSubmission` lists at most `limit` (5 by default), newest first, named by `labelField`.
- A resumed draft or an edit link wins over both.
- The page carrying her values is served `private, no-store`, so no shared cache keeps it.

## Prove it live

Sign in as a member and open `/forms/renewal`: her phone number is already filled in.
