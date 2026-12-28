# Accounts Read API

> Read the app's accounts over HTTP: the users list and its filters, one person's data export, and the users overview counting accounts per role.

Use when the person asks: "how many people have each role", "list the banned accounts", "export everything we hold on this person", "who can open the admin".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/users?role=member&status=active'
```

## Constraints on the users list

- `GET /api/admin/users` gives each account `createdAt`, `lastSignInAt` (`null` if never), `activeSessionCount`, `twoFactorEnabled` and `signInMethods` (`credential` for email and password). It never returns a token, an address or a browser string.
- `?role=member` keeps accounts holding exactly that role; a role nobody holds answers an empty list.
- `?status=banned` or `?status=active`; `?consoleAccess=yes` or `no`, by whether the role opens the console. Any other value of either answers `400`.
- `?format=csv` honours all three filters.
- Your own row carries `self: true` and a `selfLabel` ("You"): read `self` to hide a Ban or Delete the server would refuse. `GET /api/admin/roles` gives each role a `consoleAccess` flag.

## Constraints on one person's export

- `GET /api/admin/users/:userId/export` gives the body of that person's own `GET /api/account/export`, plus the fields her read rules withhold from her and, in an app serving customer organisations, the records she wrote in the ones she left or that closed. Write-only values and rows others authored are left out.
- Each export logs `user.data.exported`.
- It answers `404` to the read-only console tier, to anyone else, and for an account that does not exist.

## Constraints on the users overview

- `GET /api/admin/users/overview` counts accounts. `totals.roles` lists every role your app can assign, sorted by name, including roles nobody holds (`0`).
- `totals.without_role` counts accounts whose role is empty or no longer declared; they are granted nothing. The two add up to `totals.users`.
- An invitation not yet accepted counts only in `totals.invited`, never in `users`, the role counts or the signups series.
- The MCP tool `{app}_admin_users_overview` answers the same body.
- From 0.30.0 or earlier: `totals.by_role` is removed. Read `totals.roles`, `totals.without_role` and `totals.invited`; `totals.users` drops by the number of pending invitations.

## Prove it live

`curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/users/overview` answers `totals.roles` with one count per declared role, and their sum plus `totals.without_role` equals `totals.users`.
