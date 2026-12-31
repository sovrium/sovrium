# Better Auth Organization Plugin

## Overview

Every app with `auth` mounts Better Auth's `organization` plugin (`better-auth/plugins`, at the version pinned in `package.json`). What it holds depends on the app:

| App                                 | What an organisation is                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| without `auth.organizations`        | The app itself: one reserved organisation, `sovrium-org`, holding every account and the app's groups |
| with `auth.organizations` (ADR-185) | One customer each, as many as the app serves; `sovrium-org` stays beside them and holds groups only  |

The model, its reasons and its waves are [ADR-185](../../architecture/decisions/185-customer-organisations-on-better-auth.md). The section "What is built" there says what each part's state is.

## Configuration

An app chooses tenant mode with one key. Groups are the config's own (`auth.groups`), and need no key of the plugin.

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations:
    creation: sign-up # who may open one: staff (default) | sign-up | members
    table: customers # optional: the table describing each organisation
    sharedTables: [plans] # tables common to every organisation
```

The schema is `src/domain/models/app/auth/organizations.ts`. No environment variable configures the plugin itself; it uses the core auth variables (`docs/infrastructure/framework/better-auth.md`).

| File                                                              | Purpose                                                                           |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/infrastructure/auth/better-auth/plugins/organization.ts`     | Plugin options: no creation by users, no ceiling on members, teams on             |
| `src/infrastructure/auth/better-auth/org-team-seeder.ts`          | Writes `sovrium-org`, one team per declared group, and each account's membership  |
| `src/infrastructure/auth/better-auth/session-database-hooks.ts`   | Writes the active organisation when a session opens                               |
| `src/infrastructure/auth/better-auth/organization-admin-guard.ts` | Keeps the plugin's changing routes, and its reads about others, to administrators |
| `src/presentation/api/auth/organization-team-routes.ts`           | Sovrium's five team adapters, registered before the plugin's routes               |

### Tables

They exist in every app, on both databases (`auth.member` on PostgreSQL, `auth_member` on SQLite):

| Table               | Holds                                                                       |
| ------------------- | --------------------------------------------------------------------------- |
| `auth.organization` | The organisations: `sovrium-org`, and one per customer in tenant mode       |
| `auth.member`       | Who belongs to which organisation, with a role inside it                    |
| `auth.invitation`   | The plugin's invitations. The app's own are elsewhere (`auth.verification`) |
| `auth.team`         | One team per declared group, all in `sovrium-org`                           |
| `auth.team_member`  | Who is in which group                                                       |

`session.active_organization_id` names the organisation a session works in. In tenant mode it is a preference and never a grant: the member row is read on every request.

## Organisations, groups and roles

| Word                  | Says                                                             | Source                                    |
| --------------------- | ---------------------------------------------------------------- | ----------------------------------------- |
| **App role**          | What a person may do in the app (`admin`, `member`, `viewer`, …) | `auth.user.role`, `auth.roles`            |
| **Group**             | A set of people a permission may name (`group:<name>`)           | `auth.groups`, given by staff, app-wide   |
| **Organisation role** | `owner` or `member` inside one customer, tenant mode only        | `auth.member.role` in that customer's row |

An organisation role never gives an app role, nor the reverse. The `auth.member.role` of a `sovrium-org` row is not a permission: it follows the account's app role, because the plugin's team routes ask for an `owner`.

## Routes

**Without `auth.organizations`**, the plugin's routes answer under `/api/auth/organization/*`. The changing ones, and the reads about other accounts, answer 404 to anyone but an administrator. Every route the installed plugin declares is a row of `scripts/baselines/organization-plugin-routes.json`, which the `Organization Door Census` holds to the plugin: read the list there. Sovrium adapts five of them:

| Endpoint                                   | Method | Difference from the plugin                                           |
| ------------------------------------------ | ------ | -------------------------------------------------------------------- |
| `/api/auth/organization/list-teams`        | GET    | Answers `{ teams }` instead of a bare list                           |
| `/api/auth/organization/list-team-members` | GET    | Answers `{ members }`, and answers an administrator outside the team |
| `/api/auth/organization/get-team?teamId=`  | GET    | Has no equivalent in the plugin                                      |
| `/api/auth/organization/delete-team`       | POST   | The plugin's `remove-team`                                           |
| `/api/auth/organization/add-team-member`   | POST   | 400 for a person already in, 422 past the group's `maxMembers`       |

These take a team's id, not its name. By name, use `PUT /api/admin/users/:userId/groups`.

**In tenant mode**, the whole prefix is refused, the five adapters included: people use `/api/organizations/*` (contracts in `src/domain/models/api/auth/organizations/organizations.ts`), and staff set groups through `PUT /api/admin/users/:userId/groups`. The plugin is still called, on the server, after the engine has checked who asks. An administrator is staff there only while she holds what `auth.passkeys.requireForAdmin` asks of her (`standsAsStaff`); as an owner or a member she is judged on her membership. What becomes of each route (`wrapped`, `replaced`, `closed`, `groups`, `server-only`) is its row in the same baseline.

## Upgrading Better Auth

A route the new version adds has no row, so `Organization Door Census` fails until somebody decides what tenant mode does with it. Judge it by ADR-185 D3 and write the row by hand.

## Testing

`specs/fixtures/organizations.ts` sets the scene of two customer organisations and their people on either database. It writes the plugin's tables directly, so a spec does not depend on the routes it tests.

## References

- Better Auth, organization plugin: https://better-auth.com/docs/plugins/organization. The pinned source is in `vendor/better-auth/packages/better-auth/src/plugins/organization/`
- Stories: `docs/user-stories/as-developer/authentication/tenant-organizations.md`, `organization-members.md` and `groups.md` in the same directory
- `docs/infrastructure/framework/better-auth.md`
