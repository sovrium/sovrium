# Assigning a Form to People

> Assign a form to named people and follow who has answered: one assignment row per person, stamped by an automation, listed on an organiser's page.

Use when the person asks: "send the safety review to the new hires and see who hasn't answered", "track who filled in the form", "remind people who have not answered".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: assignments
    fields:
      - { id: 1, name: person, type: user, required: true }
      - { id: 2, name: form, type: single-line-text, required: true }
      - { id: 3, name: answered_at, type: datetime }
    permissions: { read: authenticated, create: [admin], update: [admin], delete: [admin] }
    rowLevelPermissions: { read: { when: { field: person, operator: eq, value: $currentUser.id } } }
forms:
  - id: 1
    name: safety-induction-review
    title: Safety induction review
    access: { require: [member] }
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: feedback, inputType: long-text, required: true }]
automations:
  - name: mark-assignment-answered
    trigger: { type: form, form: safety-induction-review }
    actions:
      - name: stampAnswer
        type: record
        operator: update
        props:
          table: assignments
          filter:
            logic: and
            conditions:
              - { field: person, operator: equals, value: '{{trigger.user.id}}' }
              - { field: form, operator: equals, value: safety-induction-review }
              - { field: answered_at, operator: isEmpty }
          data: { answered_at: '{{now}}' }
pages:
  - name: follow-up
    path: /follow-up
    access: { require: [admin] }
    components:
      - type: list
        dataSource: { table: assignments, filter: [{ field: answered_at, operator: isEmpty }] }
        children: [{ type: text, element: p, content: $record.person }]
```

## Constraints

- The stamp targets `{{trigger.user.id}}`, so a submission marks only its submitter's row.
- Never give assignees an update grant: they could mark themselves answered.
- To remind people, run a scheduled automation over rows whose `answered_at` is empty.

## Prove it live

Answer the form as an assignee: her row leaves the `/follow-up` list.
