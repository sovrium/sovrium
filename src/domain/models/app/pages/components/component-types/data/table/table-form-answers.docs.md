# A Grid over a Form's Answers

> One page that lists what any of your forms received, with a column per question: `columnsFrom: { form }` on a `table` bound to the form's submissions.

Use when the person asks: "show me everything people sent through the contact form", "one page for the answers of each form", "a column per question".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: submissions
    path: /submissions/:form
    components:
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/forms/$param.form/submissions
            totalKey: total # the grid counts every matching submission
            query: { reveal: 'true' } # ask for the answers
        columns:
          - { field: status, label: Status }
          - { field: submittedAt, label: Received, format: datetime }
        columnsFrom: { form: $param.form } # one page serves every form
```

## Constraints

- You write the columns every submission shares; the answer columns follow yours, in the form's order, headed by each field's `label`.
- Each answer reads as its field type: a checkbox answer is a yes or no mark. Answer columns do not sort, filter or edit.
- The answers appear only to a reader with an admin role, on an instance that sets `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`, when the request asks with `reveal=true`. Anyone else gets the grid without answer columns.
- Each read that shows answers is recorded in the audit log as a critical `form.submission.bodies.revealed` event.
- Searching the list never matches an answer.
- Refused at startup: a literal form name the app does not declare. Name a form under `forms`. An address naming no form answers 404.
- Refused at startup: `columnsFrom: { form }` over a `dataSource.table`. Bind it to `dataSource.system`.

## Prove it live

As an admin, open `/submissions/contact`: one row per submission, with Status, Received, then one column per question of the `contact` form.
