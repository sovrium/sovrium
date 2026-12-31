# Authentication Endpoints

> The sign-in, session, role, API key and connected AI client routes, and which of them a signed-in user or an admin may call.

Use when the person asks: "create an API key from a script", "change a user's role over the API", "unlock a user locked out of two-step sign-in", "list the AI clients connected to my account".

## Operation

No operation ships for this yet: call the route. Authentication is mounted at `/api/auth/*`: email and password, social sign-in, sessions, password reset, email verification, two-factor, magic links, email one-time codes, organizations and admin user management.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/auth/api-key/create \
  -H 'Content-Type: application/json' -d '{"name":"nightly-import"}'
```

## Constraints on user and role routes

- A signed-in user updates their own name with `POST /api/auth/update-user`, or clears their avatar with `image: null`. A body carrying `role` is refused with `400`; roles change only through the admin route.
- Password sign-in, sign-up and password change answer `400` to a name they do not know, and say which: `rememberMe` is taken, `remember` is not. Nothing is made or changed.
- `POST /api/auth/session/refresh`: refresh the active session.
- `PATCH /api/auth/admin/users/{id}`: change a user's role (admin only). The change applies on that user's next request; nobody is signed out. An unknown id answers `404`.
- `POST /api/auth/two-factor/unlock`: clear an account's two-step sign-in lock (admin only).
- `GET /api/auth/organization/list-teams`: teams in an organization. `POST /api/auth/organization/add-team-member`: add a member to a team.

## Constraints on API keys

- With `auth.apiKeys` on, a signed-in user manages their own keys; without it these routes answer `404`.
- `POST /api/auth/api-key/create`: mint a key; the value is returned once. `GET /api/auth/api-key/list`: the caller's own keys. `GET /api/auth/api-key/get`: one of them by id. `POST /api/auth/api-key/delete`: revoke a key.
- A create or an update holding a name the route does not know answers `400` and says which.

## Constraints on connected AI clients

- `GET /api/account/connected-apps`: the caller's connected clients, newest first. `PATCH /api/account/connected-apps/{id}`: change what one may do; a name it does not know answers `400`. `DELETE /api/account/connected-apps/{id}`: end one; its tokens stop working at once. Another user's connection answers `404`, as an unknown id does.
- `GET /api/admin/mcp/clients`: every connected client, one row per account and client. `POST /api/admin/mcp/clients/{id}/disconnect`: end one for its owner; its tokens stop working at once. Any other caller than an admin, and an id naming no standing connection, gets `404`. Each disconnect is written to the audit log.

## Prove it live

Create a key, then `curl -H "x-api-key: <key>" http://localhost:3000/api/tables` answers as its owner; after `POST /api/auth/api-key/delete` the same request answers `401`.
