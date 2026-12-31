# API Keys

> A credential a script can hold: minted by a signed-in user, presented in one header, and carrying that user's role live.

Use when the person asks: "give my script access to the API", "create an API key for our CI", "connect another tool with a key", "revoke a leaked key".

## Operation

No operation ships for this yet: turn keys on in the config below, then mint them with the API.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true # off when omitted
```

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" -d '{ "name": "CI deploy", "expiresIn": 2592000 }'
curl -H "x-api-key: $SOVRIUM_API_KEY" http://localhost:3000/api/tables/notes/records
```

A key lets a script, a CI job or a service call the app as the user who minted it, with her current role: promote or demote her and her keys follow at once. A signed-in user manages her own keys, and nobody else's: `POST /api/auth/api-key/create` (`{ "name" }`; the answer shows the value once), `GET /api/auth/api-key/list` (`?includeRevoked=true`; without values), `GET /api/auth/api-key/get?id=<keyId>`, `POST /api/auth/api-key/delete` (`{ "keyId" }`; revokes at once). Narrowing a key is on **API Key Scope**.

## Constraints

- Without `apiKeys`, the key endpoints answer `404` and an `x-api-key` header is ignored.
- `Authorization: Bearer` authenticates nothing: a key sent as a bearer token answers `401`.
- The value is shown once. If you lose it, revoke the key and mint another.
- A key expires after a year, or after `expiresIn` seconds (`86400` to `31536000`). A key minted by an older version that set no expiry keeps none until revoked.
- A revoked key answers `401`. So does an expired one: mint the replacement before the year is out.
- For 30 days after a key stops working, `GET /api/auth/api-key/list?includeRevoked=true` lists it under `revokedApiKeys`, with how many requests have presented it since, and when the last one did. A key that never existed records nothing.
- A password reset, or turning on two-step verification, revokes every key of the account.
- A ban stops the user's keys at once. Lifting the ban restores them.
- Each new key sends the account an email naming it, never its value.
- To limit a job to some tables only, mint its key from an account made for that job, holding the lowest role that works. Never mint it from an admin account.

## Prove it live

The `curl` with `x-api-key` above answers the records; the same key as `Authorization: Bearer` answers `401`.
