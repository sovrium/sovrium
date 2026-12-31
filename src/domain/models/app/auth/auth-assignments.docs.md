# Assignments & Landing Guards

> The token that resolves which records a user may reach, and the page that stops an anonymous visitor before the landing resolver runs.

Use when the person asks: "each client only sees their own company", "open the client's page right after login", "list the projects this person is assigned to".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  scopeTables: [clients]
  landingPath: /portal
  roles:
    - name: customer-admin
      level: 20
      defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
      pickerLanding: /portal/select/clients
tables: [{ name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }]
pages:
  - {
      name: portal,
      path: /portal,
      access: { require: authenticated, redirectTo: /login },
      components: [],
    } # guards landingPath
  - name: client-picker
    path: /portal/select/clients
    access: authenticated
    components:
      - type: list
        dataSource:
          {
            table: clients,
            filter: [{ field: id, operator: in, value: $currentUser.assignments.clients }],
          }
        children: [{ type: text, content: $record.name }]
```

`$currentUser.assignments.<table>` is the list of record ids a user holds a grant for, on a table listed in `scopeTables`. Index it (`[0]`) in a landing to open the first record; without an index it is the full id list, for a picker. Name a role to keep only its grants: `$currentUser.assignments.clients.customer-admin`; the structured form takes `role` beside `tableSlug`. Making grants is on **Access Grants**.

## Constraints

- Sovrium resolves the filter on the server from the session, so a user cannot widen it by editing a request.
- A landing with two tokens, or a picker landing with one, is refused at load. Keep one token, on `defaultLanding`.
- A role no grant is made under resolves to no records.
- In a row rule, a role that `auth.roles` does not declare is refused at load. Declare it.
- Declare a page at the `landingPath` address whose access sends an anonymous visitor to sign in; a signed-in visitor never sees it. Without this page, an anonymous visitor is unguarded at that address.

## Prove it live

Grant one client to a customer-admin, sign in as her: the browser lands on `/portal/clients/<that id>`; with two grants it lands on the picker listing both.
