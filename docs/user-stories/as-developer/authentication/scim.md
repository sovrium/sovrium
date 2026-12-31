# SCIM Provisioning

> **Feature Area**: Authentication — SCIM 2.0 provisioning
> **Schema**: `src/domain/models/app/auth/scim.ts` (`auth.scim`); wire contracts `src/domain/models/api/auth/scim.ts`
> **API Routes**: `GET|POST /api/scim/v2/Users`, `GET|PUT|PATCH|DELETE /api/scim/v2/Users/:id`, `GET|POST /api/scim/v2/Groups`, `GET|PUT|PATCH /api/scim/v2/Groups/:id`, `GET /api/scim/v2/ServiceProviderConfig`, `GET /api/scim/v2/Schemas`, `GET /api/scim/v2/ResourceTypes`
> **E2E Specs**: `specs/authentication/scim/`
> **Decision**: DEC-274
> **Status**: `[x]` Complete — all 22 criteria pass.

---

## Overview

When someone joins or leaves an organisation, its identity provider is where the change happens. SCIM 2.0 is how that provider tells applications: create this user, change their name, deactivate them, put them in this group. Without it, leavers keep access until somebody remembers to remove them by hand.

### Competitive Landscape

| Platform     | Implementation                                         | Strengths                               | Limitations            |
| ------------ | ------------------------------------------------------ | --------------------------------------- | ---------------------- |
| **Retool**   | SCIM users and groups, groups map to permission groups | Group sync drives permissions           | Enterprise plan        |
| **Notion**   | SCIM users and groups on Enterprise                    | Deprovisioning removes workspace access | Enterprise plan, SaaS  |
| **GitLab**   | SCIM for group SSO, deprovisioning blocks the account  | Block-not-delete on deprovision         | Tied to SAML group SSO |
| **Keycloak** | SCIM via extensions only                               | Self-hosted                             | Not built in           |

### Sovrium Approach

- **Config-declared credential.** `auth.scim.token` is an `$env.` reference; a wrong or missing token answers **404**, exactly like a route that does not exist.
- **Deactivate, never erase.** `active: false` and `DELETE` end every session and block sign-in; the records stay, and erasure remains the account-deletion flow's.
- **Groups come from config.** SCIM changes the members of groups declared in `auth.groups`; an undeclared group is refused.
- **Audited and rate-limited.** Every write lands in the audit log with the identity provider as actor; requests are limited per address, wrong tokens included.

---

## US-AUTH-SCIM-001: SCIM Token and Endpoint Access

**As a** developer exposing provisioning to an identity provider,
**I want to** set `auth.scim.token` from the environment,
**so that** only a caller holding that token can reach the endpoints, and anyone else cannot even tell they exist.

```yaml
env:
  - key: SCIM_TOKEN
auth:
  strategies:
    - type: emailAndPassword
  scim:
    token: $env.SCIM_TOKEN
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                               | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SCIM-ACCESS-001        | A wrong or missing bearer token answers 404, the same as a path that does not exist                                                                     | ✅     |
| API-AUTH-SCIM-ACCESS-002        | Without SCIM configured, the endpoints answer 404 even to the token                                                                                     | ✅     |
| API-AUTH-SCIM-ACCESS-003        | The right token reads the service provider configuration, which advertises PATCH and bearer authentication                                              | ✅     |
| API-AUTH-SCIM-ACCESS-004        | Requests beyond the per-address limit answer 429 with Retry-After, wrong tokens counted                                                                 | ✅     |
| API-AUTH-SCIM-ACCESS-005        | A SCIM token shorter than 32 characters refuses to boot with a plain message naming the variable and the 32-character floor; a 32-character token boots | ✅     |
| API-AUTH-SCIM-ACCESS-REGRESSION | Only the configured token opens SCIM, the rest see 404, and a flood is throttled                                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/scim.ts`, `src/domain/models/api/auth/scim.ts`
- **E2E Spec**: `specs/authentication/scim/scim-token-and-endpoint-access.spec.ts`

---

## US-AUTH-SCIM-002: User Provisioning and Deactivation

**As a** developer whose customer manages joiners and leavers in their identity provider,
**I want to** let it create, update and deactivate users over SCIM,
**so that** a leaver loses access the moment they are deactivated there, while what they authored stays.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                    | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SCIM-USERS-001        | Creating a user answers 201 with the SCIM resource and its location, and the account exists with the default role                                                                                                            | ✅     |
| API-AUTH-SCIM-USERS-002        | Creating a user whose userName is taken answers 409 with the uniqueness error type                                                                                                                                           | ✅     |
| API-AUTH-SCIM-USERS-003        | A PATCH replacing the name updates the account's name                                                                                                                                                                        | ✅     |
| API-AUTH-SCIM-USERS-004        | Setting active to false ends the user's sessions and blocks sign-in, and their records stay                                                                                                                                  | ✅     |
| API-AUTH-SCIM-USERS-005        | Setting active back to true lets the user sign in again                                                                                                                                                                      | ✅     |
| API-AUTH-SCIM-USERS-006        | Deleting a user deactivates the account rather than erasing it                                                                                                                                                               | ✅     |
| API-AUTH-SCIM-USERS-007        | Every SCIM write leaves one audit entry naming the action, with the identity provider as the actor                                                                                                                           | ✅     |
| API-AUTH-SCIM-USERS-008        | A role or entitlement in a SCIM payload grants nothing, on create or on update                                                                                                                                               | ✅     |
| API-AUTH-SCIM-USERS-009        | Deactivating or deleting the last account able to administer the app is refused (409), and it still signs in                                                                                                                 | ✅     |
| API-AUTH-SCIM-USERS-010        | A SCIM update never rewrites the email of an account                                                                                                                                                                         | ✅     |
| API-AUTH-SCIM-USERS-011        | An account an administrator banned stays banned, reason and all, when the directory sends `active: true` by PUT or PATCH, and SCIM reads it inactive; an account the directory itself deactivated is still reactivated by it | ✅     |
| API-AUTH-SCIM-USERS-012        | The directory cannot create, replace or patch a self-registered account whose address was never verified: each write answers 409 `uniqueness` saying the address is not verified, and nothing on the account changes         | ✅     |
| API-AUTH-SCIM-USERS-REGRESSION | An identity provider provisions a joiner, renames them, deactivates them as a leaver and reactivates them, all audited                                                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/scim.ts`, `src/domain/models/api/auth/scim.ts`
- **E2E Spec**: `specs/authentication/scim/user-provisioning-and-deactivation.spec.ts`

---

## US-AUTH-SCIM-003: Group Membership Sync

**As a** developer whose permissions are granted to groups,
**I want to** let the identity provider manage the members of the groups my config declares,
**so that** moving someone between groups there changes what they can see here, while config stays the only place groups are defined.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                               | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SCIM-GROUPS-001        | Listing groups returns the groups the config declares                                                                                                                   | ✅     |
| API-AUTH-SCIM-GROUPS-002        | Adding a member through SCIM gives that user what the group may read                                                                                                    | ✅     |
| API-AUTH-SCIM-GROUPS-003        | Removing a member through SCIM takes that access away                                                                                                                   | ✅     |
| API-AUTH-SCIM-GROUPS-004        | Pushing a group the config does not declare answers 400 with the invalid-value error type and creates nothing                                                           | ✅     |
| API-AUTH-SCIM-GROUPS-005        | Each membership change leaves one audit entry                                                                                                                           | ✅     |
| API-AUTH-SCIM-GROUPS-006        | Adding a self-registered account whose address was never verified to a group answers 409 `uniqueness` saying so, the group is unchanged and the account gains no access | ✅     |
| API-AUTH-SCIM-GROUPS-REGRESSION | An identity provider moves a user into and out of a declared group, and access follows                                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/scim.ts`, `src/domain/models/app/auth/groups/`
- **E2E Spec**: `specs/authentication/scim/group-membership-sync.spec.ts`

---

## Implementation notes

- **Plugin**: `@better-auth/scim` with one code-defined connection (`connections: [{ id: 'config', credentials: [{ type: 'bearer', id: 'config', token: <resolved $env> }] }]`). The plugin mounts under `/api/auth/scim/v2/*`; Sovrium exposes it at `/api/scim/v2/*` and the `/api/auth/scim/*` path answers 404. The managed-connection catalog is not enabled.
- **404, not 401**: the plugin answers 401 to a bad credential; Sovrium rewrites every authentication failure to the anti-enumeration 404.
- **Deactivation** maps to a ban (no expiry) plus revocation of every session; reactivation lifts the ban.
- **Groups**: the plugin's group projection resolves to the teams behind `auth.groups`; a `displayName` not declared there is refused with `invalidValue`.
- **Rate limit**: 60 requests per address per `RATE_LIMIT_WINDOW_SECONDS` window, counted before authentication.
- **Audit** actions: `scim.user.created`, `scim.user.updated`, `scim.user.deactivated`, `scim.user.reactivated`, `scim.group.members.updated`, resource types `user` / `group`, actor id null with the connection in metadata.
