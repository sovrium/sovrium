# Account Lists

> **Feature Area**: Pages - Account Pages
> **Schema**: `src/domain/models/app/pages/components/auth-source.ts`
> **E2E Specs**: `specs/pages/account/account-lists.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`dataSource: { auth: <list> }` with `passkeys`, `sessions`, `apiKeys`, `members` or `invitations`. The last two need the administer-accounts capability; for anyone else the component is absent.

---

## US-PAGES-ACCOUNT-ACCOUNT-LISTS: Account Lists

**As a** developer building settings pages,
**I want to** bind a list or a table to the account lists the server scopes to the reader,
**so that** a settings page lists exactly the reader's own sessions, passkeys and keys, and an administrator's team and invitations, without naming an endpoint.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                    | Status |
| --------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACCOUNT-LISTS-001 | List the reader’s own API keys by name and prefix, never the key and never another account’s | ✅     |
| APP-PAGES-ACCOUNT-LISTS-002 | List the reader’s own sessions and mark the current one                                      | ✅     |
| APP-PAGES-ACCOUNT-LISTS-003 | List the reader’s own passkeys by name                                                       | ✅     |
| APP-PAGES-ACCOUNT-LISTS-004 | List the members with their roles for an administrator and draw nothing for a member         | ✅     |
| APP-PAGES-ACCOUNT-LISTS-005 | List the pending invitations for an administrator, with role and expiry                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/auth-source.ts`
- **E2E Spec**: `specs/pages/account/account-lists.spec.ts`

## Regression Tests

| Spec ID                              | Workflow                                                                   | Status |
| ------------------------------------ | -------------------------------------------------------------------------- | ------ |
| `APP-PAGES-ACCOUNT-LISTS-REGRESSION` | An administrator reviews her keys, devices, passkeys, team and invitations | `[x]`  |

---

## Coverage Summary

| User Story                     | Title         | Spec Count       | Status   |
| ------------------------------ | ------------- | ---------------- | -------- |
| US-PAGES-ACCOUNT-ACCOUNT-LISTS | Account Lists | 5 + 1 regression | Complete |
