# Business Admin User Stories

> User stories for business administrators managing Sovrium applications at runtime.

## Persona

**Role**: Business Admin
**Description**: Administrators who manage users, monitor system activity, and oversee application operations through the admin interface
**Goals**:

- Manage user accounts (create, view, update roles, reset passwords)
- Monitor system activity and audit user actions
- Maintain application security through session management and impersonation
- Provision the initial admin account on first deployment

## Feature Areas

| Area                                              | Description                                                                                                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [**Activity Monitoring**](./activity-monitoring/) | Activity logs, audit trail, rate limiting                                                                                                                                             |
| [**Admin**](./admin/)                             | The admin read API, one folder per resource (agents, audit log, automations, buckets, config, connections, forms, links, tables, users…), and `console/`, the operator console itself |
| [**Analytics**](./analytics/)                     | Privacy-first page analytics (views, visitors, referrers, UTM campaigns)                                                                                                              |
| [**Ecoconception**](./ecoconception/)             | Footprint telemetry read by the console's footprint page                                                                                                                              |
| [**User Management**](./user-management/)         | Admin bootstrap, invitations, user CRUD, roles, sessions, impersonation, Sovrium Cloud sign-in                                                                                        |

`bootstrap-no-config.md` (the first admin on an instance with no config) sits at the role root; the
root [README](../README.md#placement-notes) says why it has not moved. The operator console's own
stories start from [`admin/console/VISION.md`](./admin/console/VISION.md).

## Quick Links

### Admin Dashboard API

- [Automations Overview](./admin/automations/overview.md) - Read automation engine health at a glance
- [Automations Runs List](./admin/automations/runs-list.md) - List automation runs, newest first, with cursor paging
- [Buckets List](./admin/buckets/list.md) - List storage buckets with `_admin` envelope (per-bucket file counts + totalBytes)
- [Buckets Overview](./admin/buckets/overview.md) - File counts and bytes over a period
- [Config Version](./admin/config/version.md) - Read Sovrium runtime version & build identity
- [Forms List](./admin/forms/list.md) - List configured forms with operator-grade extras
- [Forms Submissions List](./admin/forms/submissions-list.md) - List form submissions for a single form
- [Forms Submission Detail](./admin/forms/submission-detail.md) - Read a single submission with optional body reveal & inline audit
- [Forms Submissions Bulk](./admin/forms/submissions-bulk.md) - Bulk-fetch submissions by id array
- [Weekly Summary Email](./admin/notifications/weekly-digest.md) - A weekly email of automations, data and system health, counts only, compared week over week
- [Tables Overview](./admin/tables/overview.md) - Per-table row counts, soft-delete counts, last-write timestamps, and write series
- [Users Overview](./admin/users/overview.md) - Read user-base health at a glance
- [Customer Organisations](./admin/organizations/customer-organizations.md) - Read, close and erase one customer of the app

### User Management

- [Admin Bootstrap](./user-management/admin-bootstrap.md) - Automatic admin account creation on first startup
- [Admin User Management](./user-management/admin-user-management.md) - CRUD users, ban, set roles, impersonate, manage sessions
- [Admin Invitation Flow](./user-management/admin-invitation-flow.md) - Passwordless customer onboarding via single-use invitation tokens
- [Sign in with Sovrium Cloud](./user-management/platform-sso.md) - A hosted app's admins open its console with their Sovrium Cloud account

### Activity Monitoring

- [Activity Logging](./activity-monitoring/activity-logging.md) - List activity, details, rate limiting, and changed-field entries on every table

### Analytics

- [Page Analytics](./analytics/page-analytics.md) - Page views, unique visitors, referrers, UTM campaigns, device breakdowns

## Relationship to Developer Stories

The **Developer** role (`as-developer/`) configures and enables admin features declaratively in the app schema (e.g., enabling the admin plugin, configuring roles and permissions). The **Business Admin** role (`as-business-admin/`) describes the runtime actions that administrators perform using those configured features.

| Concern            | Developer (as-developer/)                               | Business Admin (as-business-admin/)   |
| ------------------ | ------------------------------------------------------- | ------------------------------------- |
| Auth configuration | Enables email/password, 2FA, magic links                | --                                    |
| Admin plugin       | Configures `admin.enabled`, `adminRoles`, `defaultRole` | Uses admin endpoints to manage users  |
| Permissions        | Defines RBAC roles, field/record-level access           | Has admin role granting full access   |
| Activity           | Configures activity logging retention/rate limits       | Views and filters activity logs       |
| Sessions           | Configures session expiry, refresh settings             | Manages user sessions, revokes access |
