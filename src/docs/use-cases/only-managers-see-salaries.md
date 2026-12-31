# Only managers see salaries

> Hide one field, such as a salary, from everyone except a manager role and admins.

Use when the person asks: "only managers can see salaries", "hide the pay column from the team", "staff should not see what others earn".

## What it means

A manager is a role (`manager`) declared under `auth.roles`. The `salary` field gets its own read and write rule in the table's `permissions.fields`; every other field follows the table.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles:
    - { name: manager, label: Manager, level: 60 } # above member (40), below admin (80)
tables:
  - name: employees
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: job_title, type: single-line-text }
      - { id: 3, name: salary, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: [admin, manager]
      update: [admin, manager]
      delete: [admin]
      fields:
        - { field: salary, read: [admin, manager], write: [admin, manager] }
```

## Engine features

- **Roles & RBAC**: a custom role and its `level`.
- **Table Permissions**: who reads and writes the table.
- **Field Permissions**: the per-field rule; a hidden field is left out of every page, export and API answer.

## Prove it live

`sovrium validate` passes. Signed in as a member, the employees grid has no Salary column and `GET /api/tables/employees/records` has no `salary`. Signed in as a manager, both show it.

## When they say it's wrong

- "Nobody is a manager yet": an admin gives the role from the console's Users page.
- "HR too": add the role to `auth.roles` and to both lists of the `salary` rule.
- "Managers may see it but not change it": `write: [admin]`.
