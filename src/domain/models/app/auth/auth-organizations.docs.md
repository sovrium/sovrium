# Organizations

> One app serves several customer companies: each customer is an organisation, and a person may belong to several of them.

Use when the person asks: "several client companies use this same app", "Léa works for two of our customers", "give every client its own space".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  allowSignUp: true
  organizations:
    creation: sign-up # or staff (default), or members
    table: customers # one record describes each organisation
tables:
  - name: customers
    fields:
      - { id: 1, name: legal_name, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
    permissions:
      read: [admin, 'organization:member']
      update: [admin, 'organization:owner']
      fields: [{ field: status, read: [admin, 'organization:member'], write: [admin] }]
```

`organizations: {}` takes every default. Without it the app serves none.

A person is `owner` or `member` in each organisation, apart from her role in the app: an owner of an organisation is no administrator of the app, and an administrator belongs to an organisation only if she joined it.

## The routes

- `GET /api/organizations`: the ones she belongs to, the `active` one, and `canCreate`.
- `POST /api/organizations`: open one (**Opening an Organization**).
- `PATCH /api/organizations/<id>` with `{ "name": "…" }`: rename it, its owner only.
- `POST /api/organizations/active` with `{ "organization": "<id>" }`: choose the one she works in.
- `GET /api/admin/organizations?status=&search=&sort=&order=&limit=&offset=`: every one, for administrators, read-only ones too; `status` is `open`, `closed` or `erased`. `sort` is `nameLabel` (the default), `createdAt` or `closedAt`, and `order` is `asc` or `desc`; in both directions the erased ones come last by name, and the open ones last by closing date. `limit` is 1 to 100, 50 when left out; `page`, from 1, stands in for `offset`.
- `GET /api/admin/organizations/<id>`: one, closed or erased ones too, with the `record` describing it (`table`, `id`, `title`), null for one who may not read it.

Its owner invites others (**Organization Members**) and closes it (**Closing an Organization**). Sovrium draws the pages to choose and to open one (**Organization Pages**). A menu to change organisation: **Organization Switcher**. Your own page: **Drawing Your Own Organization Page**.

## Constraints

- An organisation she does not belong to answers `404`, as one that does not exist, and so does an act her role does not allow. Choosing one that closed while she belonged to it adds `"reason": "closed"`.
- Choosing an organisation grants nothing. Her membership is read on every request: once it ends, the organisation is gone from her next request, on every device.
- Once she leaves the one she works in, is removed, or it closes, she works in none until she chooses another.
- Signing in again keeps the one she chose, or starts in the first one she joined if that one is over.
- What a page sends after she chose another organisation in another tab saves nothing (**Drawing Your Own Organization Page**).
- An API key or a connected client manages no organisation: listing, opening, renaming or choosing one with it answers `404`.
- The paths under `/api/auth/organization/` answer `404` to everyone. Set a person's groups with `PUT /api/admin/users/:userId/groups`; groups stay the app's, given by an administrator.

## Prove it live

Signed in as the owner of one, `GET /api/organizations` lists it with `"role": "owner"` and names it in `active`. Signed in as somebody else, `PATCH /api/organizations/<id>` answers `404`.

## Configuration

<!-- sovrium:options AuthOrganizationsSchema -->
