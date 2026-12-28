# Roles & RBAC

> One role per user, arranged in a numeric hierarchy: the three built-ins, custom roles layered on top, and which roles count as admins.

Use when the person asks: "add an editor role", "a manager can do more than a member", "rename the viewer role", "who counts as an admin?".

## Operation

No operation defines a role: edit the config below. `set_access` with `who: roles` grants an operation on a kind of thing to roles the app already has, and never creates one:

```bash
sovrium op set_access --json '{"entity": "Invoices", "can": "change", "who": "roles", "roles": ["editor"]}'
```

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  defaultRole: member # what a new account receives
  roles:
    - { name: editor, description: Can edit content, level: 30 } # between viewer (10) and member (40)
    - { name: moderator, level: 50 }
    - { name: accounting-read, label: Accounting (read only), level: 15 } # label: what the console shows
    - { name: viewer, label: $t:roles.viewer } # a built-in listed only to rename it
```

Every signed-in user has exactly one role. The built-ins: `admin` (80: users, roles, settings, every table permission), `member` (40, standard access), `viewer` (10, read-only). A higher level is more privileged. Each table's permissions name the roles allowed for each operation; a role with no entry there has no access to that table. When a role and a group both grant something, the user gets both. See also **User Attributes** and **Network Access by Role**.

## Constraints

- `set_access` naming a role the app does not have is refused with the roles it has; nothing changes.
- A name must be lowercase letters, digits and hyphens, starting with a letter.
- A duplicate name, a built-in name, or a group's name is refused. Roles and groups share one namespace.
- A built-in listed with a `level`, a `dashboardTier` or `canInvite` is refused. List it with a `label` or a landing only.
- A `defaultRole` that is not built-in or declared is refused at startup. `operator`, `admin-editor` and `admin-viewer` are never accepted.
- `description` and `label` are returned by `GET /api/admin/roles`, so the console can explain a role before granting it. Permissions always use `name`, so a label can change at any time.
- Signing up never makes anyone an admin: every sign-up receives `defaultRole`. The first admin comes from environment variables applied at boot, the admin-create CLI command, or the one-time bootstrap token printed at first start. An admin then creates users (even with sign-up off), invites, changes roles, impersonates for support, and bans.
- Refused by the admin surface: a role change that would remove the last admin able to sign in, and impersonating another admin.

## Constraints on admin-equivalent roles

- The built-in `admin` and the app's highest role are admin-equivalent: the highest role is the top custom role when its level is 80 or more. A `director` at level 90 is a second admin-equivalent role and does not demote `admin`. Both count as admins for the checks above.
- An admin-equivalent role opens every admin-only door; every other role is exactly as restricted as its grants say. The doors: outranking a table's grants (and a bucket's, a view's, an agent's `trigger`), bypassing row-level rules and field read grants; permanent delete and purge, webhook management, the `user_access` routes, a connection's user roster, the knowledge rebuild and the analytics reads; reading and moderating pending comments, revealing a form submission's body; the MCP internals, audit and config tools, a bucket's admin-only signing default; running a manual automation that names no role, or a cron automation on demand.
- The operator console at `/_admin` has its own access tier. A role it admits reads every console page, but each door above still asks for an admin-equivalent role. With a passkey too: **Passkeys for Administrators**.

## Prove it live

`GET /api/admin/roles` as an admin lists `editor` with its level.

## Configuration

<!-- sovrium:options RoleDefinitionSchema -->
