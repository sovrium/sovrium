# User Attributes

> Values each account may hold, such as a region, set by an admin and read by row rules and filters.

Use when the person asks: "each salesperson only sees their region's tickets", "tag users with a department", "filter by the user's team".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  attributes:
    - { name: region, type: single-select, options: [north, south] } # or single-line-text, number, boolean
tables:
  - name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: region, type: single-select, options: [north, south] }
    permissions: { read: authenticated }
    rowLevelPermissions:
      read: { when: { field: region, operator: eq, value: $currentUser.attributes.region } }
```

A row rule or a filter reads a value as `$currentUser.attributes.<name>`. Only an admin sets values, with `POST /api/auth/admin/set-user-attributes` and `{ userId, attributes }`; `null` clears one. The person cannot set her own, and neither can a sign-on provider.

## Constraints

- A value of the wrong type, outside the options, or for an undeclared attribute answers `400` naming it. Nothing changes.
- Any other signed-in caller is answered `404`.
- The session answer carries the values under `user.attributes`.
- An account with no value is admitted to no row by a rule comparing with it, under `eq`, `neq`, `in` and `contains`.
- `sovrium validate` refuses an attribute declared twice, a name that is not a lowercase identifier, a `single-select` without `options`, and a rule or filter naming an undeclared attribute.
- A change applies on the next request and closes the account's realtime connections. It is logged as `user.attributes.changed`, naming the attributes, never the values. Export carries the values and erasure removes them.

## Prove it live

Set `region: north` on one member: signed in as her, `GET /api/tables/tickets/records` lists only north tickets.
