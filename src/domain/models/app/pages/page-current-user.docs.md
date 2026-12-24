# The Signed-In Person on a Page

> Show only the signed-in person's records with `$currentUser`, and greet her by name with `$session` without caching one reader's identity for the next.

Use when the person asks: "each salesperson sees only their own projects", "say hello with the person's name", "show my assigned clients", "show the role of who is signed in".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
pages:
  - name: my-projects
    path: /projects
    components:
      - { type: text, element: h1, content: 'Welcome[, $session.name]' } # Welcome, Alice Johnson; or just Welcome
      - type: table
        dataSource:
          table: projects
          filter: [{ field: id, operator: in, value: $currentUser.assignments.projects }]
```

## Constraints

- `$currentUser` resolves per request, on the server, never cached across people.
- `$currentUser.id`, `.email`, `.role`: the signed-in person's id, email and role name. `$currentUser.isUnrestricted`: `true` for a global admin.
- `$currentUser.assignments.<table>`: the record ids assigned to her in that table; pair it with `in`. `.assignments.<table>.<role>`: the same, under that role only. `$currentUser.activeAssignment`: the tenant switcher's active scope, or nothing.
- A page whose filter names `$currentUser` answers `401` to a visitor who is not signed in, apart from the `access` gate. A sidebar section in the same case is dropped silently.
- A filter on `.email` matches nothing for a person with no email.
- `$session.<field>` (`email`, `name`, `role`, `roleLabel`, `id`) is filled in the browser after the page is served, so a cached page never carries one reader's identity to the next.
- `roleLabel` is the role as the app names it, in the reader's language.
- Brackets around a `$session` token and its punctuation drop both when the value is empty. Brackets with no `$session` token inside (`Status [draft]`) print as written. Segments do not nest.

## Prove it live

Signed in as Alice, `/projects` reads "Welcome, Alice Johnson" and lists only the projects assigned to her; signed out, it answers `401`.
