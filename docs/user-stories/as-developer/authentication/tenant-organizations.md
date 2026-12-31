# Customer Organisations

> **Feature Area**: Authentication - Organisations
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations`), wire contracts `src/domain/models/api/auth/organizations/organizations.ts`
> **API Routes**: `GET` and `POST /api/organizations`, `PATCH /api/organizations/{id}`, `POST /api/organizations/active`, `GET /api/admin/organizations`
> **E2E Specs**: `specs/authentication/tenant-organizations.spec.ts`
> **Decision**: DEC-2028, DEC-2080
> **Status**: `[x]` Complete

---

## Overview

One app serves many customers. Each customer is one organisation with its own people, and sees only its own records. The people are the organisation's members; the organisation she works in is remembered on her session and checked again on every request.

Two roles never mix:

| Role              | Values                              | Says                                    |
| ----------------- | ----------------------------------- | --------------------------------------- |
| App role          | `admin`, `member`, `viewer`, custom | What the person may do in the app       |
| Organisation role | `owner`, `member`                   | What she may do inside one organisation |

A permission names an organisation role as `organization:owner` or `organization:member`, beside app roles and groups. `organization:member` admits the owner too. The two are read in the organisation she works in, never in another.

**Who is staff.** An account whose app role is admin-equivalent. Staff read every organisation. They write in one only through an automation declaring `organizations: all` or the command line ([Instance Automations](../automations/instance-automations.md)).

**What is common to all.** `sharedTables` lists the tables every organisation shares. Every other table keeps each organisation apart ([Organisation Isolation](../tables/permissions/organization-isolation.md)).

**Where each fact lives, once.** Membership is in the members of the organisation. Its display name is on the organisation. The business facts (legal name, VAT number, status) are in its record of `auth.organizations.table`, which the engine creates and deletes with it. The display name is never copied there.

---

## US-AUTH-TENANT-ORGANIZATIONS: One app serves many customers, each in its own organisation

**As a** developer whose app is sold to several companies,
**I want to** say that the app serves separate customers, who may open one and which table describes it,
**so that** one app and one database serve them all, and no customer ever learns that another exists.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  allowSignUp: true
  organizations:
    creation: sign-up
    table: customers
    sharedTables: [plans]

tables:
  - name: customers
    fields:
      - { id: 1, name: legal_name, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [pending, active, refused] }
    permissions:
      read: [admin, 'organization:member']
      update: [admin, 'organization:owner']
  - name: plans
    fields:
      - { id: 1, name: label, type: single-line-text }
    permissions:
      read: authenticated
      create: [admin]
```

`organizations: {}` is valid and takes every default.

| Key            | Says                                               | Default                       |
| -------------- | -------------------------------------------------- | ----------------------------- |
| `creation`     | Who may open one: `staff`, `sign-up` or `members`  | `staff`                       |
| `table`        | The table describing each organisation             | none: the display name alone  |
| `sharedTables` | The tables whose records every organisation shares | none: every table is separate |

The number of organisations per person (`AUTH_ORGANIZATIONS_PER_PERSON`) and of people per organisation (`AUTH_PEOPLE_PER_ORGANIZATION`) are environment variables, without a limit by default. The switcher, the member list and the checks are the engine's, so they have no key.

### Acceptance Criteria

> **Status legend**: `⏳` RED (spec written, feature absent) — `✅` GREEN (implemented + passing).

| Spec ID                                  | Criterion                                                                                                                                                                                                                                         | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-TENANT-ORGANIZATIONS-001        | An app without `auth.organizations` answers 404 on every organisation route to an administrator, and its records, its SQL text and its one existing group store are unchanged; the same app with the block answers her list                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-002        | With `creation: sign-up`, a person whose address is verified opens an organisation, becomes its owner and works in it at once; one whose address is not verified is refused with 404                                                              | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-003        | With `creation: sign-up`, a person who already belongs to an organisation is refused a further one with 404 and nothing is created, while an administrator opens it for her and she becomes its owner                                             | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-004        | With `creation` left out, a signed-in person is refused with 404 and `canCreate` is false, while an administrator opens one naming its owner by address                                                                                           | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-005        | With `creation: members`, a signed-in person opens a second organisation and works in it                                                                                                                                                          | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-006        | Opening an organisation creates its one record in `auth.organizations.table` with the values given; a value for a field she may not write is refused as the records API refuses it, and neither the organisation nor the record exists afterwards | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-007        | The record describing an organisation is updated through the records API by its owner, and creating, deleting or importing one there answers 404, for an administrator too                                                                        | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-008        | A person sees in her list the organisations she belongs to, her role in each and the one she works in, and none of the others; an administrator belonging to none gets an empty list there                                                        | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-009        | A person of two organisations chooses the other one and her next record list holds its records only; choosing one she does not belong to answers 404 exactly as an unknown id does, and leaves her where she was                                  | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-010        | A person belonging to no organisation reads every customer table as empty and a named record as 404, while she reads a shared table her role opens                                                                                                | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-011        | A table, a field, a page, a component, an endpoint and a file bucket opened to `organization:owner` answer the owner and are refused to a member of the same organisation; one opened to `organization:member` answers both                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-012        | A person who owns one organisation and is a member of another is refused in the second what only its owner may do, and allowed it in the first                                                                                                    | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-013        | The owner renames her organisation; a member of it and the owner of another get 404 and the name is unchanged                                                                                                                                     | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-014        | An administrator lists every organisation with its status, owners, number of people and record, a page at a time and by name; anyone else gets 404                                                                                                | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-015        | An app role never opens an organisation: an administrator is not listed among the people of one she did not join, and an organisation's owner gains no administration route                                                                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-016        | Every route the vendor's organisation plugin adds under `/api/auth/organization/` answers 404 to the owner and changes nothing, while `/api/organizations` answers her                                                                            | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-017        | A person keeps working in the organisation she chose after signing out and in again, and in her first one when she no longer belongs to it                                                                                                        | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-018        | Past the operator's number of organisations per person, opening one more is refused with 409 and nothing is created, while the previous one was accepted                                                                                          | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-019        | An app that gains `auth.organizations` over existing records does not start: the message names the table, how many records have no organisation and the command that assigns them, and once they are assigned it starts                           | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-020        | `sovrium validate` refuses `auth.organizations` naming a table the app lacks, naming one twice, sharing the table that describes the organisations, or `creation: sign-up` in an app nobody may sign up to, and each message says how to fix it   | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-021        | `sovrium validate` refuses a role inside an organisation other than owner and member, and either of them in an app without `auth.organizations`, naming where it is written                                                                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-022        | Assigning earlier records to an organisation files the access grants made on them with it: their holder opens the same records there, the role counts in no other organisation she works in, and the erasure leaves none of them                  | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-023        | An access grant that names no organisation counts only where its records are: its role opens nothing in another organisation its holder works in, while one on a record every organisation shares counts in each                                  | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-REGRESSION | Two people sign up and open an organisation each, one opens records to its owner only, a person of both switches, and staff list the two                                                                                                          | ✅     |

Two tabs and one person, and what a credential learns (DEC-2043, points 13 to 15).

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                        | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-TENANT-ORGANIZATIONS-024 | A person of two organisations who sends a form from a page drawn in the first after switching to the second in another tab is refused with 409: neither organisation holds the record, what she typed is still on the page, and the page names the organisation she works in now | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-025 | After a switch made in another tab, the next page she opens by a link shows the records of the organisation she works in now, a page she had already visited included                                                                                                            | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-026 | An API key gets 404 when it lists the organisations of its holder and when it opens one, and none is opened, while she does both herself                                                                                                                                         | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-035 | An API key of the owner, unlimited or read-only, gets 404 when it renames the organisation it was made for, and the name stays, while she renames it herself                                                                                                                     | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-027 | Without scripts too, a form sent from a page drawn in the first organisation after she switched to the second is stored in neither: the page comes back with what she typed, names the second, and sent again from there it is filed in the second                               | ✅     |

The record given with an opening (DEC-2080). Its values are judged as in an ordinary create of that table, and the one who sends them is the one judged. "Refused" means that nothing is opened: no organisation, no membership and no record.

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                                                                                        | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-TENANT-ORGANIZATIONS-028 | A person opens an organisation with a file she uploaded: it belongs to the new organisation, whose people download it and nobody else does; a file of another person, of another organisation or of staff, and an unknown one, are refused with the 400 of an ordinary create                                                                                                    | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-029 | A person working in one organisation opens another with a file she has just uploaded: it belongs to the second and no longer to the first; a file a record of the first uses is refused with the same 400 and stays there                                                                                                                                                        | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-030 | Staff who open one for somebody are judged themselves: a file of another organisation and an unknown one are refused, a file of the future owner or of theirs is accepted and its owner downloads it, and a rule of the table that exempts their role lets them through and not a customer                                                                                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-031 | A link to a shared record she may not read, and a person field naming an account of staff, are refused as an id that does not exist; a shared record she reads and herself are accepted, and staff may name themselves                                                                                                                                                           | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-032 | An option not listed, too many options or links, a malformed slug, a computed field and a file of the wrong type or too large are refused with the status and the body of an ordinary create                                                                                                                                                                                     | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-033 | A file sent inside the opening is stored as a file and an empty slug is made from the title, as in an ordinary create; an opening refused afterwards leaves no file behind                                                                                                                                                                                                       | ✅     |
| API-AUTH-TENANT-ORGANIZATIONS-034 | With `creation: sign-up` or `members`, `sovrium validate` accepts the app and warns when the table describing the organisations requires a field, without a default, that the person who opens one may not write: it names the table and the field, and says to give it a default, make it optional or let `organization:owner` write it. With `creation: staff` it says nothing | ✅     |

### An app that gains organisations

Records written before the block have no organisation, so the app does not start until each has one. The operator opens the organisation and assigns them on the command line, with the server stopped:

```bash
sovrium organizations create "Harbour Office" --owner owner@harbour.example
sovrium organizations assign <organization id>
```

`create` prints the id. `assign` gives every record that has no organisation to the one named, and touches no other. The access grants made on those records go with them: left without an organisation, a grant would count in every one its holder works in (DEC-2040, point 26).

### A customer validated by staff

The engine has no approval feature. The state is a field of the customer record that no customer may write (`status` above). Staff change it in the console or by a staff-only automation, and the endpoint a customer starts reads the field and answers accordingly.

### Implementation References

- **Schema**: `src/domain/models/app/auth/organizations.ts` (`AuthOrganizationsSchema`), the vocabulary in `src/domain/models/app/auth/organizations-service.ts`
- **Cross-checks at decode**: `src/domain/models/app/auth/organizations-validation.ts`, `src/domain/models/app/app-organization-reference-validation.ts`, `src/domain/models/app/app-organization-table-validation.ts`
- **What an ordinary create checks, which an opening is held to**: `src/application/use-cases/tables/record-rules.ts`, run for an opening by `src/application/use-cases/auth/organization-opening-record.ts`
- **Wire contracts**: `src/domain/models/api/auth/organizations/organizations.ts` (`myOrganizationsResponseSchema`, `createOrganizationRequestSchema`, `setActiveOrganizationRequestSchema`, `staffOrganizationsResponseSchema`)
- **The plugin the identity rests on**: `src/infrastructure/auth/better-auth/plugins/organization.ts`
- **E2E Spec**: `specs/authentication/tenant-organizations.spec.ts`
- **Related**: `organization-members.md`, `groups.md` (groups stay the app's, given by staff)
