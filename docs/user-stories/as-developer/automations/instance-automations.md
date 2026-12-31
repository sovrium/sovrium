# Instance Automations

> **Feature Area**: Automations - Serving Every Organisation
> **Schema**: `src/domain/models/app/automations/automation.ts` (`organizations`), `src/domain/models/app/automations/actions/record/organization-props.ts` (`props.organization`), `src/domain/models/app/automations/actions/auth/list-organizations.ts`
> **E2E Specs**: `specs/automations/instance-automations.spec.ts`
> **Decision**: DEC-2028
> **Status**: `[x]` Complete

---

## Overview

In an app declaring `auth.organizations`, a run stays inside the organisation of whoever or whatever started it. Some jobs are the operator's and cover every customer: a monthly bill, a reminder, a payment notice from a provider, an erasure thirty days after closure. Such an automation says so with `organizations: all`.

It then reads the records of every organisation, each carrying its own under `organization`, and names the organisation on each write. No job ever writes to an organisation by default.

A closed organisation still takes what a job writes. One being erased takes nothing more: the step fails, says so, and the other organisations of the job are served as its author wrote it (`../account/organization-lifecycle.md`, DEC-2113).

**A customer never starts one directly.** Her act adds a record, and the automation starts on that record. This is how the act of one customer reaches work that needs more than her own organisation.

| Start                                                           | `organizations: all`                         | Without it, on a customer table        |
| --------------------------------------------------------------- | -------------------------------------------- | -------------------------------------- |
| Schedule, configuration change, failure of another automation   | Accepted                                     | Refused: it belongs to no organisation |
| Record or comment event on a customer table                     | Accepted                                     | Accepted: the record's organisation    |
| Record or comment event on a shared table                       | Accepted                                     | Refused                                |
| Account event                                                   | Accepted                                     | Refused                                |
| Webhook checking a secret (`bearer`, `apiKey`, `hmac`, `basic`) | Accepted                                     | Refused                                |
| Webhook or button of a signed-in person                         | Refused, unless reserved to an administrator | Accepted: her organisation             |
| Form for signed-in people                                       | Refused                                      | Accepted: her organisation             |
| Form open to everyone, inbound message, file in a folder        | Refused                                      | Refused                                |

A run reads `{{trigger.organization}}` when its start belongs to an organisation. A run a key started also reads `{{trigger.key.id}}`, `{{trigger.key.name}}` and `{{trigger.key.scope}}`.

---

## US-AUTOMATIONS-INSTANCE-AUTOMATIONS: The operator's own jobs serve every organisation, and name one on each write

**As a** developer running one app for several customers,
**I want to** declare which automations serve every organisation,
**so that** billing, reminders and erasure cover all customers, while nothing a customer starts ever leaves her own organisation.

### Configuration

```yaml
name: customer-portal

auth:
  strategies:
    - type: emailAndPassword
  organizations: {}

tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [unpaid, late, paid] }

automations:
  - name: mark-late-invoices
    organizations: all
    triggers:
      - type: cron
        expression: '0 6 * * *'
    actions:
      - name: unpaid
        type: record
        operator: list
        props:
          table: invoices
          filter: { conditions: [{ field: status, operator: equals, value: unpaid }] }
      - name: each_invoice
        type: loop
        operator: each
        props:
          items: '{{steps.unpaid.records}}'
          actions:
            - name: mark_late
              type: record
              operator: update
              props:
                table: invoices
                organization: '{{loop.item.organization}}'
                filter: { conditions: [{ field: id, operator: equals, value: '{{loop.item.id}}' }] }
                data: { status: late }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                              | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATIONS-INSTANCE-001        | A daily automation with `organizations: all` lists the records of two organisations, each carrying its own, and updates each in its organisation                                                                                                       | ✅     |
| APP-AUTOMATIONS-INSTANCE-002        | The same list step naming one organisation returns that one's records only                                                                                                                                                                             | ✅     |
| APP-AUTOMATIONS-INSTANCE-003        | A write whose organisation resolves to nothing, or to none that exists, fails its step and writes nothing, and the run says which step lacked it                                                                                                       | ✅     |
| APP-AUTOMATIONS-INSTANCE-004        | A write naming one organisation and a record of the other finds no record and changes nothing, while naming the right one changes it                                                                                                                   | ✅     |
| APP-AUTOMATIONS-INSTANCE-005        | A customer adds a record and the automation with `organizations: all` starts on it, carries her organisation in `trigger.organization`, and writes its answer where only she reads it                                                                  | ✅     |
| APP-AUTOMATIONS-INSTANCE-006        | A payment notice sent with its secret changes the invoice of the customer it names, even when another customer has an invoice of the same number; one without the secret is refused as a webhook without its secret is, and nothing changes            | ✅     |
| APP-AUTOMATIONS-INSTANCE-007        | A visitor's withdrawal request in a shared table starts an automation with `organizations: all`, which finds the customer by contract number and marks only her contract                                                                               | ✅     |
| APP-AUTOMATIONS-INSTANCE-008        | `sovrium validate` refuses `organizations: all` on an automation a customer may start directly, by a button, a form, a session webhook, `permissions.trigger` or a webhook checking no secret, and accepts it reserved to an administrator             | ✅     |
| APP-AUTOMATIONS-INSTANCE-009        | `sovrium validate` refuses a scheduled automation without `organizations: all` that reaches a customer table, naming the table, and accepts one reaching a shared table only                                                                           | ✅     |
| APP-AUTOMATIONS-INSTANCE-010        | `sovrium validate` refuses a write to a customer table without `organization` in an automation with `organizations: all`, and `organization` on any step of an ordinary one                                                                            | ✅     |
| APP-AUTOMATIONS-INSTANCE-011        | `sovrium validate` refuses `runAs` beside `organizations: all`, and a call between an automation that declares it and one that does not, either way                                                                                                    | ✅     |
| APP-AUTOMATIONS-INSTANCE-012        | `sovrium validate` refuses `organizations: all`, `props.organization` and the organisation steps in an app without `auth.organizations`                                                                                                                | ✅     |
| APP-AUTOMATIONS-INSTANCE-013        | A run an owner starts reads and writes her organisation's records only, and a run adding a record to a shared table only staff read succeeds, while one changing a shared table is refused by `sovrium validate`                                       | ✅     |
| APP-AUTOMATIONS-INSTANCE-014        | A code step in an automation with `organizations: all` lists records of two organisations through `context.actions`, its write naming an organisation lands there, and its write naming none fails                                                     | ✅     |
| APP-AUTOMATIONS-INSTANCE-015        | The runs of an automation with `organizations: all` are listed to staff only, while the owner of an organisation sees the runs she started and no other organisation's                                                                                 | ✅     |
| APP-AUTOMATIONS-INSTANCE-016        | An endpoint a customer's key starts reads the key's id, name and limits, and answers by them                                                                                                                                                           | ✅     |
| APP-AUTOMATIONS-INSTANCE-017        | A comment an automation with `organizations: all` writes, changes or deletes on a record is read by the people of that record’s organisation and by no other, and an automation it starts works in that organisation                                   | ✅     |
| APP-AUTOMATIONS-INSTANCE-018        | A run of an automation with `organizations: all`, and one staff start while working in no organisation, are listed to staff alone, who alone answer their approvals, while a person of the organisation they wrote in reads the records they left her  | ✅     |
| APP-AUTOMATIONS-INSTANCE-021        | An approval asking everybody of a role, in a run of one organisation, goes on once the people of that one have all approved, with no word of anybody of another, who gets 404                                                                          | ✅     |
| APP-AUTOMATIONS-INSTANCE-022        | A run staff started while working in no organisation, stopped by a fault and started again from the console, reads the records of every organisation as the first one did                                                                              | ✅     |
| APP-AUTOMATIONS-INSTANCE-023        | A run staff started, retried from the console and stopped again, reads on its next retry the records the first run read                                                                                                                                | ✅     |
| APP-AUTOMATIONS-INSTANCE-024        | A retry of a run staff started by hand no longer says who started it once her account is erased, and the next retry of it ends having read no record; one called with her session is emptied with her account, and a retry of it is refused with `409` | ✅     |
| APP-AUTOMATIONS-INSTANCE-025        | A failed run of an automation that keeps nothing of a failure puts back every record it wrote in the organisation it ran in and touches none of another; one with `organizations: all` puts back what it wrote in each                                 | ✅     |
| APP-AUTOMATIONS-INSTANCE-REGRESSION | A daily job marks late invoices of two organisations, a customer's request starts another, and a provider's notice a third, each writing where it should                                                                                               | ✅     |

What becomes of the files a job makes (DEC-2043, points 9 and 10).

| Spec ID                      | Criterion                                                                                                                                                                                                                                          | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATIONS-INSTANCE-019 | A file a job makes and attaches to the record it writes for one organisation belongs to that organisation: its people read and list it, those of the other get 404 and see it in no list, and erasing the organisation deletes it                  | ✅     |
| APP-AUTOMATIONS-INSTANCE-020 | A file a job makes and attaches to nothing is read and listed by staff alone, and a customer naming it in her record is refused as for an unknown file                                                                                             | ✅     |
| APP-AUTOMATIONS-INSTANCE-026 | A file a run of one organisation writes is read by its people and opened by their later runs, while a person or a run of another organisation is told what an unknown file is told; one written by a run of no organisation is read by staff alone | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (`organizations`), `src/domain/models/app/automations/actions/record/organization-props.ts`
- **Who may start one**: `src/domain/models/app/app-organization-automation-validation.ts`
- **What a step must name**: `src/domain/models/app/app-organization-step-validation.ts`
- **Listing, closing and erasing organisations**: `src/domain/models/app/automations/actions/auth/list-organizations.ts`, `src/domain/models/app/automations/actions/auth/close-organization.ts`, `src/domain/models/app/automations/actions/auth/erase-organization.ts`; behaviour in [Organisation Lifecycle](../account/organization-lifecycle.md)
- **E2E Spec**: `specs/automations/instance-automations.spec.ts`
