# API Key Scope

> Mint a key that does less than its owner: read only, or only on the API or the MCP endpoint, and what any key is refused on the auth endpoints.

Use when the person asks: "a read-only API key", "a key for Claude Desktop that can only read", "a key that only works over MCP".

## Operation

No operation ships for this yet: give a `scope` when you mint the key.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
```

```bash
curl -X POST http://localhost:3000/api/auth/api-key/create -H "Cookie: $SESSION" -H "Content-Type: application/json" \
  -d '{ "name": "Claude Desktop", "scope": { "access": "read", "surfaces": ["mcp"] } }'
```

`access: "read"` reads what the owner reads and changes nothing. `surfaces` lists where the key works: `api`, `mcp`, or both (the default). The create, list and get answers show each key's `scope`, defaults written out. To keep a key to some records or some automations, see **API Key Limits**; to one organisation, **API Key of an Organization**.

## Constraints on a narrowed key

- A read key's change is answered as for a reader whose role cannot write, and nothing is stored: records, files, automations and every other route. Over MCP it is offered only the tools that read.
- A webhook or a function endpoint starts a run on every method, so a read key is refused there even by `GET`.
- A read key can see who is on a page, but never shows its owner there as present.
- A key used outside its surfaces counts as no credential. An API route that needs a sign-in answers `401`, and a page answers it as a visitor. Every key can still read its own session and revoke itself.
- A session cookie sent beside a key does not make the request its owner's own. Making an invite link or deciding an access request still needs her sign-in.
- A scope never grants more than the owner's role, and cannot be changed: an update naming a `scope` answers `400`. Mint another key and revoke the first.
- An unknown `access`, an empty or unknown `surfaces`, or a name Sovrium does not know, in `scope`, in its `records` or beside `scope`, answers `400`, says which, and no key is minted. `"scope": {}` makes a full key.

## Constraints on the auth endpoints

- Under `/api/auth/*`, a key may only read whose key it is (`GET /api/auth/get-session`) and revoke itself (`sovrium login --logout` does this).
- Every other auth endpoint answers a keyed request `404` and changes nothing, an admin's key included. So a key cannot mint keys, list or revoke the owner's other keys, manage users, roles, bans or invitations, change the organisation, add a passkey, toggle two-step verification, edit the profile, link a provider, end sessions or delete the account. Sign in for those.
- An admin's key can still set an account's groups with `PUT /api/admin/users/:userId/groups`.

## Prove it live

With a read key, `POST /api/tables/notes/records` stores nothing and is answered as for a reader; `GET` on the same path lists the records.
