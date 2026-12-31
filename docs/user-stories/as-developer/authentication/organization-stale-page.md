# A Page Left Open on Another Organisation

> **Feature Area**: Authentication - Organisations
> **Schema**: `src/domain/models/app/auth/organizations.ts` (no new key), wire contract `src/domain/models/api/auth/organization-surfaces/organization-changed.ts` (`organizationChangedResponseSchema`)
> **API Routes**: every write a page sends, and `POST /api/organizations/active`
> **E2E Specs**: `specs/authentication/organization-stale-page.spec.ts`
> **Decision**: DEC-2065 (point 8), DEC-2043 (points 13 to 15)
> **Status**: `[x]` Complete

---

## Overview

A person of two organisations works in two tabs. She changes organisation in one, and sends a form from the other. Nothing is filed (`API-AUTH-TENANT-ORGANIZATIONS-024`), and a sentence says so in a corner of the page. In a form, that sentence is not enough: she has typed for ten minutes and wants to know what to press.

---

## US-AUTH-ORGANIZATION-STALE-PAGE: A person whose page belongs to another organisation keeps what she typed and chooses

**As a** person who works for two customers in two tabs,
**I want to** go back to the first one from the form I was filling, or start again in the second,
**so that** what I typed is filed where I meant it, once.

### Acceptance Criteria

> **Status legend**: `[ ]` no spec yet, `⏳` RED (spec written, feature absent), `✅` GREEN.

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                  | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-ORGANIZATION-STALE-001        | A form sent from a page of the first organisation after a switch to the second is not filed: a band above the form names the second, says that what she typed is still there, and offers two buttons                                                                       | ✅     |
| APP-AUTH-ORGANIZATION-STALE-002        | "Go back" makes her work in the first again without a page load, what she typed is as she left it, and sent again the form is filed once, in the first                                                                                                                     | ✅     |
| APP-AUTH-ORGANIZATION-STALE-003        | "Start again" opens the same page in the second, empty, and what she then sends is filed there                                                                                                                                                                             | ✅     |
| APP-AUTH-ORGANIZATION-STALE-004        | When she no longer belongs to the first, or it is closed, the band offers only to start again                                                                                                                                                                              | ✅     |
| APP-AUTH-ORGANIZATION-STALE-005        | When she works in none any more, the band says so and leads to the page where she chooses, which brings her back to this one; it also offers to go back while she still belongs to the first. The sentence of a change that is not a form says so too                      | ✅     |
| APP-AUTH-ORGANIZATION-STALE-006        | A change that is not a form (a cell edited in place, a button, a card moved, a file dropped) shows the sentence that names the second; said once, it stays until she closes it, and what the page showed before is shown again; the file is still listed, to be sent again | ✅     |
| APP-AUTH-ORGANIZATION-STALE-007        | A form in a dialog and one in a drawer show the band inside, above their first field                                                                                                                                                                                       | ✅     |
| APP-AUTH-ORGANIZATION-STALE-008        | A file already chosen in the form is still chosen after going back                                                                                                                                                                                                         | ✅     |
| APP-AUTH-ORGANIZATION-STALE-009        | The band is announced to a screen reader when it appears, and focus goes to it                                                                                                                                                                                             | ✅     |
| APP-AUTH-ORGANIZATION-STALE-010        | In a third tab, going back is told in the same way: a page left on the second is refused in its turn                                                                                                                                                                       | ✅     |
| APP-AUTH-ORGANIZATION-STALE-011        | Without scripts the refused form comes back with what she typed and the sentence, and no button                                                                                                                                                                            | ✅     |
| APP-AUTH-ORGANIZATION-STALE-012        | In an app in French the band and its buttons are French                                                                                                                                                                                                                    | ✅     |
| APP-AUTH-ORGANIZATION-STALE-013        | A page whose reader belongs to one organisation, and every page of an app without organisations, carries neither the band nor its script                                                                                                                                   | ✅     |
| APP-AUTH-ORGANIZATION-STALE-014        | A time picked in a booking form is kept as what she typed is: refused after a switch, the form shows the band alone, the time stays chosen and nothing says that it was taken; after going back the same form books that time, in the first                                | ✅     |
| APP-AUTH-ORGANIZATION-STALE-REGRESSION | A person switches in one tab, sends a form from the other, goes back and files it in the first; she switches again and starts again in the second                                                                                                                          | ✅     |

### Words

A part in braces is filled in.

| Key                          | English                                                                                              | French                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `organization.changed`       | You now work in {organization}. Nothing was saved from this page: open it again to continue there.   | Vous travaillez maintenant dans {organization}. Rien n’a été enregistré depuis cette page : rouvrez-la pour y continuer.                  |
| `organization.changed.none`  | You work in no organisation at the moment. Nothing was saved from this page: choose one to continue. | Vous ne travaillez dans aucune organisation pour le moment. Rien n’a été enregistré depuis cette page : choisissez-en une pour continuer. |
| `organizations.stale.title`  | You now work in {organization}                                                                       | Vous travaillez maintenant dans {organization}                                                                                            |
| `organizations.stale.none`   | You work in no organisation at the moment                                                            | Vous ne travaillez dans aucune organisation pour le moment                                                                                |
| `organizations.stale.body`   | Nothing was saved. What you typed is still here.                                                     | Rien n’a été enregistré. Ce que vous avez saisi est toujours là.                                                                          |
| `organizations.stale.back`   | Go back to {organization}                                                                            | Revenir à {organization}                                                                                                                  |
| `organizations.stale.again`  | Start again in {organization}                                                                        | Recommencer dans {organization}                                                                                                           |
| `organizations.stale.choose` | Choose an organisation                                                                               | Choisir une organisation                                                                                                                  |

### What the refusal carries

One answer, a `409` whose `error` is `organization_changed`, for every change a page sends: the server does not know which of them was a form.

- `organization` and `drawnIn` are for a program: the one she works in now, and the one the page was drawn in while she may still go back to it.
- `band` is for the page: its title, its body and the words of each button, filled in and in the language the page was shown in, so no page carries them before it needs them. `back` is there when `drawnIn` is not null, `again` when `organization` is not, `choose` when it is null.
- `message` is the sentence of a change that is not a form.
- `choose.address` carries the page she was on in `callbackURL`, by the rule of the choosing page: only a page of the app. When the request does not say where it comes from, the address has none.

A request that names no page is not refused this way: a key, a connected client or a program never reads this answer unless it sends what a page sends.

### What a write redraws

| Write       | Concerned                                        | Refresh                    |
| ----------- | ------------------------------------------------ | -------------------------- |
| Go back     | The band, and the name on a switcher of the page | In place, 0 document loads |
| Start again | Everything on the page                           | One page load              |

### What the page goes on showing

A page left on another organisation takes no change made elsewhere, by her or by anybody else: it keeps showing what it showed. A person who signed out in another tab counts as working elsewhere, so her page does the same. Her live connection is closed as she signs out ([Session Management](./session-management.md)), a table then says that live updates are disconnected, and what she sends next is refused as signed out, without the band or the sentence of this story. Signed in again in the organisation the page was drawn in, she is no longer elsewhere, and the page reads what it missed once its connection opens again.

### Implementation References

- **Whether a page is left on another organisation**: `src/presentation/islands/runtime/drawn-in-another-organization.ts`
- **The refusal**: `src/presentation/api/runtime/organization-changed.ts`
- **The sentence of a change that is not a form**: `src/domain/models/app/languages/interpreter-ui-strings-surfaces.ts`
