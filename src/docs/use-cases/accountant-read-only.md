# Accountant read-only access

> Give an outside person, such as an accountant, a role that reads some tables and changes nothing.

Use when the person asks: "my accountant should see the invoices but not change anything", "read-only access for an advisor", "someone who can look but not edit".

## What it means

A read-only person gets a role (`accountant`) that appears in `read` and in no other operation. Tables that do not name the role stay closed to it once they declare `permissions`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles:
    - { name: accountant, label: Accountant, level: 15 }
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text, required: true }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: paid, type: checkbox }
    permissions:
      read: [admin, member, accountant]
      create: [admin, member]
      update: [admin, member]
      delete: [admin]
  - name: employees
    fields:
      - { id: 1, name: name, type: single-line-text }
    permissions: { read: [admin, member], create: [admin], update: [admin], delete: [admin] }
```

## Engine features

- **Roles & RBAC**: the custom role.
- **Table Permissions**: one list per operation; a role left out is refused with `404`.

## Prove it live

`sovrium validate` passes. Signed in as the accountant, `GET /api/tables/invoices/records` lists the invoices, an edit answers `404`, and `employees` answers `404`.

## When they say it's wrong

- "They should also download a CSV": add `export: [admin, accountant]` to the invoices `permissions`.
- "Give them the account": an admin invites them from the console's Users page with the role Accountant.
