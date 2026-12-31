# Console Overview and Search

> What the console's home page at `/_admin` shows (what needs you, the tiles, the trend), how ⌘K search finds anything, and what a failed read offers.

Use when the person asks: "what needs my attention in the app", "find this client's record from the admin", "a tile shows zero, is it empty", "what does Updates not checked mean", "report a bug from the console".

## Operation

`where_is` finds where something is in the app, and the page that shows it, without opening the console:

```bash
sovrium op where_is --json '{"query": "due date"}'
```

The overview itself has nothing to configure: it reads what the app declares.

## Constraints on the overview

- `/_admin` opens on **Needs you**: failed runs and new submissions since the app started, unset required variables, connections to reconnect, pending invitations and the Access page's findings, each linking to where you deal with it. Below sit KPI tiles and an activity trend over `24h`, `7d` or `30d`.
- **Connections to reconnect** counts connections you must connect by hand: a token nothing can renew that has expired or expires within 7 days, and an OAuth2 connection never authorised. A connection with a refresh token, or using client credentials, is never counted.
- A tile whose source cannot be read shows zero. `GET /api/admin/overview` marks that block `"degraded": true`: treat it as unknown, not empty. A measured block carries no `degraded` key at all.

## Constraints on Sovrium updates

- **Needs you** says when a published security advisory covers the Sovrium you run, or else when a newer release exists, with the command that upgrades this install. The console never upgrades itself. A badge says the same beside the version.
- **Updates not checked** beside the version: the last check failed and nothing was known before it. It never means up to date.
- A known alert or update stays when a later check fails, and its row says the last check failed. An alert goes when a check reads the advisories and none covers your version, or when you run another version.
- No badge: up to date, or no check is made. Which servers check, and how to turn it off: **Checking for Updates**.

## Constraints on finding your way

- The sidebar keeps every group open and marks the current page. A count of failures shows beside its page.
- The account menu holds **My profile**, **My data**, **Open app**, **Keyboard shortcuts**, the colour theme and **Sign out**.
- **⌘K search** jumps to any page, record, submission, run or file. A run is found by its automation's name and its status; to find one by its error, use the box of **Runs**. Typing « report » or « help » offers **Report a problem**.
- With an AI provider configured, the palette's first row, **Ask about this app**, hands your text to the Overview's assistant, unsent. A read-only operator is not offered it.
- A record matches on any of its text fields and reads by its first text value; a translatable field gives its value in the app's default language. Every record is found the moment it is written, however many the table holds.
- A submission reads by its form's title, a file by its own name.

## Constraints on failures

- A failed read shows what failed, its **Request ID** with a copy button, and **Report on GitHub**, which opens a prefilled issue in a new tab. Nothing is sent until you submit it.
- If the report cannot be prepared, **Open a blank issue** opens one with your installation's facts; quote the request ID.
- A failure that is yours to fix (a missing table, an unreachable database, an unset variable) says what to do instead.
- A run stopped on an internal error is badged « Failed · internal error » and offers the report beside Retry, with its **Run ID**.

## Prove it live

```bash
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/overview
```

Each block carries its `total`; one whose source failed also carries `"degraded": true`.
