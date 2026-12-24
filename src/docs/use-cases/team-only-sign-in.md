# Team-only sign-in

> Only people the owner adds can use the app: no public sign-up, and every page asks to sign in.

Use when the person asks: "only my team should be able to use the app", "nobody can sign up by themselves", "make the app private".

## What it means

Sign-in comes from the `auth` block. `allowSignUp: false` (the default) means accounts come only from an admin. `access` on each page sends a signed-out visitor to the sign-in page, and table `permissions` keep the data closed to visitors.

## Config

```yaml
auth:
  allowSignUp: false
  defaultRole: member
  strategies: [{ type: emailAndPassword, minPasswordLength: 12 }]
tables:
  - name: notes
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: home
    path: /
    access: { require: authenticated, redirectTo: /login } # /login is the built-in sign-in page
    components:
      - { type: text, element: h1, content: Team notes }
      - { type: table, dataSource: { table: notes } }
```

## Engine features

- **Email & Password**: the strategy and its password length.
- **Registration Control**: `allowSignUp` and `defaultRole`.
- **Layouts, Sidebars & Access**: page `access` and `redirectTo`.
- **Admin & Maintenance**: `sovrium admin create` adds an admin account.

## Prove it live

`sovrium validate` passes. Signed out, `/` redirects to `/login`, which offers no sign-up. The operator sets `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` for the first admin, who then signs in and sees the page.

## When they say it's wrong

- "Add Marie to the team": an admin invites her from the console's Users page.
- "Let clients sign up": `allowSignUp: true`, with `defaultRole` set to a role that reads only what clients may read.
