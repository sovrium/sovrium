# Organisation Members

> **Feature Area**: Authentication - Organisations
> **Schema**: no key of its own: `auth.organizations` (`src/domain/models/app/auth/organizations.ts`) turns it on; wire contracts `src/domain/models/api/auth/organizations/organizations.ts`
> **API Routes**: `GET /api/organizations/{id}/members`, `PATCH` and `DELETE /api/organizations/{id}/members/{memberId}`, `POST /api/organizations/{id}/leave`, `GET` and `POST /api/organizations/{id}/invitations`, `DELETE /api/organizations/{id}/invitations/{invitationId}`, `POST /api/organizations/invitations/{invitationId}/accept`, `GET /api/organizations/{id}/api-keys`, `DELETE /api/organizations/{id}/api-keys/{keyId}`
> **E2E Specs**: `specs/authentication/organization-members.spec.ts`
> **Decision**: DEC-2028
> **Status**: `[x]` Complete

---

## Overview

An owner invites people into her organisation. There are two roles, owner and member, and only the owner changes who belongs to it.

| Act                                          | Owner | Member | Anyone else |
| -------------------------------------------- | ----- | ------ | ----------- |
| See the people                               | Yes   | Yes    | 404         |
| Invite, cancel an invitation, see those open | Yes   | 404    | 404         |
| Change a role, remove a person               | Yes   | 404    | 404         |
| Leave                                        | Yes   | Yes    | 404         |
| List and revoke the keys of its people       | Yes   | 404    | 404         |

An organisation always keeps at least one owner. The last one can neither leave, nor be removed, nor become a member: she names another owner first, or closes the organisation ([Organisation Lifecycle](../account/organization-lifecycle.md)).

These acts need a signed-in session. An API key performs none of them, whatever its limits.

---

## US-AUTH-ORGANIZATION-MEMBERS: The owner decides who belongs to her organisation

**As a** person who owns an organisation in the app,
**I want to** invite people, choose who else is an owner and remove someone who left,
**so that** my team works in our space without asking the operator, and a person I remove loses access at once.

### Acceptance Criteria

> **Status legend**: `⏳` RED (spec written, feature absent) — `✅` GREEN (implemented + passing).

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                       | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ORGANIZATION-MEMBERS-001        | The owner and a member each list the people of their organisation with name, address, role and joining date, a page at a time with the true total; the owner of another organisation gets 404, as for an unknown id                                             | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-002        | The owner invites an address, the message reaches it naming the organisation and who invites, and once signed in with that address the person accepts, belongs to it with the role chosen and works in it                                                       | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-003        | A member's invitation, cancellation, role change, removal and list of invitations each answer 404 and change nothing, while the owner's succeed                                                                                                                 | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-004        | An invitation is accepted by the account of its address only: another signed-in person gets 404 and it still works for the right one                                                                                                                            | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-005        | An invitation works once: a second acceptance, one past its date and one cancelled each answer 404, and nobody joins                                                                                                                                            | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-006        | A person who already belongs to one organisation accepts an invitation to another and belongs to both, with a role of its own in each                                                                                                                           | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-007        | In an app closed to sign-up, an invited address with no account creates one from the invitation and joins; an address nobody invited is still refused an account                                                                                                | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-008        | An invitation gives no app role above the default one, whatever its body names, and the app role of an existing account is unchanged by joining                                                                                                                 | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-009        | Inviting an address that already belongs answers 409; inviting one that has an account elsewhere in the app answers exactly as inviting one that has none                                                                                                       | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-010        | A person removed on one device is refused on her next request from another, and her keys and connected clients for that organisation answer 401; she keeps her other organisation, works in none until she chooses it, and nothing she files before lands there | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-011        | A page of a removed person stops receiving live updates of the organisation, while the owner's keeps receiving them                                                                                                                                             | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-012        | The owner makes a member an owner and the reverse, and what `organization:owner` opens follows on the next request                                                                                                                                              | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-013        | The last owner's leaving, removal and change to member are each refused with 409 and she is still owner; with a second owner they succeed                                                                                                                       | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-014        | Two owners leaving at the same moment leave exactly one owner, on SQLite and on PostgreSQL                                                                                                                                                                      | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-015        | A person leaves an organisation and reads nothing of it afterwards; the records she created there stay                                                                                                                                                          | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-016        | The owner lists the keys of its people that work in it, with their holder and limits and never the key, and revokes one, which answers 401 at once; a member gets 404, and a key of another organisation is not listed                                          | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-017        | An owner's API key gets 404 on inviting, changing a role, removing, leaving and closing, while it reads the records she may read                                                                                                                                | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-018        | Past the operator's number of people per organisation, an invitation is refused with 409 and an earlier one is no longer accepted, and nobody joins                                                                                                             | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-019        | An administrator changes the owner of an organisation whose owner is gone, from the console or the command line, and the change is in the audit log                                                                                                             | ✅     |
| API-AUTH-ORGANIZATION-MEMBERS-REGRESSION | An owner invites two people, one becomes an owner, the first owner leaves, the other is removed and loses access at once                                                                                                                                        | ✅     |

An invitation and a closing at the same moment (DEC-2043, point 16).

| Spec ID                           | Criterion                                                                                                                     | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ORGANIZATION-MEMBERS-020 | An invitation sent while its organisation closes either was sent before and stops with it, or answers 404 and is never stored | ✅     |

### The rules in detail

- **An invitation opens an account from its message only (-007).** The link in the message opens a page where the invited person chooses a password. The id of the invitation, which the owner was given, opens no account by itself: she could otherwise take the address of somebody else.
- **Nobody is moved to another organisation (-010, DEC-2040).** A person removed from the one she worked in works in none until she chooses another. A page still open on the first may send its form at any moment: had she been moved, the record would be filed with another customer.
- **An app role is never given (-008).** A `role` other than owner and member answers 400. A member of the body that the contract does not know changes nothing.
- **The number of people (-018)** is `AUTH_PEOPLE_PER_ORGANIZATION`. When the organisation is full the owner gets 409, and the holder of an earlier invitation gets 404, as for one that no longer works.
- **Staff change the owner (-019)** by the route the owner uses, `PATCH /api/organizations/{id}/members/{memberId}`. The entry in the audit log names the organisation, the person whose role changed and who changed it. The command line does the same work; the specs cover the route.

### Implementation References

- **Schema**: `src/domain/models/app/auth/organizations.ts`
- **Wire contracts**: `src/domain/models/api/auth/organizations/organizations.ts` (`organizationMembersResponseSchema`, `inviteMemberRequestSchema`, `changeMemberRoleRequestSchema`, `organizationInvitationsResponseSchema`, `organizationApiKeysResponseSchema`)
- **Invitations of the app itself, a different thing**: `scoped-invitations.md`, stored elsewhere (`src/application/use-cases/auth/admin-invitation.ts`)
- **The last owner**: the vendor reads a count and then writes, so the engine decides and writes in one transaction
- **E2E Spec**: `specs/authentication/organization-members.spec.ts`
