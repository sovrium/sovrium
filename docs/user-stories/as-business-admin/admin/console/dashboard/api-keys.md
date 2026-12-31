# US-ADMIN-CONSOLE-DASHBOARD-API-KEYS: Admin API-keys page — mint, copy once, and revoke your own keys

> **Feature Area**: Native Admin Dashboard — Account cluster (self-service, session-bound)
> **Schemas**: reuses the generic page vocabulary (`table`, `container`, `text`, `action`) plus ONE new island for the show-once credential reveal — see F1 below
> **API Routes**: consumes `POST /api/auth/api-key/create`, `GET /api/auth/api-key/list`, `POST /api/auth/api-key/delete` — all session-bound to the signed-in operator, no new Sovrium endpoint
> **E2E Specs**: `specs/admin/console/dashboard/api-keys.spec.ts`
> **Status**: `[x]` Complete — depends on `US-AUTH-API-KEYS`.

---

## US-ADMIN-CONSOLE-DASHBOARD-API-KEYS: Mint an API key, copy it once, and revoke it from the account cluster

**As a** Sovrium operator, **I want to** create an API key for a script or a CI job, see its value exactly once so I can copy it into a secret store, and revoke it later from a page listing only my own keys, **so that** I can automate against my app without a browser session and without ever storing a recoverable credential in the database.

### Placement

The page is a **management surface** in the account cluster, alongside `/profile` and `/gdpr` (served when the page's `requires: ['auth.apiKeys']` in `src/admin/config/pages/api-keys.ts` holds), and cross-linked from both, the way `/_admin/profile` and `/_admin/gdpr` reach each other.

`/_admin/api` carries a one-line pointer to this page and **nothing else**: it is a config-reflection surface with no writes (ADR-022).

**One home.** API keys have ONE home, Developers › API keys: the API page's "Manage keys" pointer leads here (`-006`).

**A read-only viewer manages her own keys.** The console's read-only rule covers the app's data, not
self-service on the caller's own account. A viewer is offered "Create key" and creates and revokes
her own keys like any operator (`-011`), and every role reads the same sentence on the page — "This
key reads what you can read." — because a key never reads more than its owner (`-001`).

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                       | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-API-KEYS-001        | The page lists the operator's own keys by name, prefix and creation date, and renders no key value anywhere in the document                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-API-KEYS-002        | Creating a key from the page reveals the value exactly once alongside a copy affordance; after acknowledgement it is gone from the DOM                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-API-KEYS-003        | Reloading the page after a create never shows the value again, while the key itself is still listed                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-API-KEYS-004        | Revoking from the page deletes the row from the database and removes it from the list                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-API-KEYS-005        | Anonymous callers receive 404 on `/_admin/api-keys` (S1 anti-enumeration, never 403)                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-API-KEYS-REGRESSION | An operator opens the page, mints a key, copies it once, sees it gone after reload, and revokes it                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-API-KEYS-006        | On an instance that declares `auth.apiKeys`, the API page holds no second copy of the manager (no Keys tab, no key list), and its "Manage keys" link leads to `/_admin/api-keys`, where the manager is. API keys have one home                                                                  | ✅     |
| ADMIN-DASHBOARD-API-KEYS-007        | While a revoke is on its way the key's Revoke button is busy and disabled to further presses: pressing it again neither asks the question again nor sends a second delete                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-API-KEYS-008        | The keys are listed in shadcn/ui's Table anatomy, and an operator with no key sees an Empty saying so                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-API-KEYS-009        | Creating a key opens its form in a dialog, its name a labelled field with its help, and Escape closes it with focus back on Create key                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-API-KEYS-010        | The one-time value sits in a read-only Input Group whose Copy is the group's button                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-API-KEYS-011        | An operator holding the console's read-only viewer role creates a key through the page, the key is stored under her own account and listed by name, and she revokes it through the page, which deletes its row                                                                                  | ✅     |
| ADMIN-DASHBOARD-API-KEYS-012        | A reader in another time zone reads when each key was created on the operator's clock (`SOVRIUM_TIMEZONE`), as the run history writes a moment: `Dec 30, 2025, 10:15` for a key created at 09:15 UTC on an instance operated in Paris. Never the browser's hour, the seconds or a 12-hour clock | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                      | Spec file                                        |
| -------------------------------------------------- | ------------------------------------------------ |
| ADMIN-DASHBOARD-API-KEYS-001 .. -012 + -REGRESSION | `specs/admin/console/dashboard/api-keys.spec.ts` |

### F1 — the show-once display needs an island, not a new `onSuccess` kind

Every existing admin-console write is declarative: `action: { type: 'fetch', …, onSuccess: { type:
'toast', message, refetch } }`. That vocabulary does not fit this reveal, for three independent
reasons (`$response.<field>` can reach the value; reaching it is not the objection):

1. **`role="status"` is the wrong channel for a secret.** `status` promotes its target to an ARIA
   live region, so a screen reader announces the credential aloud, unprompted.
2. **The interaction is stateful.** Show once, offer copy-to-clipboard, require an explicit
   acknowledgement, then discard the value from memory and the DOM. `onSuccess` has no state model;
   a toast auto-dismisses and a `status` region persists indefinitely — the two failure modes are
   "the user lost the key" and "the key is still on screen".
3. **It would be a config-authoring footgun.** A generic `secret` /`reveal` `onSuccess` kind puts a
   credential-splashing primitive into the AppSchema surface every app can configure. The island
   keeps the credential path narrow: one component, one endpoint, no config author can point it
   anywhere.

So a dedicated island owns the POST, holds the plaintext in component state only, renders it once with a copy button and an "I've saved it" acknowledgement, and never requests it again.

The E2E specs deliberately assert **behaviour** — the value is visible once, copyable, and absent
after acknowledgement and reload — by role and text, not by island name. They hold whatever draws
the page.

**One contract the specs do pin**: the element displaying the credential
carries `data-testid="api-key-reveal"`, and its text content is the credential
itself. The specs hash that text and compare it against the stored row, so a
placeholder, a masked value, or a truncated prefix fails. Whatever renders the
reveal must emit that attribute.

### What this page does not cover

- **Non-admin operators have no UI.** `/_admin/*` 404s any caller who is not
  admin-tier, so a plain `member` who holds keys manages them through the
  `/api/auth/api-key/*` endpoints, never on this page.

### On the shadcn/ui anatomy (`-008` … `-010`)

The manager is drawn in shadcn/ui's parts. The keys are a Table — `table`, its `table-header` of four `table-head`s, a `table-body` of `table-row`s whose `table-cell`s hold the name, the prefix in the mono face, the creation date and the actions — and an operator with no key sees an Empty whose title says so (`-008`). Create key opens the form in a modal Dialog, `dialog-content`, named "Create an API key"; the name is a `field` whose `field-label` names the textbox and whose `field-description` is the help line; Escape closes the dialog and hands focus back to Create key (`-009`). The value revealed once sits in a read-only `input-group`, the Copy control is its `input-group-button`, and the value stays text that is gone from the document once acknowledged (`-010`, `-002`).

The row's Revoke is a button in the row rather than an entry of a row-actions menu, because the in-flight contract of `-007` — the row's own Revoke reads busy and refuses a second press — is written against that button. No scope badge is drawn, because the list carries no scope to show.

### Implementation References

- **Surface**: `src/admin/config/pages/api-keys.ts` (`/api-keys`)
- **Island**: `src/presentation/islands/api-keys/api-key-manager-island.tsx` (the one-time value: `api-key-reveal.tsx`)
- **Endpoint contract**: `US-AUTH-API-KEYS` (`docs/user-stories/as-developer/authentication/api-keys.md`)
- **E2E Spec**: `specs/admin/console/dashboard/api-keys.spec.ts`

---

## Regression Tests

| Spec ID                               | Workflow                                                                               | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| `ADMIN-DASHBOARD-API-KEYS-REGRESSION` | Operator mints a key, copies it once, confirms it is gone after reload, and revokes it | `[x]`  |

---

## Coverage Summary

| Area                | Specs | Status |
| ------------------- | ----- | ------ |
| Listing (no secret) | 1     | ✅     |
| Show-once reveal    | 2     | ✅     |
| Revocation          | 1     | ✅     |
| Access control (S1) | 1     | ✅     |
