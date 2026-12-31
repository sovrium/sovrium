# Auth Actions: Record Access Grants

> Give an account one record of a scope table under a role, take it away, or list everyone granted a record, from inside a workflow.

Use when the person asks: "give the client access to their project", "remove her from the project when she leaves", "email everyone who can see this project that it is ready to test".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: client, level: 20 }]
  scopeTables: [projects]
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
automations:
  - name: ready-to-test
    trigger: { type: webhook, method: POST }
    actions:
      - name: grant
        type: auth
        operator: grantAccess # or revokeAccess (role optional)
        props:
          userId: '{{trigger.data.body.userId}}'
          table: projects
          recordId: '{{trigger.data.body.projectId}}'
          role: client
      - name: team
        type: auth
        operator: listGrantees
        props: { table: projects, recordId: '{{trigger.data.body.projectId}}' }
      - name: notify
        type: loop
        operator: each
        props:
          items: '{{steps.team.grantees}}'
          actions:
            - name: mail
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: 'Ready to test: {{trigger.data.body.projectName}}'
                body: '<p>Hello {{loop.item.name}}, the build is ready for you to test.</p>'
```

## Constraints

- Needs `auth.scopeTables`. `grantAccess` (`userId`, `table`, `recordId`, `role`) gives an account one record under a role; `revokeAccess` (`userId`, `table`, `recordId`, optional `role`) takes it away.
- Both are idempotent; a change applies on the account's next request.
- `listGrantees` (`table`, `recordId`, optional `role`) answers `{ grantees, count }`, each `{ id, email, name, role }`, so a loop reaches everyone who sees a record.
- A table not in `auth.scopeTables`, or an undeclared role, is refused at validation, or fails the step when templated.
- In a run started by hand, the person must be able to update the record to change its grants, or read it to list them; otherwise `Resource not found`.
- In a run nobody started, a missing or trashed record fails with `auth.grantAccess: recordId '<id>' is no record of '<table>'`.

## Prove it live

Post `{ "userId": "…", "projectId": "…", "projectName": "Website" }` to the webhook: the account now opens that project, and everyone granted it receives the email.
