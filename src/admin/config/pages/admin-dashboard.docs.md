# Admin Dashboard

> The operator console at `/_admin`: an admin-only data console over records, runs, submissions, accounts, files and analytics, offering only the writes the app's config grants, plus the read API behind it.

Every Sovrium app serves an operator console at `/_admin`. You inspect records, automation runs, form submissions, accounts, files and analytics there. You never edit configuration: that stays in your `app.ts` or `app.yaml`.

```yaml
admin: false # serve no console; omit the key, or write true, to serve it
```

The console ships inside the binary, version-locked to the release. Its only writes are the ones your config grants, such as **New record**, **Import CSV**, editing a row your permissions allow, and **New link**. Your `design` paints it; its pages and navigation are not yours to change. See **Console Customization**.

:::details When `admin` or a route under `/_admin` is refused

- `admin` must be `true` or `false`. An object, a path or `null` is refused at boot.
- A `pages`, `forms` or `redirects` entry at or under `/_admin` is refused at startup, naming both: `admin mount "/_admin" collides with page "reports" (/_admin/reports)`. Move it, or set `admin: false`.
- `SOVRIUM_ADMIN=off` removes the console for one deployment, whatever the config says. That is never an error.

No console path appears in `/sitemap.xml` or `/api/openapi.json`.

:::

## Who can open it

The console and its `/api/admin/*` routes admit these roles:

- the built-in `admin`;
- `admin-editor` and `admin-viewer`;
- a role your config gives a `dashboardTier`;
- your app's top custom role, at level 80 or above;
- the legacy `operator` alias, unless your config declares a role of that name.

Everyone else, signed in or not, gets a `404`, never a `401` or `403`. See **Security Hardening**.

Every admitted role reads every console page, the users list included. Some features need an admin-equivalent role (the built-in `admin` or your top role): the analytics figures, moderating comments, access assignments, a connection's user roster, rebuilding the knowledge base, the MCP admin tools, revealing a submission's body and administering accounts. See **Roles & RBAC**.

:::details What the viewer tier cannot do

`admin-viewer`, a role mapped to it and `operator` cannot retry, pause or resume runs, edit links, manage shares or connections, or clear the image cache. Those routes answer them as they answer a stranger.

They can still upload a file to a bucket. Any console upload follows the bucket's `maxFileSize` and `allowedMimeTypes` (`413` too large, `400` wrong type). A bucket with no size cap takes files up to 10 MB from the console. An upload answered `504` keeps no file. Only a cut that lands while the file is being recorded may keep it, so look in the bucket before you send it again.

:::

The console speaks English, or French for an operator who picks **Français** on their profile. It ignores the browser's language, and your app keeps its own `languages`.

## Signing in

Sign in at `/_admin/login`. The startup banner prints the address:

```text
→ http://localhost:3000
→ Admin console: http://localhost:3000/_admin/login
```

Every other address under `/_admin`, `/_admin` itself included, answers `404` until you hold an admin session. That page carries a **Sign in** link that brings you back where you were. A signed-in member gets **Go to the app** and **Sign out** instead.

When `auth.twoFactor` is on, an administrator who turned it on enters a code on `/_admin/two-factor` after the password. A recovery code also works when `backupCodes` is on.

The sign-in card and sidebar show your `design.logo` (`srcDark` in dark mode) beside `displayName`, or a monogram of that name.

![The /_admin/login sign-in page: a "Sign in to the console" card with email and password fields](/docs/screenshots/admin/login.avif)

:::details When the banner prints no console address

The row is left out when the console is off, or when the app declares no `auth` block, since there is no admin session to hold. Add `auth` to sign in.

:::

## The overview

`/_admin` opens on **Needs you**: failed runs and new submissions since the app started, unset required variables, connections to reconnect, pending invitations and the Access page's findings, each linking to where you deal with it. Below sit KPI tiles and an activity trend over `24h`, `7d` or `30d`.

![The /_admin overview: the console shell with its grouped sidebar, and KPI tiles for records, submissions, automation runs, users, storage, and connections](/docs/screenshots/admin/overview.avif)

**Connections to reconnect** counts connections you must connect by hand: a token nothing can renew that has expired or expires within 7 days, and an OAuth2 connection never authorised. A connection with a refresh token, or using client credentials, is never counted.

A tile whose source cannot be read shows zero. `GET /api/admin/overview` marks it `"degraded": true`, so treat it as unknown, not empty:

```json
{
  "records": { "total": 1284 },
  "submissions": { "total": 0, "degraded": true },
  "users": { "total": 12 }
}
```

A measured block carries no `degraded` key at all.

## Finding your way

Every page is listed in **Console Pages**, with the declaration that makes it appear.

- The sidebar keeps every group open and marks the current page. A count of failures shows beside its page.
- The account menu holds **My profile**, **My data**, **Open app**, **Keyboard shortcuts**, the colour theme and **Sign out**.
- **⌘K search** jumps to any page, record, submission, run or file from anywhere. Typing « report » or « help » offers **Report a problem**.

With an AI provider configured, the palette's first row, **Ask about this app**, hands your text to the Overview's assistant, unsent. A read-only operator is not offered it.

![The ⌘K command palette open over the console: a "Search all your data" input](/docs/screenshots/admin/search.avif)

:::details How a search result is titled

- A record reads by its first text value. A translatable field gives its value in the app's default language.
- A submission reads by its form's title, a file by its own name.

:::

## When something fails

A failed read shows what failed, its **Request ID** with a copy button, and **Report on GitHub**, which opens a prefilled issue in a new tab. Nothing is sent until you submit it. If the report cannot be prepared, **Open a blank issue** opens one with your installation's facts; quote the request ID.

A failure that is yours to fix (a missing table, an unreachable database, an unset variable) says what to do instead. A run stopped on an internal error is badged « Failed · internal error » and offers the report beside Retry, with its **Run ID**.

## Your profile

- **Language** saves English or French on your account at once, even if your app declares neither.
- **Two-step verification**, when `auth.twoFactor` is on: confirm your password, scan the QR code, type the first code, then save the recovery codes, shown once.
- **Notifications** holds **Automation alerts** (failures, timeouts, restarts, pauses and the hourly summary) and **Weekly summary**. Both start on and save as you flip them.

Only admin-tier accounts receive these emails, and every one links back here. The weekly summary goes out Mondays at 08:00 in the operator timezone, with counts and names only, never a record value or an email. Instance-wide settings are `SOVRIUM_NOTIFY_TO`, `SOVRIUM_NOTIFY_AUTOMATIONS`, `SOVRIUM_NOTIFY_DIGEST` and `SOVRIUM_NOTIFY_DIGEST_CRON`. See **Operator Notifications**.

## Related reading

- **Console Pages**: every page the console serves, and when it appears.
- **Admin Read API**: the `/api/admin/*` endpoints behind every console page.
- **Console Customization**: how your `design` paints the console, what it never touches, and the floor you cannot remove.
- **Design System Console**: the design-system section and its revocable share link.
- **User Management**: the mutating admin operations the dashboard reflects.
- **Activity Monitoring**: the audit-log stream every admin call writes to.
- **Analytics**: the traffic-analytics read surface.
- **Security Hardening**: RBAC, 404-not-403, rate limiting.
