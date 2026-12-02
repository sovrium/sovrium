# Form Submissions

> The built-in submission ledger, its lifecycle statuses, and the transaction that keeps a ledger row from promising a record that was never written.

Every submission on a form's own page is recorded in the built-in submission ledger, and in the bound table when the form names one. Both writes happen together or not at all.

```yaml
forms:
  - id: 1
    name: contact
    submitTo:
      table: leads
    fields:
      - { kind: table-field, column: email, required: true }
    onSuccess:
      type: toast
      variant: success
      message: Thanks, we will be in touch.
```

## The ledger

Sovrium creates and manages the ledger. A form's submission fills these columns:

| Column                | Type           | Holds                                                                                                                                |
| --------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                  | text (UUID)    | The submission id, surfaced to success templates                                                                                     |
| `form_name`           | text           | The form's name at submission time                                                                                                   |
| `form_id`             | integer        | The form's id at submission time, denormalised for joins                                                                             |
| `submitted_at`        | timestamp      | When the row was created, by the server's clock                                                                                      |
| `submitter_user_id`   | text, nullable | The authenticated user, where the form requires one                                                                                  |
| `submitter_ip_hash`   | text, nullable | The submitter's address, salted and hashed; the raw address is not kept                                                              |
| `user_agent`          | text, nullable | The submitter's user-agent string                                                                                                    |
| `data`                | JSON           | The full validated payload, mirroring what the table write received                                                                  |
| `linked_record_table` | text, nullable | The bound table's name, where there is one                                                                                           |
| `linked_record_id`    | text, nullable | The id of the row the table write created, where there is one                                                                        |
| `status`              | text           | The lifecycle state below. A plain column, not a database enum                                                                       |
| `status_reason`       | text, nullable | A short reason when the status is `failed` or `spam`: `honeypot` and the two `rate_limit_*` reasons are the ones the platform writes |

## Lifecycle

| State        | Meaning                                                                                | Moves to                |
| ------------ | -------------------------------------------------------------------------------------- | ----------------------- |
| `received`   | Accepted and written to the ledger and the bound table                                 | `processing`, or `done` |
| `processing` | The bound automation is running, after the submission has been answered                | `done`, or `failed`     |
| `done`       | Terminal: every write and the bound automation completed                               | Nothing                 |
| `spam`       | Terminal: classified as spam and preserved for moderation                              | Nothing                 |
| `failed`     | Terminal: the bound automation failed, used up its retries, timed out or was cancelled | Nothing                 |

A spam submission is kept, so a moderator can review it.

## Writes and automations

The table row and the ledger row commit in one transaction. If the table write fails, neither is kept, and the submitter sees an error naming the column.

A bound automation runs after the commit, and the submitter does not wait for it. The row reads `processing` until it ends, then `done` or `failed`. An automation failure keeps the submission.

```yaml
forms:
  - id: 2
    name: stream-event
    submitTo:
      automation: post-event-to-stream
      storeSubmission: false # no ledger row anywhere
    fields:
      - { kind: standalone, name: event_payload, inputType: long-text }
```

:::details When `storeSubmission: false` is refused

- A form that stores nothing must still name a table or an automation, or the config is refused.

:::

## Submissions made through a page embed

A form placed on an app page with `formRef` is an in-app edit, so by default it skips the ledger. Its table row and automation are unaffected.

| `submitTo.storeSubmission` | On the form's own route | Through a `formRef` embed on an app page |
| -------------------------- | ----------------------- | ---------------------------------------- |
| omitted                    | stored                  | not stored                               |
| `true`                     | stored                  | stored                                   |
| `false`                    | not stored              | not stored                               |

```yaml
forms:
  - id: 2
    name: report-incident
    title: Report an incident
    submitTo:
      table: incidents
      storeSubmission: true # triage embedded reports in the Submissions inbox too
    fields:
      - { kind: table-field, column: summary, required: true }
```

:::details When a stored submission has no id, or is always stored

- With no ledger row, `$submission.id` is empty in the success message and redirect.
- A form with `availability.maxSubmissions` always writes its ledger row, since the cap counts those rows.

:::

## A submission sent twice is stored once

A submission may carry an idempotency key, in the `Idempotency-Key` header or a `_idempotency` body field. A form's own page and a `formRef` placement send one for you. A repeat within five minutes gets the first answer again, with `Idempotency-Replayed: true`, and stores nothing.

| The request                                           | The answer                                                |
| ----------------------------------------------------- | --------------------------------------------------------- |
| No key                                                | Processed as a new submission, every time                 |
| A key not seen, or seen more than five minutes ago    | Processed as a new submission                             |
| A key already answered with a success, same values    | The first answer again, with `Idempotency-Replayed: true` |
| A key already answered with a success, other values   | `422` with `code: IDEMPOTENCY_MISMATCH`; nothing stored   |
| A key that is not 16 to 128 letters, digits, `-`, `_` | `400`; nothing stored                                     |

From your own client, send a fresh key with each new submission and the same key with each retry:

```bash
curl -X POST https://crm.example.com/api/forms/contact/submissions \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 6f1c2a9e-3b7d-4e0a-9c41-2d5e8f7a1b30' \
  -d '{"name": "Margot Lefebvre", "email": "margot@atelier-lumen.fr"}'
```

:::details When a repeated key is processed again

- Only a success holds a key. A submission refused for a missing field leaves it free for the corrected retry.
- A key belongs to its caller. The same key from another account or address is a different key.
- Keys live in the running server's memory. A restart forgets them, each server process keeps its own, and an answer over 64 KB is not kept.

:::

## A results summary respondents may read

`results` publishes a summary of the questions you name at the form's `/results` address, to the `audience` you name, after the form's own gate.

```yaml
forms:
  - name: workshop-feedback
    path: /feedback
    results:
      audience: all
      minAnswers: 5
      questions:
        - { name: favourite_session }
        - { name: overall }
        - { name: comments, latest: 2 }
```

<!-- sovrium:options FormResultsSchema -->

A choice question shows each choice's count and share. A number, rating or scale shows its average. A text question shows the words used in at least two answers, and `latest` lists the newest answers as written. No figure appears before `minAnswers` answers (5 by default).

The summary counts accepted answers as stored now, at most the 10,000 newest. After a respondent in the audience sends the form, the confirmation links to the results.

:::details When a results question is refused

- Email, link, phone, address, file, signature, grid, ranking and calculation questions are refused at load, naming the form and the question.
- So is a write-only column, a column the audience may not read, a column masked for the audience, and `latest` on anything but a text question.
- On a table read row by row, `latest` is refused, and so is any question unless everyone the audience admits reads every row.
- A question not bound to a column is judged by the column `submitTo.mapping` writes it into.
- A form without `results`, a draft, or a visitor outside the audience gets what an unknown form returns.

:::
