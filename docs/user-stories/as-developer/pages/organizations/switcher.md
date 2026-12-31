# Organisation Switcher

> **Feature Area**: Pages - Customer Organisations
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/organization-switcher.ts`, wire contracts `src/domain/models/api/auth/organization-surfaces/organization-blocks.ts` (`workInOrganizationRequestSchema`, `workInOrganizationResponseSchema`, `workInOrganizationRefusalResponseSchema`)
> **API Routes**: `GET /api/organizations`, `POST /api/organizations/active`
> **E2E Specs**: `specs/pages/organizations/switcher.spec.ts`
> **Decision**: DEC-2065 (points 1 to 7, 27; Amendment 1, point 3)
> **Status**: `[x]` Complete, on SQLite and on PostgreSQL

---

## Overview

A person may belong to several customers of one app. The `organization-switcher` block says in which one she works and lets her work in another. The author places it at the head of the sidebar, or in the header of a phone.

---

## US-PAGES-ORGANIZATIONS-SWITCHER: A person sees in which organisation she works, and changes it

**As a** developer whose app serves several customers,
**I want to** place one block that names the organisation and opens the others,
**so that** nobody files a record with the wrong customer.

### Configuration

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: members }

pages:
  - name: jobs
    path: /jobs
    access: authenticated
    components:
      - type: sidebar
        children:
          - type: organization-switcher
```

The block has no option of its own: `className` and `visibility`, as on every component.

### What it is drawn with

The sidebar button, the dropdown menu and the avatar that exist. A `dropdown-menu` alone does not do: its entries are written in the config, and no action changes the organisation a person works in.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ORGANIZATION-SWITCHER-001        | A person of two organisations reads on the button the initials and the name of the one she works in, with her role there under it                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-002        | Opened, the menu lists each organisation she belongs to with her role in each and marks the one she works in; one she does not belong to is not in the page at all                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-003        | Choosing another opens the same address in it: the records of the second are listed, none of the first is left on the page, and the button names the second                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-004        | Chosen from the page of one record, she lands where a sign-in lands, never on that record nor on a missing page                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-005        | Chosen from a page her role in the second does not open, she lands where a sign-in lands                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-006        | A person of one organisation who may not open another reads its name with the name of the app under it, and there is nothing to press                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-007        | "Open an organisation" is the last line of the menu for a person who may open one, and is absent for anybody else; it opens the page that asks for its name                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-008        | A person of one organisation who may open another gets the menu, with her one organisation and that line                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-009        | Nobody signed in, a guest and an administrator who belongs to no organisation are drawn nothing where the block stands, and the page around it is unchanged                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-010        | Placed in the sidebar and in the header of a phone, both name the same organisation and either one changes it                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-011        | An organisation closed since the page was opened is refused when she chooses it: she stays where she was, a sentence says so, and the menu no longer lists it                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-012        | With the keyboard alone she opens the menu, moves through it, chooses, and closes it with Escape back onto the button; each entry is announced with its role and the current one as current                                                                                                                                                                                              | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-013        | In an app in French every word of the block is French, and an app that rewords one under `sovrium.organizations.switcher.open` reads its own word                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-014        | A page that places the block sends no request after it has loaded until she opens the menu, and choosing is one write and one page load                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-015        | A page that places none of the four organisation blocks is, for a visitor and for a person signed in, the page the same app answers without them: the same HTML, as many statements and the same requests, except for the name of the app's one stylesheet, which carries the look of the blocks its other pages place. The navigation answer of an app without organisations names none | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-016        | `sovrium validate` refuses the block in an app without `auth.organizations`, naming the page and the key to add, and accepts it twice on one page                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-017        | An organisation she was removed from since the page was opened is refused when she chooses it, in a sentence saying she can no longer work there, never that it is closed; she stays where she was, or is told to choose another when she works in none                                                                                                                                  | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-018        | "Open an organisation" is offered exactly when `GET /api/organizations` answers `canCreate: true` to the same person, in an app too where members open organisations and the record describing one requires, without a default, a field only staff may write                                                                                                                             | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-019        | A choice that gets no answer, or is refused for any reason but an organisation closed or no longer hers (an error of the server, a conflict), is told in a sentence naming the organisation she chose; she still works in the first, on the same page, and may choose again                                                                                                              | ✅     |
| APP-PAGES-ORGANIZATION-SWITCHER-REGRESSION | A person of two organisations reads where she works, chooses the other from a list and from a record, and an app of one organisation shows her a name                                                                                                                                                                                                                                    | ✅     |

### Words

The key of each sentence in the engine's words, in both languages. A part in braces is filled in.

| Key                                    | English                                                                    | French                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `organizations.switcher.menu`          | Work in                                                                    | Travailler dans                                                                              |
| `organizations.switcher.open`          | Open an organisation                                                       | Ouvrir une organisation                                                                      |
| `organizations.switcher.choose`        | Choose where to work                                                       | Choisir où travailler                                                                        |
| `organizations.switcher.gone`          | {organization} is closed. You still work in {current}.                     | {organization} est fermée. Vous travaillez toujours dans {current}.                          |
| `organizations.switcher.goneChoose`    | {organization} is closed. Choose another one.                              | {organization} est fermée. Choisissez-en une autre.                                          |
| `organizations.switcher.removed`       | You can no longer work in {organization}. You still work in {current}.     | Vous ne pouvez plus travailler dans {organization}. Vous travaillez toujours dans {current}. |
| `organizations.switcher.removedChoose` | You can no longer work in {organization}. Choose another one.              | Vous ne pouvez plus travailler dans {organization}. Choisissez-en une autre.                 |
| `organizations.switcher.failed`        | Could not switch to {organization}. Check your connection, then try again. | Impossible de passer à {organization}. Vérifiez votre connexion, puis réessayez.             |
| `organizations.role.owner`             | Owner                                                                      | Propriétaire                                                                                 |
| `organizations.role.member`            | Member                                                                     | Membre                                                                                       |

`gone` and `goneChoose` are said when the answer carries the word `closed`, which only somebody who belonged to it when it closed gets. `removed` and `removedChoose` are said for every other `404`. In each pair the first is for a person who still works somewhere, the second for one who works in none. `failed` is said when the choice got no answer, or any other refusal, whatever its status; it names the organisation she chose. One is left out: a refusal for too many requests that names no reason, which the page says itself (DEC-2065, Amendment 1, point 4).

**The French the specs read**: Propriétaire, Membre, Travailler dans, Ouvrir une organisation.

### What a write redraws

| Write                           | Concerned              | Refresh                                        |
| ------------------------------- | ---------------------- | ---------------------------------------------- |
| Work in another organisation    | Everything on the page | One page load: nothing of the first is carried |
| Rename, from the settings block | The name on the button | In place, 0 document loads                     |

### What may not grow

A page that places no organisation block: not by a byte of its HTML, a statement or a request. The navigation answer of an app without organisations: not by a byte.

One thing does change. An app has one stylesheet, made of the looks of the component types it places, and every page links it by a name that follows what it holds. Placing the switcher on one page adds the look of the block to that sheet, and gives it another name of the same length on every page. `-015` sets that name aside and nothing else. It compares the four blocks at once, so it is also the proof of the three others. The menu's code is the chunk of its own block, never the one every page loads.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/organization-switcher.ts`
- **Where the block is refused**: `src/domain/models/app/app-organization-block-validation.ts`
- **The read and the write**: `src/presentation/api/auth/organization-routes.ts`
- **The nearest block built the same way**: `src/presentation/render/registry/notification-bell-component.tsx`
