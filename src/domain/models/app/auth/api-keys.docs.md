# API Keys

> A credential a script can hold: minted by a signed-in user, presented in one header, and carrying that user's role live.

An API key lets a script, a CI job or a service call your app as the user who minted it. Keys are off until you turn them on.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
```

Without `apiKeys`, the key endpoints answer `404` and an `x-api-key` header is ignored.

## Calling the API with a key

Send the key in the `x-api-key` header.

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" \
  http://localhost:3000/api/tables/notes/records
```

**`Authorization: Bearer` authenticates nothing.** A key sent as a bearer token answers `401`.

## Minting, listing and revoking

A signed-in user manages their own keys, and nobody else's.

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create \
  -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{ "name": "CI deploy", "expiresIn": 2592000 }'
```

| Method | Path                       | Body or query             | Does                                         |
| ------ | -------------------------- | ------------------------- | -------------------------------------------- |
| `POST` | `/api/auth/api-key/create` | `{ "name": "CI deploy" }` | Mints a key; the answer shows its value once |
| `GET`  | `/api/auth/api-key/list`   | `?includeRevoked=true`    | Lists the caller's keys, without values      |
| `GET`  | `/api/auth/api-key/get`    | `?id=<keyId>`             | Reads one key by id                          |
| `POST` | `/api/auth/api-key/delete` | `{ "keyId": "<keyId>" }`  | Revokes a key at once                        |

The value is shown once. If you lose it, revoke the key and mint another.

A key expires after a year, or after `expiresIn` seconds (`86400` to `31536000`).

:::details When a key stops working

- A revoked key answers `401`. So does an expired one: mint the replacement before the year is out.
- For 30 days after a key stops working, `GET /api/auth/api-key/list?includeRevoked=true` lists it under `revokedApiKeys`. Each entry shows how many requests have presented it since, and when the last one did. A key that never existed records nothing.
- A password reset revokes every key of the account.
- Turning on two-step verification revokes every key of the account.
- A ban stops the user's keys at once. Lifting the ban restores them.
- Each new key sends the account an email naming it, never its value.
- A key minted by an older version that set no expiry keeps none until revoked.

:::

## What a key can do

A key acts with its owner's current role. Promote or demote the owner and their keys follow at once.

## Narrowing a key

Give a key a `scope` when you mint it, to let it do less than its owner.

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create \
  -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Claude Desktop", "scope": { "access": "read", "surfaces": ["mcp"] } }'
```

`access: "read"` reads what the owner reads and changes nothing. `surfaces` lists where the key works: `api`, `mcp`, or both (the default). The create, list and get answers show each key's `scope`, defaults written out.

:::details What a narrowed key is refused

- A read key's change is answered as for a reader whose role cannot write, and nothing is stored. That holds for records, files, automations and every other route. Over MCP it is offered only the tools that read.
- A webhook or a function endpoint starts a run on every method, so a read key is refused there even by `GET`.
- A read key can see who is on a page, but never shows its owner there as present.
- A key used outside its surfaces counts as no credential. An API route that needs a sign-in answers `401`, and a page answers it as a visitor. Every key can still read its own session and revoke itself.
- A session cookie sent beside a key does not make the request its owner's own. Making an invite link or deciding an access request still needs her sign-in.
- A scope never grants more than the owner's role, and cannot be changed. Mint another key and revoke the first.
- An unknown `access`, an empty or unknown `surfaces` answers `400`, and no key is minted.

:::

To limit a job to some tables only, mint its key from an account made for that job, holding the lowest role that works. Never mint it from an admin account.

:::details What a key is refused on the auth endpoints

- Under `/api/auth/*`, a key may only read whose key it is (`GET /api/auth/get-session`) and revoke itself (`sovrium login --logout` does this).
- Every other auth endpoint answers a keyed request `404` and changes nothing, an admin's key included.
- So a key cannot mint keys, list or revoke the owner's other keys, manage users, roles, bans or invitations, change the organisation, add a passkey, toggle two-step verification, edit the profile, link a provider, end sessions or delete the account. Sign in for those.
- An admin's key can still set an account's groups with `PUT /api/admin/users/:userId/groups`.

:::

## Related reading

- **Connections**: the outbound credentials your app presents to other services.
- **Sessions**: signing in from a browser.
