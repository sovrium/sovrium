# Email Domains

> Let the people of your email domains join on their own, while sign-up stays closed, with the role you give them.

Use when the person asks: "anyone with our company email can join", "colleagues sign up by themselves", "give everyone at our domain the contributor role".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: contributor, level: 30 }]
  domains: [{ domain: atelier-marceau.example, role: contributor }]
pages:
  - name: new-password
    path: /reset-password/new
    components: [{ type: form, action: { type: auth, method: setNewPassword } }] # required with domains
```

A person with a claimed address signs up without a password. She is emailed a link (the `choosePassword` template) to choose one, which confirms the address and gives the claim's `role`. The sign-up page answers "Check your email" for every address. Existing accounts keep their role. Keeping every account to listed domains is on **Allowed Email Domains**.

## Constraints

- Without a page holding a `setNewPassword` form, the server refuses to start, naming the domain. The link opens the first such page.
- `sovrium validate` refuses an administrator role (`admin`, your top role, an admin-tier role) and a role neither built in nor declared.
- It also refuses a domain written with `@`, a wildcard, a scheme or a path, a public mail domain such as `gmail.com`, and a domain claimed twice.
- Matching is exact on the part after the last `@`, in any letter case. `paris.atelier-marceau.example` needs its own entry, and `atelier-marceau.example.example.net` never matches.
- A verification link alone confirms the address and grants no role, so typing a colleague's address gains nothing.
- With `allowedEmailDomains`, every claimed domain must also be listed there.

## Prove it live

Sign up with `lea@atelier-marceau.example` and no password: the page says "Check your email", and the mailed link sets a password and lands her with the `contributor` role.
