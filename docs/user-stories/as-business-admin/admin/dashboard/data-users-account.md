# US-ADMIN-DASHBOARD-DATA-USERS-ACCOUNT: The account page's writes as labelled buttons

> **Feature Area**: Native Admin Dashboard — one account's page (`/_admin/users/<id>`)
> **Schemas**:
>
> - Platform — `src/domain/models/app/pages/components/component-types/interactive/button.ts` (`editSelect` on a record-bound `button`)
> - API — `src/domain/models/api/admin/users/directory.ts` (`adminDirectoryUserSchema`, the row the page binds)
> - Config reference — `src/admin/config/pages/data/users-account.ts`, `src/admin/config/pages/data/dashboard-data-user-account.page.json` (the role, group and ban actions)
>
> **API Routes**: `GET /api/admin/users` (the read the page binds), `POST /api/auth/admin/set-role`, `PUT /api/admin/users/:userId/groups`, `POST /api/auth/admin/ban-user`, `POST /api/auth/admin/unban-user`, `POST /api/auth/admin/revoke-user-sessions`, `POST /api/auth/admin/remove-user`
> **E2E Specs**: `specs/admin/dashboard/data-users-account.spec.ts`
> **Status**: `[x]` Complete

## Overview

`US-ADMIN-DASHBOARD-AUTH-ENDUSERS` owns the Users directory, the account page and
every write an administrator may make on an account. This story owns how the
account page OFFERS those writes.

A `button` drawn on a record carries the same pre-filled picker (`editSelect`) a table row action does (`US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON`, `-010 .. -015`), so the one page that exists to act on an account names each write in words. The gestures themselves (the ban pair, the confirms, the delete) are the directory story's (`-036 .. -038`).

## US-ADMIN-DASHBOARD-DATA-USERS-ACCOUNT: Offer the account's writes as labelled buttons

**As a** business admin administering one account in the console,
**I want to** find every write I may make on it as a labelled button at the head of its page, its pickers already set to what the account holds,
**so that** I change a role or a group in two clicks without opening a menu to find out what it holds.

### The contract

**The writes are labelled buttons, at the head of the page.** A `group "Account actions"` is drawn before the Account details and holds, in this order: Change role, Change groups, Export data. End all sessions, Ban (Lift ban once the account is banned) and Delete account sit apart, in a card named End sessions, ban or delete (`-076`). There is no grid and no `…` menu on the page.

**The pickers open on what the account holds.** Change role opens a `menu
"Role"` whose radio items are the assignable roles by their labels, the account's
own role checked. Change groups opens a `menu "Groups"` whose check items are the
declared groups, those the account belongs to checked; Save writes the whole
picked set. Each button sits under a record binding, so every write takes the account id from that row.

**Only an operator who may administer accounts sees them.** The group is drawn
for `administer-accounts` alone: every endpoint behind it 404s anyone else, so a
console reader (the `admin-viewer` tier) reads the account and is offered no
write.

### The account's operational facts (DEC-780)

An operator triaging an account asks first: is it new, is it still used, from how many places, and how does it sign in. Supabase Auth and Clerk both open a user on those facts. They are stored (`auth.user.created_at`, the account's
`auth.session` rows, its `auth.account` providers, its two-factor flag); the directory row publishes them, as facts the console composes:

| Key                  | Type                     | Meaning                                                                                                             |
| -------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `createdAt`          | ISO 8601 instant         | When the account was created                                                                                        |
| `lastSignInAt`       | ISO 8601 instant or null | The start of the account's most recent session; `null` for an account that never signed in                          |
| `activeSessionCount` | integer, at least 0      | The account's sessions that have not expired                                                                        |
| `twoFactorEnabled`   | boolean                  | Whether the account has turned two-factor on                                                                        |
| `signInMethods`      | string array, sorted     | The provider of each linked sign-in method: `credential` for an email and password, else the provider id (`google`) |

The row stays `strictKeys`: a session is counted and dated, never carried — no token, IP address or browser string reaches the wire.

### Your own account, and the directory's filters

**Your own page offers no way to lock you out.** On their own account page an
administrator is offered neither Ban nor Delete account: the two are absent from
the page, not hidden. A colleague's page still offers both (`-067`). On the
mounted console the same holds, and the page says why: a note reads "This is
your account. To ban or delete it, ask another admin." (`-070`).

**The directory filters on the server.** `?role=<role>` keeps the accounts holding exactly that role and `?status=banned`
or `?status=active` keeps them by ban state; each combines with `q`, an unheld
role answers an empty directory, and a caller who may not read the directory
gets the same 404 with or without them (`-068`, `-069`).

The page asks with them. Above the directory, a filter on who can open the console (`-077`) and a status filter — "All statuses", Active, Banned — send `consoleAccess` and `status` to that read, so a choice narrows the
whole directory rather than the rows already loaded (`-071`).

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DATA-USERS-063           | The account page carries its everyday gestures as labelled buttons at its head — Change role, Change groups, Export data — in a `group "Account actions"` drawn before Account details, and End all sessions, Ban and Delete account apart in a card of their own (`-076`), with no actions card and no `…` menu; the role and group pickers open pre-filled from the account, saving the groups writes the whole picked set and the Groups fact reads it, and the buttons still answer after that re-read                                          | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-064           | An operator who may read the console but not administer accounts sees the account and none of its writes — no Account actions group, no End sessions, ban or delete card, no labelled write, no `…` menu — while an administrator on the same page is offered every one                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-065           | Each row of `GET /api/admin/users` carries `createdAt` (when the account was created), `lastSignInAt` (the start of its most recent session, `null` for an account that never signed in), `activeSessionCount` (its unexpired sessions), `twoFactorEnabled` and `signInMethods` (the provider of each linked sign-in method, `credential` for an email and password): signing in once more raises the count by one and moves the last sign-in forward, no session token, address or browser string is ever carried, and a member still gets the 404 | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-067           | An administrator on their own account page is offered neither Ban nor Delete account — the two are absent from the page, not hidden — while the same administrator on a colleague's page is offered both                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-068           | `GET /api/admin/users?role=<role>` answers only the accounts holding that role, combined with `q`, and a role nobody holds answers an empty directory, never the whole one                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-069           | `GET /api/admin/users?status=banned` answers only the banned accounts and `?status=active` every other one, and a member asking with either still gets the 404                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-070           | On an administrator's own account the End sessions, ban or delete card is not offered — none of its three writes is drawn — and a note says, first, that this is the reader's own account ("This is your account.") and then who can act ("To ban or delete it, ask another admin."); a colleague's account offers all three and no note. Held on the mounted console, where the page renders its visibility conditions without a session                                                                                                           | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-071           | The directory’s console-access and status filters — who can open the console (under "Everyone") and the status choices Active and Banned (under "All statuses") — each ask the server for that choice alone, as `consoleAccess` or `status` on `GET /api/admin/users`, and the list holds only the accounts it answers: "Can open the console" lists the administrator and none of the member, viewer and banned colleagues, Banned the banned account alone, Active every account that is not banned                                               | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-072           | Pressing a directory row opens the account at `/users/<id>`, the account's opaque id: the address carries no `@` and no part of the email, so no personal data lands in browser history, access logs or referrers, while the breadcrumb's last crumb and the page heading still name the person and the page reads that one account                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-074           | The menu on your own directory row offers neither End all sessions, Ban nor Delete account, your name carries a "You" caption beneath it (the Name column's second line reads the directory's `selfLabel`, sent on your row only), and a colleague’s row offers all three                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-075           | Every account confirm names the person and sets Cancel left of the verb; the verb is tinted on a reversible Ban and a solid fill on an irreversible Delete account                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-076           | End all sessions leaves the everyday writes and joins Ban and Delete account in one card named End sessions, ban or delete, each verb beside its consequence                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-077           | The role filter asks who can open the console in three plain choices, while the Role column keeps the app’s own role names                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-078           | Choosing a role that cannot open the console in the Invite dialog says where that person lands, and choosing Admin takes the note away                                                                                                                                                                                                                                                                                                                                                                                                              | ⏳     |
| ADMIN-DASHBOARD-DATA-USERS-079           | An empty Invitations list and an account with no access each say what to do next under the fact that they are empty                                                                                                                                                                                                                                                                                                                                                                                                                                 | ⏳     |
| ADMIN-DASHBOARD-DATA-USERS-080           | Banning an account from its own page, then lifting the ban, shows Banned then Active in the page's header and swaps Ban for Lift ban, with no document load                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-081           | Delete account on a colleague's page erases the account as fully as the person's own erasure: the records she wrote go with it, and the administrator's stay                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-082           | A deletion answered before its end (`504`) is told as not confirmed, with the server's message, never as nothing changed nor as done, and the page stays on the account                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-REGRESSION-12 | A console reader finds an account with no writes, and an administrator finds its writes as labelled buttons with pickers pre-filled from the account                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |

### The row menu on the reader's own account

The directory row says when it is the reader's own (`ADMIN-USERS-OVERVIEW-014`), which is what its menu gates on (`-074`). A self-ban that reaches the server is refused: `specs/user-management/admin-user-management/ban-and-unban-a-user.spec.ts`.

### E2E spec ID → file mapping

| Spec ID range                                                               | Spec file                                          |
| --------------------------------------------------------------------------- | -------------------------------------------------- |
| ADMIN-DASHBOARD-DATA-USERS-063 .. -072, -074 .. -079, -082 + -REGRESSION-12 | `specs/admin/dashboard/data-users-account.spec.ts` |

### Implementation References

- **Console config**: `src/admin/config/pages/data/users-account.ts` draws the buttons under the account's row; `users-row-actions.ts` builds the role and group `editSelect` both grids share
- **Platform**: `editSelect` on a record-bound `button` — the runtime that opens the picker and dispatches the action with the pick

## Out of scope

- **The gestures themselves** — what Ban, Lift ban, End all sessions and Delete account do and confirm — `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` (`-036 .. -038`).
- **The directory's row menu** — `US-ADMIN-DASHBOARD-DATA-USERS-LABELS` (`-060`).

## Dependencies

- `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` — owns the account page and its writes.
- `US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON` — owns `editSelect` on a `button` (`APP-PAGES-INTERACTIVE-FETCH-BUTTON-010 .. -015`).
