# Organisation Isolation: Staff, Visitors and Shared Tables

> **Feature Area**: Tables - Permissions (server-side)
> **Schema**: `src/domain/models/app/auth/organizations.ts` (`auth.organizations`). No new option: this story asks the rule of its parent of those who work in no organisation, and of what belongs to none
> **E2E Specs**: `specs/tables/permissions/organization-staff.spec.ts`
> **Door registry**: `specs/tables/permissions/organization-doors.ts`
> **Parent story**: [Organisation Isolation](./organization-isolation.md)
> **Decision**: DEC-2028, DEC-2040, DEC-2102
> **Status**: `[x]` Complete

---

## Overview

Not everyone who opens the app works for a customer. Staff run it: they read every organisation, see whose each record is, and write in none. A record of a customer is changed by its own people, or by an automation declared for every organisation. An administrator who also owns an organisation works in it as its owner does.

A visitor, and a person who belongs to no organisation, read nothing of any customer.

Between the two stand the shared tables, their files and their requests. They belong to nobody in particular: staff write them for every customer to read, or a visitor adds to them for staff alone.

The criteria keep the ids they were given in the parent story and in [the door matrix](./organization-door-matrix.md).

---

## US-TABLES-PERMISSIONS-ORGANIZATION-STAFF: Staff Read Every Customer, a Visitor Reads None, and a Shared Table Goes One Way

**As a** developer whose app serves several customers,
**I want to** let my staff follow every customer without touching their records by mistake,
**so that** helping a customer is a declared act, and what I share with all of them is shared on purpose.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                         | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ORGANIZATION-ISOLATION-021    | Staff read a record of any organisation and see which one it belongs to; their update, delete and create on it through the records API answer 404, while an automation with `organizations: all` changes it                                                                                                                       | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-022    | A visitor, and a signed-in person who belongs to no organisation, get nothing of a customer table by any road, while both read a shared table opened to everyone                                                                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-023    | A visitor files a withdrawal request into a shared table only staff read; no member of any organisation reads, counts or finds it, and staff do                                                                                                                                                                                   | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-024    | A shared table staff write is read by people of two organisations alike, and a member's create, update, delete and comment there are refused                                                                                                                                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-032    | An administrator who owns an organisation lists and changes its records only on the app's pages and API, and reads both organisations' in the console, while an administrator belonging to none reads both in the two places                                                                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-046    | A person working in no organisation names the file she just uploaded in the record she creates in a shared table, and staff open it there; the same file named by anybody else is refused as one that does not exist                                                                                                              | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-048    | An administrator at work in one organisation, or a key naming it, gets 404 for the proof, the copy and an erasure of a signing request of another, whose signer is kept, and all three for a request of hers; staff who work in no organisation do all three for any request                                                      | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-049    | A permanent delete refused with 404 on a record of another organisation leaves the history of the records linked to it as it was, while one of her own organisation goes with its linked records                                                                                                                                  | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-050    | Staff asked by mail for an approval of an organisation open the request from the mail and decide it there, as its people do; a person who has left the organisation since, even for another one of the app, finds nothing behind her link                                                                                         | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-051    | A file staff put in a public bucket is read by everyone and answers 404 to a customer who removes it, though the bucket lets her remove files of her own organisation; staff remove it                                                                                                                                            | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-053    | Staff who work in no organisation and delete several records of one in a single request, to the trash or for good, get 404 as for ids no record holds: the records stay, with their history, and a member of that organisation deletes them                                                                                       | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-054    | Where administrators need a passkey, an administrator signed in by password reads the records of the organisation she works in and of no other, and none when she belongs to none, on the app's pages, through its API and from a page of the console alike; signed in with her passkey, she reads every organisation as staff do | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-055    | Where administrators need a passkey, an automation an administrator starts from a password session lists no organisation she does not work in, nor does that run started again later, nor a key she made; started from a passkey session, it lists every organisation                                                             | ✅     |
| APP-TABLES-ORGANIZATION-ISOLATION-058    | A permanent delete of her organisation's records, one, several or a project with its tasks, ends the many-to-many links of those records alone; one naming a record of another organisation, even beside hers, answers 404 and ends no link of either organisation                                                                | ✅     |
| APP-TABLES-ORGANIZATION-STAFF-REGRESSION | Staff, an administrator owning an organisation, a member and a visitor ask one portal for the same records, and each finds what is theirs                                                                                                                                                                                         | ✅     |

### Implementation References

- **Who reads and writes where**: `src/domain/models/app/auth/organization-reach-service.ts`
- **E2E Spec**: `specs/tables/permissions/organization-staff.spec.ts`
