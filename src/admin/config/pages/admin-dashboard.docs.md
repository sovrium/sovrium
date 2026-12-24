# Admin Dashboard

> The operator console at `/_admin`: an admin-only data console over records, runs, submissions, accounts, files and analytics, offering only the writes the app's config grants.

Use when the person asks: "where is the admin panel", "how do I sign in to the back office", "turn off the admin console", "can I change the app from the admin".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # without auth there is no admin session to hold
admin: true # the default; false serves no console at all
```

## Constraints

- The console ships inside the binary, version-locked to the release. Its pages and navigation are not yours to change; your `design` paints it: see **Console Customization**.
- It never edits configuration: that stays in your `app.ts` or `app.yaml`. Its only writes are the ones your config grants, such as **New record**, **Import CSV**, editing a row your permissions allow, and **New link**.
- Refused at boot: `admin` as an object, a path or `null`. Write `true` or `false`.
- Refused at startup: a `pages`, `forms` or `redirects` entry at or under `/_admin`, naming both: `admin mount "/_admin" collides with page "reports" (/_admin/reports)`. Move it, or set `admin: false`.
- `SOVRIUM_ADMIN=off` removes the console for one deployment, whatever the config says. That is never an error.
- No console path appears in `/sitemap.xml` or `/api/openapi.json`.
- The console speaks English, or French for an operator who picks **Français** on their profile. It ignores the browser's language; your app keeps its own `languages`.
- Who may open it, and what the read-only tier cannot do: **Who Opens the Console**. Every page and when it appears: **Console Pages**.

## Constraints on signing in

- Sign in at `/_admin/login`. The startup banner prints it under the app's address: `→ Admin console: http://localhost:3000/_admin/login`.
- The banner leaves that row out when the console is off, or when the app declares no `auth` block. Add `auth` to sign in.
- Every other address under `/_admin`, `/_admin` itself included, answers `404` until you hold an admin session. That page carries a **Sign in** link that brings you back where you were. A signed-in member gets **Go to the app** and **Sign out** instead.
- With `auth.twoFactor` on, an administrator who turned it on enters a code on `/_admin/two-factor` after the password. A recovery code also works when `backupCodes` is on.
- The sign-in card and sidebar show your `design.logo` (`srcDark` in dark mode) beside `displayName`, or a monogram of that name.

## Prove it live

```bash
sovrium start app.yaml   # prints "→ Admin console: http://localhost:3000/_admin/login"
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/_admin   # 404 while signed out
```

After signing in at `/_admin/login`, `/_admin` opens on the overview.
