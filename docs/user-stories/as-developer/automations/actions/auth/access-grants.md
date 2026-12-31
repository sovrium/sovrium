# Action Type: Auth — Access Grants

> **Feature Area**: Automations - Auth Action - Access Grants
> **Schema**: `src/domain/models/app/automations/actions/auth/grant-access.ts`, `revoke-access.ts`, `list-grantees.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-ACCESS-GRANTS: Access Grant Actions

**As a** developer,
**I want to** grant, revoke and list access to the records of my scope tables from an automation,
**so that** who sees a project can follow my data — a team field, a webhook from another system — and a workflow can reach everyone who can see a record.

### Overview

An app that lists tables in `auth.scopeTables` decides who sees which of their records through grants: an account, the records of one scope table, and a role. Three `auth` operators manage them from a workflow, writing through the same store and validation as the access-grant routes.

- `grantAccess` gives an account one record under a role. It is idempotent: granting a record the account already holds under that role succeeds and changes nothing. The step output is `{ userId, table, recordId, role, changed }`.
- `revokeAccess` takes one record away from an account: the record leaves every grant of that account over that table — or, given an optional `role`, only the grant held under that role — and a grant left naming no record is deleted. Revoking a record the account does not hold succeeds and changes nothing. The step output is `{ userId, table, recordId, changed }`, plus `role` when the step names one.
- `listGrantees` lists the accounts holding a grant over one record, optionally under one role. The step output is `{ grantees, count }`, each grantee `{ id, email, name, role }` — ready for `email/send` in a `loop`.

A table that `auth.scopeTables` does not list, or a role `auth.roles` does not declare, is caught as early as it can be: written literally, `sovrium validate` and the boot refuse it, naming the automation and the step (`-009`); arriving through a template, it fails the step and writes nothing (`-004`). A grant change counts on the account's next request.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: client
  scopeTables: [projects]

automations:
  - name: ready-to-test
    trigger:
      type: webhook
      method: POST
    actions:
      - name: team
        type: auth
        operator: listGrantees
        props:
          table: projects
          recordId: '{{trigger.data.projectId}}'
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
                subject: 'Ready to test: {{trigger.data.projectName}}'
                body: '<p>Hello {{loop.item.name}}, the build is ready for you to test.</p>'
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                  | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTO-AUTH-GRANTS-001          | `grantAccess` gives an account a record of a scope table under a role, and the account reads it on its next request; the output says what was granted                                                                                                                                      | ✅     |
| APP-AUTO-AUTH-GRANTS-002          | Granting a record the account already holds succeeds, changes nothing, and reports `changed: false`; the account's grants name the record once                                                                                                                                             | ✅     |
| APP-AUTO-AUTH-GRANTS-003          | `revokeAccess` takes a record away from an account, which loses it on its next request and keeps its other records; revoking it again succeeds and changes nothing                                                                                                                         | ✅     |
| APP-AUTO-AUTH-GRANTS-004          | A table that is not a scope table, or a role the app does not declare, arriving through a template fails the step and grants nothing                                                                                                                                                       | ✅     |
| APP-AUTO-AUTH-GRANTS-005          | `listGrantees` lists the id, email, name and role of every account granted one record, and no account granted only other records                                                                                                                                                           | ✅     |
| APP-AUTO-AUTH-GRANTS-006          | The grantees of a record feed a loop that emails every one of them, and no one else                                                                                                                                                                                                        | ✅     |
| APP-AUTO-AUTH-GRANTS-REGRESSION   | An automation grants, revokes and lists access to a scoped record, idempotently, notifies its grantees, and refuses an unscoped table                                                                                                                                                      | ✅     |
| APP-AUTO-AUTH-GRANTS-007          | Grants and revocations of one account's grant that arrive at the same time all take effect: no granted record is lost, and no revoked record is brought back by a concurrent grant                                                                                                         | ✅     |
| APP-AUTO-AUTH-GRANTS-008          | `revokeAccess` closes the account's open realtime connection at once, as revoking through the access-grant routes does, rather than at the next periodic re-check                                                                                                                          | ✅     |
| APP-AUTO-AUTH-GRANTS-REGRESSION-2 | A burst of grants and revocations on one account leaves exactly what was asked                                                                                                                                                                                                             | [ ]    |
| APP-AUTO-AUTH-GRANTS-009          | `sovrium validate` refuses a literal table that is not a scope table, or a literal role the app does not declare, in `grantAccess`, `revokeAccess` and `listGrantees`, naming the automation and the step; the same props written as templates are accepted                                | ✅     |
| APP-AUTO-AUTH-GRANTS-010          | `listGrantees` in a run someone started by hand lists the grantees of a record she may read, and fails alike with `Resource not found`, naming no one, on a record she may not read or one that does not exist                                                                             | ✅     |
| APP-AUTO-AUTH-GRANTS-REGRESSION-3 | A client asks by hand who works on a project, and is told only for the projects she sees                                                                                                                                                                                                   | ✅     |
| APP-AUTO-AUTH-GRANTS-011          | `grantAccess` and `revokeAccess` in a run someone started by hand change the grants of a record she may update, and fail alike with `Resource not found`, changing nothing, on a record she may read but not update, one she may not read, or one that does not exist                      | ✅     |
| APP-AUTO-AUTH-GRANTS-REGRESSION-4 | A project lead adds and removes teammates by hand, only on the projects she may change                                                                                                                                                                                                     | ✅     |
| APP-AUTO-AUTH-GRANTS-012          | `revokeAccess` given a `role` takes the record out of the grant the account holds under that role only: the account keeps it under its other role and still reads it; revoking it again under that role changes nothing                                                                    | ✅     |
| APP-AUTO-AUTH-GRANTS-013          | `sovrium validate` refuses a literal `role` on `revokeAccess` that the app does not declare, naming the automation and the step; the same role written as a template is accepted                                                                                                           | ✅     |
| APP-AUTO-AUTH-GRANTS-014          | `grantAccess` in a run nobody started fails the step on a record that does not exist or is in the trash, the run history naming the table and the id in the same words for both, and grants nothing; in a run someone started by hand the same record is refused with `Resource not found` | ✅     |

### Design Notes

- **One record per step.** A grant row can name many records, but an automation reacts to one record at a time — a project created, a team member added — so the operators take a single `recordId`. A `loop` grants several.
- **Revocation is by record, not by grant id.** A workflow knows the account and the record it is reacting to, never the id of the grant that happens to hold it; an account granted a project twice (two grants, two roles) loses it from both — unless the step names a `role`, when only that role's grant loses it (`-012`). An account holding a record under two roles is a real case since one person can be both a project's manager and its end client; an automation that demotes them must be able to take one role away and leave the other.
- **A grant changes atomically.** Granting and revoking read a grant's records, change them, and write them back. Each change is applied as one indivisible step on the grant (`-007`), so two runs changing the same grant at once — a bulk reassignment fires one run per record — both take effect. The spec fires six revocations and six grants together and checks the exact result.
- **A revocation closes live connections.** A realtime subscription judges a grant at its handshake. The grant store closes the account's connections on every write, so a revocation made by an automation closes them as the routes' revocation does (`-008`).
- **A literal name is checked before the app starts.** `table` and `role` are template strings, so the schema alone accepts any text. A literal value is the common case and the one a config check can judge, so the boot refuses it, naming the automation, the step and the list the name is missing from (DEC-581); a templated value (`{{…}}`) can only be judged at run time and keeps the step failure of `-004`. `revokeAccess` and `listGrantees` check their optional one (`-013`). The run-time check and the validation share `src/domain/models/app/tables/user-access-validation.ts`, so the two verdicts cannot differ.
- **The output is an object, not a bare list**, matching `record/list` (`{ record, records }`): `{{steps.team.grantees}}` feeds a `loop`, `{{steps.team.count}}` a filter.

- **A run started by hand reads as its starter** (`-010`, DEC-650 point 3). `listGrantees` first asks whether the starter may read the record, through the read rule a `record/read` of hers meets. `grantAccess` and `revokeAccess` are held to the starter too, below.

- **A run started by hand grants only what its starter may change** (`-011`, DEC-650 point 3). For a run started by hand — a manual trigger, a page button, an AI client over MCP, an agent's chat turn, or an automation one of them calls — `grantAccess` and `revokeAccess` first ask whether the starter may update the record, through the write rule a `record/update` of hers meets. The bar is UPDATE, not read: reading a project she was granted does not make her the one who decides who else reads it. A record she may read but not update, one she may not read, and one that does not exist fail alike with `Resource not found`, and nothing is granted or revoked. A webhook, schedule or record-event run grants as the system.

- **A grant names a record that is there** (`-014`, DEC-655 Amendment B). In a run nobody started, as in the access-grant routes and `sovrium seed`, the step fails with `auth.grantAccess: recordId '<id>' is no record of '<table>'` — the same words for an id that names nothing and for a record in the trash, as the routes refuse them — and nothing is written. In a run someone started by hand the starter's read is asked first and hides both, so the step answers `Resource not found` and says no more. For `revokeAccess` and `listGrantees`, revoking or listing a record that is not there changes nothing and lists no one, which is the truth.

### Implementation References

- **Schemas**: `src/domain/models/app/automations/actions/auth/grant-access.ts`, `revoke-access.ts`, `list-grantees.ts`
- **E2E Spec**: `specs/automations/actions/auth/access-grants.spec.ts`
- **Grant store**: the `UserAccessRepository` port, shared with the access-grant routes (`docs/user-stories/as-developer/tables/permissions/user-access-junction.md`)
