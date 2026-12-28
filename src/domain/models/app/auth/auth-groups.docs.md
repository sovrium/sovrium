# Groups

> A many-to-many layer over roles: a user has one role, and belongs to any number of groups that add access.

Use when the person asks: "only the finance team sees the budget", "create a marketing team", "add Léa to the finance group".

## Operation

No operation ships for this yet: edit the config below. (`set_access` names roles only.)

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  groups:
    - { name: marketing }
    - { name: finance, description: Finance team with access to financial data, label: Finance }
    - { name: project-alpha, maxMembers: 50 } # unlimited when omitted
tables:
  - name: campaigns
    fields:
      [
        { id: 1, name: title, type: single-line-text, required: true },
        { id: 2, name: budget, type: number },
      ]
    permissions:
      read: [member, 'group:marketing']
      update: ['group:marketing']
      fields: [{ field: budget, read: ['group:finance'] }] # only finance reads the budget
```

Name a group with the `group:` prefix anywhere a permission takes a role. The most permissive grant wins: a user gets what her role grants plus what each of her groups grants. Row-level rules still narrow the rows a group member reaches. `label` (a text or a `$t:` key) is what the console shows and the admin APIs return beside `name`; permissions keep using `name`.

Members are added at runtime: in the console (an account in the Users directory, **Change groups**), from an automation (the `auth` action's `addToGroup` and `removeFromGroup`, on **Auth Actions**), or with `PUT /api/admin/users/:userId/groups` and `{ "groups": ["facilitation"] }`, which sets the whole membership. Each change is logged as `user.groups.changed`.

## Constraints

- A user outside `finance` cannot read `budget` anywhere: lists, filters, sorts, search, history or the API. A query naming it answers `404`, as for a column that does not exist.
- A field's `write` matches roles only. A `group:` entry there admits only admins, and the permission map reports the field as not writable. Name roles in `write`.
- A name must be lowercase letters, digits and hyphens, starting with a letter. A name equal to a built-in or custom role, such as `admin`, is refused: roles and groups share one namespace. A duplicate group name is refused.
- Removing someone from a group applies on her next request.

## Constraints on membership changes

- The membership routes and the organisation endpoints under `/api/auth/organization/*` that change anything answer `404` to anyone but an admin. Members can still read the groups, and the members of a group they are in. In an app declaring `auth.organizations` they answer `404` to everyone: use the `PUT`.
- Members get `404` on the member list, the full organisation, the invitation list and another member's role or groups. Their own role and the groups stay readable.
- A group name the config does not declare refuses the whole `PUT` with `400`. Nothing changes.
- The `PUT` also removes groups the account holds that `auth.groups` no longer declares.
- Adding past `maxMembers` is refused. Adding an existing member, or removing a non-member, changes nothing.
- The first account to sign up is an ordinary member unless it is an admin.

## Prove it live

As a member outside `finance`, records of `campaigns` come back without `budget`; after `PUT /api/admin/users/:userId/groups` with `["finance"]`, her next request carries it.

## Configuration

<!-- sovrium:options GroupSchema -->
