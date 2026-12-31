# Upgrade to 0.51: accounts, agents and API answers

> What Sovrium 0.51 answers differently with the same config: who reads the organisation, when a passkey or a code is asked for, account erasure, agent runs, webhooks and retries.

Use when the person asks: "since 0.51 my script gets a 404 on the member list", "I deleted an account and its records went too", "my admin cannot invite anyone any more", "my retried form is stored twice".

## Operation

No operation ships for this, and no config changes. A signed-out client that retries with an idempotency key now keeps its cookie:

```bash
curl -X POST https://crm.example.com/api/forms/contact/submissions \
  -b cookies.txt -c cookies.txt \
  -H 'Idempotency-Key: 6f1c2a9e-3b7d-4e0a-9c41-2d5e8f7a1b30' \
  -H 'Content-Type: application/json' -d '{"email": "margot@atelier-lumen.example"}'
```

## Upgrading from 0.50 to 0.51: sign-in and administrators

- The organisation's member list, full description, invitations and another account's role or groups (`/api/auth/organization/*`) answer `404` to a signed-in person who is not an administrator. The groups and her own role stay readable.
- With `passkeys.requireForAdmin`, changing a role, inviting someone, managing the organisation or its groups, and every read refused in the line above also need a session opened with the passkey. An administrator signed in by password gets `404`: sign in with the passkey.
- The members of a group the caller is not in (`list-team-members`) are now listed to administrators only, with the passkey where it is required. Anyone else gets `400`.
- An address-verification link that signs in an account with two-step verification now asks for the code. Keep a code form on the sign-in page.
- Where addresses are verified, signing up with an address that already has an account now sends its owner an email. The answer is still that of a new address.
- "Sign out of other devices" also disconnects connected clients, such as an AI client. Connect them again. API keys keep working.

## Upgrading from 0.50 to 0.51: erasing an account

- An administrator's **Delete account**, or `POST /api/auth/admin/remove-user`, is now the full erasure: the account's records, comments, files and submissions go with it, at once, with no grace period. To keep access closed and the data in place, ban the account instead.
- A request carrying an API key gets `404` from `/api/account/delete`: the person asks for it signed in.
- Scheduling an erasure ends the account's API keys at once. Cancelling brings none back: create new ones.

## Upgrading from 0.50 to 0.51: agents

- An approved call that a person asked an agent for through `POST /api/agents/{name}/execute` runs with her permissions, whoever approves it. She may reject her own request; approving it needs an administrator's role or another person.
- `POST /api/agents/{name}/schedule/trigger` answers `404` to a role below the agent's own.
- A chat with a named agent counts against the same per-person limit as the chat (`AI_CHAT_RATE_LIMIT`), then answers `429` with `Retry-After`.

## Upgrading from 0.50 to 0.51: API clients

- A webhook checks its caller before its method. A refused caller gets `401` or `404` whatever method she sends; only an admitted one is told `405`.
- A filter, sort or total through a view, on a field the view leaves out, answers `404` where it answered `400`.
- A signed-out visitor's idempotency key belongs to her browser, not her address. A retry that drops the `sovrium_visitor_key` cookie is processed as new.
- `/api/auth/open-api/generate-schema` answers `404`. Read `/api/auth/openapi.json`.
- In a run started by hand, a person who is not an administrator now reads `Resource not found` for each attempt of a retried step, or a script's write, refused because another record holds the value, in the answer to the start and in the run's detail. Administrators still read the reason. In an app with no `auth` block, whoever presses a page button reads the same.

## Prove it live

Signed in as a member, `GET /api/auth/organization/list-members` answers `404` and `GET /api/auth/organization/list-teams` still lists the groups.
