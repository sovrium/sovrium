# Email Domains

> Let the people of your email domains join on their own, and keep every account of the app to the domains you list.

`domains` lets people with your company's addresses sign up while sign-up stays closed. Each entry claims a domain and gives its people a role.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: contributor
      level: 30
  domains:
    - domain: atelier-marceau.fr
      role: contributor
pages:
  - name: new-password
    path: /reset-password/new
    components:
      - type: form
        action: { type: auth, method: setNewPassword } # required with domains
```

## Claimed domains

A person with a claimed address signs up without a password. She is emailed a link (the `choosePassword` template) to choose one, which confirms the address and gives the claim's `role`.

The sign-up page answers "Check your email" for every address. Existing accounts keep their role.

:::details When a domain claim is refused

- Without a page holding a `setNewPassword` form, the server refuses to start, naming the domain. The link opens the first such page.
- `sovrium validate` refuses an administrator role (`admin`, your top role, an admin-tier role) and a role neither built in nor declared.
- It also refuses a domain written with `@`, a wildcard, a scheme or a path, a public mail domain such as `gmail.com`, and a domain claimed twice.
- Matching is exact on the part after the last `@`, in any letter case. `paris.atelier-marceau.fr` needs its own entry, and `atelier-marceau.fr.example.net` never matches.
- A verification link alone confirms the address and grants no role, so typing a colleague's address gains nothing.

:::

## Allowed email domains

`allowedEmailDomains` keeps every account to the domains you list, whatever `allowSignUp` says. Nobody is exempt, administrators included.

```yaml
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
  allowedEmailDomains: [atelier-marceau.fr, marceau-studio.com]
```

An address counts only once its owner proves it: a verification link, a mailed link or code, or a provider that asserts it verified. The list therefore turns on `requireEmailVerification`.

:::details What the list refuses

- No account is made for another domain, by any sign-in method. An admin's account creation or invitation to such an address answers `400`.
- No session opens for an account outside the list, made before it or not. Its password reads as wrong, its links are not sent, and an admin cannot impersonate it.
- An account whose address was never proved holds no credential until its owner proves it.
- Changing an account's email to another domain answers `400`, for the person and for an admin.
- Issued credentials stop at the next request: sessions, API keys, OAuth tokens (including refresh and introspection), realtime connections and approval links.
- An OpenID Connect or SAML provider vouching for an address outside its own `domains` makes no account.
- A bootstrap admin (`AUTH_ADMIN_EMAIL`) outside the list stops the server at start. An admin shut out is let back in by whoever edits the config.

:::

:::details When `allowedEmailDomains` is refused

- Every claimed domain must also be listed.
- An empty list, an entry with `@`, a wildcard, a scheme or a path, and a duplicate are refused.
- `requireEmailVerification: false` beside the list is refused, naming both keys.
- With the list, a single sign-on provider with no `domains`, or with a domain the list does not name, is refused.
- A domain with a character outside ASCII is refused; write its `xn--` form (`crème-reliure.fr` is `xn--crme-reliure-ydb.fr`). An address whose domain is not ASCII is outside every list.
- A public mail domain may be listed: the list restricts and grants nothing.

:::
