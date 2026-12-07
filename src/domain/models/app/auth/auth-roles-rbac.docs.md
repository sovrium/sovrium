# Roles & RBAC

> One role per user, arranged in a numeric hierarchy: the three built-ins, custom roles layered on top, and how the first admin comes to exist.

Every signed-in user has exactly one role. Roles are ordered by level, and each table's permissions name the roles allowed for each operation.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: member # what a new account receives
  roles:
    - name: editor
      description: Can edit content
      level: 30 # between viewer (10) and member (40)
```

## The built-in roles

Every app with auth has three roles you cannot redefine.

| Role     | Level | Access                                                   |
| -------- | ----- | -------------------------------------------------------- |
| `admin`  | 80    | Full: users, roles, settings, and every table permission |
| `member` | 40    | Standard access                                          |
| `viewer` | 10    | Read-only                                                |

A role with no entry in a table's permissions has no access to that table. When a role and a group both grant something, the user gets both.

## Custom roles

Declare a role with a name and a level. A higher level is more privileged.

```yaml
auth:
  roles:
    - name: editor
      level: 30
    - name: moderator
      level: 50
    - name: accounting-read
      label: Accounting (read only) # what the operator console shows
      level: 15
    - name: viewer
      label: $t:roles.viewer # a built-in listed only to rename it
```

`description` and `label` are returned by `GET /api/admin/roles`, so the console can explain a role before granting it. Permissions always use `name`, so a label can change at any time.

:::details When a role is refused

- A name must be lowercase letters, digits and hyphens, starting with a letter.
- A duplicate name, a built-in name, or a group's name is refused. Roles and groups share one namespace.
- A built-in listed with a `level`, a `dashboardTier` or `canInvite` is refused. List it with a `label` or a landing only.
- A `defaultRole` that is not built-in or declared is refused at startup. `operator`, `admin-editor` and `admin-viewer` are never accepted.

:::

## Admin-equivalent roles

**The built-in `admin` and the app's highest role are admin-equivalent.** The highest role is the top custom role when its level is 80 or more. A `director` at level 90 is a second admin-equivalent role and does not demote `admin`.

An admin-equivalent role opens every admin-only door. Every other role is exactly as restricted as its grants say.

:::details Which doors ask for an admin-equivalent role

- Outranking a table's grants (and a bucket's, a view's, an agent's `trigger`), and bypassing row-level rules and field read grants.
- Permanent delete and purge, webhook management, the `user_access` routes, a connection's user roster, the knowledge rebuild and the analytics reads.
- Reading and moderating pending comments, and revealing a form submission's body.
- The MCP internals, audit and config tools, and a bucket's admin-only signing default.
- Running a manual automation that names no role, or a cron automation on demand.
- The operator console at `/_admin` has its own access tier. A role it admits reads every console page, but each door above still asks for an admin-equivalent role.

:::

## The first admin

Signing up never makes anyone an admin: every sign-up receives `defaultRole`. Create the first admin with environment variables applied at boot, the admin-create CLI command, or the one-time bootstrap token printed at first start.

An admin then creates users (even with sign-up off), invites, changes roles, impersonates for support, and bans.

:::details What the admin surface refuses

- A role change that would remove the last admin able to sign in.
- Impersonating another admin.
- Both admin-equivalent roles count as admins for these checks.

:::

## Values on the account

`attributes` declares values each account may hold, such as a region. A row rule or a filter reads them as `$currentUser.attributes.<name>`.

```yaml
auth:
  attributes:
    - name: region
      type: single-select # or single-line-text, number, boolean
      options: [north, south]
tables:
  - id: 1
    name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: region, type: single-select, options: [north, south] }
    permissions: { read: authenticated }
    rowLevelPermissions:
      read:
        when: { field: region, operator: eq, value: $currentUser.attributes.region }
```

Only an admin sets them, with `POST /api/auth/admin/set-user-attributes` and `{ userId, attributes }`. `null` clears one. The person cannot set her own, and neither can a sign-on provider.

:::details When an attribute is refused or admits nothing

- A value of the wrong type, outside the options, or for an undeclared attribute answers `400` naming it. Nothing changes.
- Any other signed-in caller is answered `404`.
- The session answer carries the values under `user.attributes`.
- An account with no value is admitted to no row by a rule comparing with it, under `eq`, `neq`, `in` and `contains`.
- `sovrium validate` refuses an attribute declared twice, a name that is not a lowercase identifier, a `single-select` without `options`, and a rule or filter naming an undeclared attribute.
- A change applies on the next request and closes the account's realtime connections. It is logged as `user.attributes.changed`, naming the attributes, never the values. Export carries the values and erasure removes them.

:::

## Limiting where a role works from

`networkAccess` lets some roles use some surfaces only from listed networks. `surfaces` takes `app` (pages and forms), `api` (the HTTP API and MCP) and `console`; leave it out for all three.

```yaml
auth:
  networkAccess:
    - roles: [admin] # leave out for every signed-in account
      surfaces: [console, api]
      allow: [203.0.113.0/24, 2001:db8:42::/48]
```

From any other address, the account's session, API key or OAuth token is ignored. The request is answered as if it carried no credential, so a stolen credential reveals nothing.

:::details How the network rules are applied

- Every rule naming the account's role and the surface applies. The address must fall in one of their `allow` lists.
- Where the rules leave an address no surface at all, every sign-in method fails as it would for any other reason, and a warning is logged with the account and the address.
- When you stream security events, each ignored session, API key or OAuth token is one `auth.network.refused` event, with the account, the address and the surface. The credential itself is never in it.
- A realtime connection is checked when it opens. An approval email's decision link is checked for its approver, on `api`, and answers `404` from outside.
- The client address is the connecting one, or the one a declared proxy wrote: `X-Forwarded-For` up to `TRUSTED_PROXY_HOPS`, or the header `TRUSTED_CLIENT_IP_HEADER` names. Set one of them behind a proxy.
- `sovrium validate` refuses a bad address or range (host bits set, as in `203.0.113.7/24`, included), an empty list, an unknown surface and an undeclared role.
- To keep the console on one network for everyone, set `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`. It applies beside these rules.
- Claude on the web, the desktop app and mobile call the MCP endpoint from Anthropic's servers. A rule on `api` refuses every call they make, although sign-in works. Add the addresses Anthropic publishes for its servers to the rule, or use Claude Code from an allowed network.
- A locked-out admin gets back in only by editing the config or the environment.

:::

## Configuration

<!-- sovrium:options RoleDefinitionSchema -->

## Related reading

- **Groups**: membership that adds to a role.
- **Post-Login Landing**: sending each role to its own page.
