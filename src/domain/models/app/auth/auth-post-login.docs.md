# Post-Login Landing

> Sending each role to its own page after sign-in, declared in the auth block instead of redirects scattered across pages.

Each role declares where it lands after sign-in. `landingPath` is the address that sends a signed-in session to its role's landing.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  scopeTables: [clients]
  defaultRole: customer-admin
  landingPath: /portal
  noAccessPath: /403
  roles:
    - name: engineer
      defaultLanding: /admin
    - name: customer-admin
      defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
      pickerLanding: /portal/select/clients
```

An engineer lands on `/admin`. A customer-admin with one client lands on that client's page, and one with several lands on the picker. Each path is a page you declare:

```yaml
pages:
  - name: portal-landing
    path: /portal
    access: { require: authenticated, redirectTo: /login }
    components: []
  - name: client-detail
    path: /portal/clients/:id
    access: authenticated
    components: []
  - name: client-picker
    path: /portal/select/clients
    access: authenticated
    components: []
  - name: admin-home
    path: /admin
    access: [engineer]
    components: []
```

## The four keys

| Key              | Set on | Does                                                             |
| ---------------- | ------ | ---------------------------------------------------------------- |
| `landingPath`    | `auth` | A signed-in session that opens it is sent to its role's landing  |
| `noAccessPath`   | `auth` | Where a session matching no role goes; default `/403`            |
| `defaultLanding` | a role | That role's landing; may carry one assignment token              |
| `pickerLanding`  | a role | Where a templated landing goes when the user has several records |

All four start with `/`.

Sovrium tries the roles in the order you declare them and uses the first one the user holds. Declare the most specific role first.

:::details When a landing is refused

- A role declares a landing or a picker, but `auth` has no `landingPath`. Add it.
- A role has a `pickerLanding` but no `defaultLanding`. Add the landing.
- A `pickerLanding` sits beside a landing with no assignment token. It could never apply: remove it, or template the landing.

:::

## A landing for a built-in role

List a built-in role under `roles` with only a `defaultLanding` (and a `pickerLanding` for a templated one).

```yaml
auth:
  strategies:
    - type: emailAndPassword
  landingPath: /home
  roles:
    - name: admin
      defaultLanding: /review
    - name: member
      defaultLanding: /my-expenses
```

:::details When a built-in role entry is refused

- A built-in role listed with a `level`, a `dashboardTier` or `canInvite` is refused as a name conflict. Those belong to the engine: keep only `defaultLanding`, `pickerLanding` and `label`.

:::

## Coming back after sign-in

A sign-in page address can carry `callbackURL`, the page to return to: `/login?callbackURL=/consent`. A sign-in form on that page sends the reader there once signed in, ahead of its own `onSuccess`. The OAuth consent screen uses this.

On an auth form, `$query.<name>` reads a parameter of the page's address. A sign-up form opened at `/join?role=logistics` with `onSuccess: { navigate: /welcome?role=$query.role }` lands on `/welcome?role=logistics`.

:::details When `callbackURL` or `$query` is ignored

- A `callbackURL` naming another host, or not a path starting with a single `/`, is ignored.
- A `callbackURL` naming the sign-in page itself, or the page a sign-in still owing its code is sent to (`onTwoFactor.navigate`), is ignored too, so signing in never leads back into signing in.
- An ignored `callbackURL` counts as absent: the page's `redirect` applies, else the form's own destination.
- A parameter the address does not carry reads as an empty string. The value is percent-encoded, so it stays one value.

:::

## Related reading

- **Assignments & Landing Guards**: the `$currentUser.assignments` token and the page that guards `landingPath`.
- **Roles & RBAC**: declaring roles.
