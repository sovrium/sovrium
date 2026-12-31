# What the Organisation Routes Answer a Page

> **Feature Area**: Authentication - Organisations
> **Schema**: wire contracts `src/domain/models/api/auth/organization-surfaces/organization-blocks.ts`, `src/domain/models/api/auth/organization-surfaces/organization-changed.ts`
> **API Routes**: `POST /api/organizations/active`, `GET /api/organizations/{id}/members`, `GET /api/organizations/{id}/invitations`, `GET /api/organizations/{id}/api-keys`, and the refusals of the writes beside them
> **E2E Specs**: `specs/authentication/organization-answers.spec.ts`
> **Decision**: DEC-2065 (points 6 to 8, 15, 18, 20; Amendment 1, points 1 to 3)
> **Status**: `[x]` Complete, on SQLite and on PostgreSQL

---

## Overview

The routes of an organisation answer a program, and the four blocks and the pages that draw them. A page needs a little more than a program from the same routes: a count, a name, a word that tells two refusals apart.

---

## US-AUTH-ORGANIZATION-ANSWERS: The organisation routes answer what a page has to say

**As a** developer who draws my own page instead of a block,
**I want to** read from the routes everything the engine's blocks show,
**so that** my page never counts, guesses or reads a sentence to know what happened.

### Acceptance Criteria

> **Status legend**: `[ ]` no spec yet, `⏳` RED (spec written, feature absent), `✅` GREEN.

| Spec ID                                  | Criterion                                                                                                                                                                                                                                  | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-ORGANIZATION-ANSWERS-001        | The list of people carries, for an owner, how many invitations wait for an answer, expired ones left out; a member's has no such member                                                                                                    | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-002        | The list of invitations answers a page at a time with the true total, those running out first first                                                                                                                                        | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-003        | Working in another organisation from a named page answers the page to open: the same one, the one a sign-in lands on for the page of a record, and that one too for a page her role there does not open                                    | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-004        | Sent without a page, as a program sends it, the answer carries no member for a page; a page that is an address of another site is refused with 400 and she stays where she was                                                             | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-005        | An invitation refused with 409 says `already-member` or `full`; one refused with 429 says `address` or `inviter`, with the seconds to wait in `Retry-After`                                                                                | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-006        | The three acts refused to an only owner say `last-owner`, and both ways to delete her account (`/api/account/delete`, `/api/auth/delete-user`) say it too with the id and name of each organisation she owns alone                         | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-007        | Asking for hers, a member reads her keys of this organisation and none of anybody else; without asking for hers she gets a 404, and so does she for an organisation she does not belong to                                                 | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-008        | The owner's list names the holder of each key beside her address, or nothing when her account has no name                                                                                                                                  | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-009        | A write refused because she changed organisation names the one she works in and the one the page was drawn in, by id and name; the second is empty once she has left it or it is closed                                                    | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-010        | That refusal never names an organisation she does not belong to, whatever the page sent                                                                                                                                                    | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-011        | An API key and a connected app get none of these counts or names on any of these routes                                                                                                                                                    | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-012        | The description of the API lists every member and every word added, and the answers match it                                                                                                                                               | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-013        | The answer to an invitation says whether its message left (`mailed`); when the mail server refuses it, the invitation is made all the same and waits with the others                                                                       | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-014        | An invitation to an address of a domain the app does not accept is refused with 400 and the word `domain`; something that is no address gets a 400 without a word                                                                          | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-015        | Choosing an organisation that closed while she belonged to it answers 404 with the word `closed`; one she was removed from, closed since or not, one she never belonged to and one that does not exist answer one same 404, without a word | ✅     |
| API-AUTH-ORGANIZATION-ANSWERS-REGRESSION | An owner reads her people and their waiting invitations, meets each refusal and tells them apart by their word, and a member reads her own keys                                                                                            | ✅     |

### Words

What `-009` answers as its sentence, in the language the page was shown in. An app rewords either under `sovrium.<key>`. The band a form shows has words of its own: [A page left open](organization-stale-page.md#words).

| Key                         | English                                                                                              | French                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `organization.changed`      | You now work in {organization}. Nothing was saved from this page: open it again to continue there.   | Vous travaillez maintenant dans {organization}. Rien n’a été enregistré depuis cette page : rouvrez-la pour y continuer.                  |
| `organization.changed.none` | You work in no organisation at the moment. Nothing was saved from this page: choose one to continue. | Vous ne travaillez dans aucune organisation pour le moment. Rien n’a été enregistré depuis cette page : choisissez-en une pour continuer. |

The second is said to a person who works in none any more. Opened again, a page that needs an organisation sends her to choose or to open one.

### What may not grow

The statements of the list of people: two counts in the read that is made already. The answer to a program that names no page.

### Implementation References

- **Refusals**: `src/presentation/api/auth/organization-member-routes.ts`, `src/presentation/api/auth/organization-invitation-routes.ts`
- **The refusal of a stale page**: `src/presentation/api/runtime/organization-changed.ts`
- **Where a sign-in lands**: `src/domain/models/app/pages/page-opened-next-service.ts` (`landingAddress`)
