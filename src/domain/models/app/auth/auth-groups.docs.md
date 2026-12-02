# Groups

> A many-to-many layer over roles: a user has one role, and belongs to any number of groups.

A user holds one role and joins any number of groups. Permissions name a group with the `group:` prefix, so a team gets its own access.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: marketing
    - name: finance
      description: Finance team with access to financial data
    - name: project-alpha
      maxMembers: 50 # unlimited when omitted
```

## Group-based permissions

Name a group anywhere a permission takes a role. A field grant opens one column to a group while the rest of the table stays broadly readable.

```yaml
tables:
  - id: 1
    name: Campaigns
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: budget, type: number }
    permissions:
      read: [member, 'group:marketing']
      update: ['group:marketing']
      fields:
        - { field: budget, read: ['group:finance'] } # only finance reads the budget
```

The most permissive grant wins: a user gets what their role grants plus what each of their groups grants. Row-level rules still narrow the rows a group member reaches. Removing someone from a group applies on their next request.

A user outside `finance` cannot read `budget` anywhere: lists, filters, sorts, search, history or the API. A query naming it answers `404`, as for a column that does not exist.

:::details When a group grant admits nobody

- A field's `write` matches roles only. A `group:` entry there admits only admins, and the permission map reports the field as not writable. Name roles in `write`.

:::

## Adding members

Members are added at runtime:

- **In the console**: open an account in the Users directory and choose **Change groups**.
- **From an automation**: the `auth` action's `addToGroup` and `removeFromGroup`. See **Auth Actions**.
- **Over the API**: `PUT /api/admin/users/:userId/groups` with `{ "groups": ["facilitation"] }`.

The `PUT` sets the whole membership. Each change is logged as `user.groups.changed`.

:::details When a membership change is refused or does nothing

- The membership routes and the organisation endpoints under `/api/auth/organization/*` that change anything answer `404` to anyone but an admin. Members can still read groups and their members.
- A group name the config does not declare refuses the whole `PUT` with `400`. Nothing changes.
- The `PUT` also removes groups the account holds that `auth.groups` no longer declares.
- Adding past `maxMembers` is refused.
- Adding an existing member, or removing a non-member, changes nothing.
- The first account to sign up is an ordinary member unless it is an admin.

:::

## What the console calls a group

`label` sets the name the operator console shows, and the admin APIs return it beside `name`. Permissions keep using `name`.

```yaml
auth:
  groups:
    - name: comptabilite
      label: Comptabilité
    - name: site-crew
      label: $t:groups.site # read from languages.translations
```

:::details When a group name is refused

- A name must be lowercase letters, digits and hyphens, starting with a letter.
- A name equal to a built-in or custom role, such as `admin`, is refused. Roles and groups share one namespace.
- A duplicate group name is refused.

:::

## Configuration

<!-- sovrium:options GroupSchema -->

## Related reading

- **Roles & RBAC**: the role each user holds.
- **Auth Actions**: changing membership from an automation.
