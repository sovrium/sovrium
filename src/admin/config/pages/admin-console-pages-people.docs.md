# Console Pages for People and Access

> The console pages for accounts, invitations, who can reach what, and the sign-in, recovery and error pages under `/_admin`.

Use when the person asks: "see everyone who has an account", "ban this user", "who can see our client data", "I forgot my admin password".

## Operation

No operation ships for this yet: edit the config below. The Access page appears once the app has sign-in and something to protect.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - id: 1
    name: clients # with auth, adds Access
    fields:
      - { id: 1, name: name, type: single-line-text }
```

## Constraints on accounts and access

- `/_admin/users`, always shown: every account with its last activity and status (Active, Banned, Not yet claimed), filtered by role and status, **Download a copy**, an **Actions** menu per row, and invitations on a second tab.
- `/_admin/users/:id`: role, groups, sessions, two-factor, sign-in methods; for an administrator, its grants, **Export data**, ban and delete. Never on your own account.
- `/_admin/organisation` (Access), with `auth` and at least one of `tables`, `forms`, `buckets`: who reaches what, with findings listed and marked on the Map.
- A finding an accepted decision accepts (`decisions[].accepts`) is listed apart, links to that decision, and is not counted.
- The account changes these pages reflect (invite, ban, delete, change a role): **User Management**.

## Constraints on your own pages

- `/_admin/profile`: your account and the operator emails you receive. `/_admin/gdpr`: your own data export and account erasure.
- `/_admin/login`: the sign-in card, and its code step at `/_admin/two-factor`.
- `/_admin/forgot-password`: request a recovery mail. Without outgoing mail, it says who can reset the password.
- `/_admin/reset-password`: set a new password from a recovery link.
- `/_admin/accept-invitation`: an invited operator sets a password and joins.
- `/_admin/404`: shown to a signed-in operator on an address no page answers.
- `/_admin/500`: shown when a console page fails to draw, with the request ID, Reload and the report.

## Prove it live

```bash
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/organisation/graph
```

Its `nodes` include the `clients` table, and `/_admin/organisation` draws it on the Map.
