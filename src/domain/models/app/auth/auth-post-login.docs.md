# Post-Login Landing

> Sending each role to its own page after sign-in, declared in the auth block instead of redirects scattered across pages.

Use when the person asks: "after login, managers go to the dashboard", "send clients straight to their own page", "come back to the page they were on after signing in".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  scopeTables: [clients]
  defaultRole: customer-admin
  landingPath: /portal # a signed-in session opening it goes to its role's landing
  noAccessPath: /403 # a session matching no role; default /403
  roles:
    - { name: engineer, defaultLanding: /admin }
    - name: customer-admin
      defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
      pickerLanding: /portal/select/clients # several records: the picker
    - { name: member, defaultLanding: /my-expenses } # a built-in: landing only
tables: [{ name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }]
pages:
  - {
      name: portal,
      path: /portal,
      access: { require: authenticated, redirectTo: /login },
      components: [],
    }
  - { name: client, path: '/portal/clients/:id', access: authenticated, components: [] }
  - { name: picker, path: /portal/select/clients, access: authenticated, components: [] }
  - { name: admin-home, path: /admin, access: [engineer], components: [] }
  - { name: expenses, path: /my-expenses, access: authenticated, components: [] }
```

An engineer lands on `/admin`. A customer-admin with one client lands on that client's page, and one with several on the picker. Sovrium tries the roles in the order declared and uses the first one the user holds: declare the most specific role first. The token is on **Assignments & Landing Guards**.

## Constraints

- All four paths start with `/`. Each is a page you declare, or one Sovrium draws.
- A role declaring a landing or a picker while `auth` has no `landingPath` is refused. Add it.
- A role with a `pickerLanding` but no `defaultLanding` is refused. Add the landing.
- A `pickerLanding` beside a landing with no assignment token is refused: it could never apply. Remove it, or template the landing.
- In an app with `auth.organizations`, a `landingPath` naming a page of organisations, or `/device` with `deviceAuthorization`, is refused. Name that page as a role's `defaultLanding`.
- In an app without `auth.organizations`, a `landingPath` of `/device` with `deviceAuthorization` makes `sovrium validate` warn: one address cannot be both where a sign-in lands and where the command line is approved. Set another `landingPath`, and name `/device` as a role's `defaultLanding` if she should arrive there.
- A built-in role is listed with only `defaultLanding`, `pickerLanding` and `label`. With a `level`, a `dashboardTier` or `canInvite` it is refused as a name conflict.

## Constraints on coming back after sign-in

- A sign-in page address can carry `callbackURL`, the page to return to: `/login?callbackURL=/consent`. A sign-in form there sends the reader to it once signed in, ahead of its own `onSuccess`. The OAuth consent screen uses this.
- A `callbackURL` naming another host, or not a path starting with a single `/`, is ignored. So is one naming the sign-in page itself, or the page a sign-in still owing its code is sent to (`onTwoFactor.navigate`).
- An ignored `callbackURL` counts as absent: the page's `redirect` applies, else the form's own destination.
- On an auth form, `$query.<name>` reads a parameter of the page's address: a sign-up form at `/join?role=logistics` with `onSuccess: { navigate: /welcome?role=$query.role }` lands on `/welcome?role=logistics`. A missing parameter reads as an empty string; the value is percent-encoded, so it stays one value.

## Prove it live

Sign in as an engineer and open `/portal`: the browser lands on `/admin`.
