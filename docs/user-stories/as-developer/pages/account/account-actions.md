# Account Actions

> **Feature Area**: Pages - Account Pages
> **Schema**: `src/domain/models/app/pages/components/action-operations.ts`
> **E2E Specs**: `specs/pages/account/account-actions.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Each method runs from a form or a row action. Item-level methods take `target: $record.id`; an item that is not the reader's own answers as if it did not exist.

A sign-in can take two screens: a `login` form naming `onTwoFactor.navigate` sends an account that still owes its code to the page holding the `verifyTwoFactor` form, and the code finishes the sign-in where that form's `onSuccess.navigate` says, else where the sign-in was headed. A code page with no sign-in waiting for it says the sign-in has expired and links back to the app's sign-in page.

A security card shows the reader's own two-step state with `visibility.condition` on `$user.twoFactorEnabled` (a boolean), and each two-step form names the card's page in `onSuccess.navigate`, so the card turns over as soon as the change is made. `regenerateBackupCodes` replaces the recovery codes with a new set, shown once and mailed; the previous set stops working.

---

## US-PAGES-ACCOUNT-ACCOUNT-ACTIONS: Account Actions

**As a** developer building sign-in and settings pages,
**I want to** have the auth action methods an account page needs: the second sign-in step, on the sign-in page or on a page of its own, two-step enrolment and removal, a fresh set of recovery codes, API keys, passkeys, sessions, roles and invitations,
**so that** my app ships its own security and team pages, from config, with every item checked against the reader on the server.

### Configuration

The two-screen sign-in: the `login` form sends an account that owes its code to `/two-step`, and the code form there finishes the sign-in.

```yaml
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess: { navigate: /apps }
          onTwoFactor: { navigate: /two-step }
  - name: two-step
    path: /two-step
    components:
      - type: form
        action:
          type: auth
          method: verifyTwoFactor
          factor: totp
          onSuccess: { navigate: /apps }
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                 | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACCOUNT-ACTIONS-001 | Finish a two-step sign-in from an authenticator code entered on the page                                                                                                                                                                                  | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-002 | Accept a recovery code once and refuse it the second time                                                                                                                                                                                                 | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-003 | Turn two-step on from a QR code and a first code, and show the recovery codes once                                                                                                                                                                        | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-004 | Turn two-step off after the reader confirms her password                                                                                                                                                                                                  | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-005 | Create an API key and show it exactly once                                                                                                                                                                                                                | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-006 | Revoke the API key of the row the reader confirms                                                                                                                                                                                                         | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-007 | Rename and then remove one of the reader’s passkeys                                                                                                                                                                                                       | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-008 | Sign out one other device from the sessions list and keep the current one                                                                                                                                                                                 | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-009 | Sign out every other device at once and keep the current session                                                                                                                                                                                          | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-010 | Let an administrator change a member’s role from the members list, and refuse a member doing the same                                                                                                                                                     | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-011 | Resend and revoke a pending invitation from the invitations list                                                                                                                                                                                          | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-012 | Answer as if it did not exist when a reader targets a session that is not hers                                                                                                                                                                            | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-013 | Refuse a second-factor form that asks for a code sent by mail, which nothing sends                                                                                                                                                                        | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-014 | A role change draws no picker until its row action is pressed, then opens one picker in that row, preset to the member's role, saving with its `saveLabel`                                                                                                | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-015 | Replace the recovery codes after the password: ten new codes are shown once, a new code signs in, and a code from the previous set is refused                                                                                                             | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-016 | Mail the new set of recovery codes through the `twoFactorBackupCodes` template, carrying every new code and none of the previous ones                                                                                                                     | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-017 | Refuse to replace the recovery codes of an account that has not turned two-step on, with an alert and no codes shown                                                                                                                                      | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-018 | A security card gated on `$user.twoFactorEnabled` offers Enable while two-step is off, says the account is protected and offers Disable once the reader closes her recovery codes, and offers Enable again after Disable — without her reloading the page | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-019 | A sign-in form naming a two-step page in `onTwoFactor.navigate` opens that page, at its bare address, for an account that owes a code, and the code typed there signs the reader in and lands her where the code form's `onSuccess.navigate` says         | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-020 | A code form naming no destination sends the reader where her sign-in was headed, kept on the server: a code page reached through an address naming another destination still lands her there                                                              | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-021 | A sign-in form naming no two-step page keeps an account that owes a code on its page, with the message that a code is needed                                                                                                                              | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-022 | A code page opened while no sign-in waits for its code shows, instead of the code field, that the sign-in has expired, with a link to the app's sign-in page (`auth.loginPage`)                                                                           | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-023 | A code typed after the waiting sign-in has lapsed shows the same expired notice and link, never the server's own wording, and signs no one in                                                                                                             | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-024 | `sovrium validate` accepts a two-step page that is a path on this app and refuses another site, a host behind two slashes, a path with no leading slash or one carrying a query, naming `onTwoFactor.navigate`                                            | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-025 | A code page opened while no sign-in waits drops the toggle that opened its recovery code together with the whole section the toggle opens, even when that section holds a sentence or another element beside the recovery form                            | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-026 | An auth form declaring an `aria-label` is a form named by it, holding its fields                                                                                                                                                                          | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-027 | A wrong password on a two-step form is said on the password field, which is marked invalid and takes the focus back, in the page language and never as the auth server’s own words                                                                        | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-028 | A wrong code on the scan step is said on the code field, in the page language and never as the auth server’s own words                                                                                                                                    | ✅     |
| APP-PAGES-ACCOUNT-ACTIONS-029 | After the password, the scan step says in one sentence what to do with the QR code and takes the focus, and the recovery-codes step after it takes the focus and says why the codes matter                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-operations.ts`
- **E2E Spec**: `specs/pages/account/account-actions.spec.ts`

## Regression Tests

| Spec ID                                  | Workflow                                                                                                  | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-ACCOUNT-ACTIONS-REGRESSION`   | A reader secures her account — two-step, keys, passkeys, devices, team — from the app’s own pages         | `[x]`  |
| `APP-PAGES-ACCOUNT-ACTIONS-REGRESSION-2` | A reader reads her two-step state on a card, turns it on and off from it, and replaces her recovery codes | `[x]`  |
| `APP-PAGES-ACCOUNT-ACTIONS-REGRESSION-3` | A code page with no sign-in waiting leaves nothing of its recovery section, whatever that section holds   | `[x]`  |

---

## Coverage Summary

| User Story                       | Title           | Spec Count        | Status   |
| -------------------------------- | --------------- | ----------------- | -------- |
| US-PAGES-ACCOUNT-ACCOUNT-ACTIONS | Account Actions | 29 + 3 regression | Complete |
