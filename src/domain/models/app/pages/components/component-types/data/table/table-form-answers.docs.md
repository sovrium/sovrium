# A Grid over a Form's Answers

> One page that lists what any of your forms received, with a column per question: `columnsFrom: { form }` on a `table` bound to the form's submissions.

Bind a `table` to a form's submissions and add `columnsFrom: { form }`. You write the columns every submission shares, and the grid adds one column per question.

```yaml
name: my-app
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

The answer columns follow yours, in the form's order, headed by each field's `label`. Each answer reads as its field type: a checkbox answer is a yes or no mark. Answer columns do not sort, filter or edit.

:::details Who sees the answers

- The answers appear only to a reader with an admin role, on an instance that sets `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`, when the request asks with `reveal=true`. Anyone else gets the grid without answer columns.
- Each read that shows answers is recorded in the audit log as a critical `form.submission.bodies.revealed` event.
- Searching the list never matches an answer.

:::

:::details When the grid is refused

- A literal form name that the app does not declare is refused at startup. Name a form under `forms`. An address naming no form answers 404.
- `columnsFrom: { form }` over a `dataSource.table` is refused at startup. Bind it to `dataSource.system`.

:::
