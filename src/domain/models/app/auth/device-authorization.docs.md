# Device Authorization

> Sign the `sovrium` CLI in with a short code approved in the browser, and hand it an API key, never a password.

Use when the person asks: "log the CLI in without typing my password", "sovrium login asks for a code", "build the page where people approve a device code".

## Operation

No operation ships for this yet: edit the config below, then run `sovrium login --host https://app.example.com --device`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true # required: an approved code is redeemed for an API key
  deviceAuthorization: true
```

The flow:

1. The CLI: `POST /api/auth/device/code` with `{ "client_id": "sovrium-cli" }` answers `device_code`, `user_code`, `verification_uri`, `expires_in` (1800) and `interval` (5).
2. The person, signed in: `GET /api/auth/device?user_code=<code>` answers the code's status; the first signed-in reader claims it.
3. The person: `POST /api/auth/device/approve` with `{ "userCode": "<code>" }`, or `POST /api/auth/device/deny`.
4. The CLI, polling: `POST /api/auth/device/api-key` with `{ "device_code": "…", "client_id": "sovrium-cli" }` answers `{ "key", "keyId", "name" }`, once.

Your app supplies the page at `verification_uri`: it reads the code, shows it, and calls approve or deny. The key carries that person's role, like one she minted herself (**API Keys**). The one-click return is on **Device Login Loopback**.

## Constraints

- Without `deviceAuthorization`, every endpoint above answers `404`. With it but without `apiKeys`, the config is refused.
- Only the signed-in person who claimed a code can approve it. The key's value appears in that one answer only.
- Tell people to type a code only when they started the sign-in themselves, on a device in front of them, after checking the address is your app's. A code someone else sent hands that person an API key in their name.
- Only `client_id: "sovrium-cli"` can request a code. Any other answers `400`.
- `GET /api/auth/device` answers 5 lookups per client address per 30 minutes, then `429`. `POST /api/auth/device/code` issues 20 codes per client address per rate-limit window, then `429`.
- A code expires 30 minutes after it was requested, approved or not.
- `POST /api/auth/device/token` refuses every CLI code without spending it. Redeem through `/device/api-key`.

## Constraints on polling

Polling answers `400` with an `error` until the key: `authorization_pending` (not approved yet: poll again after `interval` seconds), `slow_down` (polled faster than `interval`: wait longer), `access_denied` (denied: start over), `expired_token` (the 30 minutes ran out: request a new code), `invalid_grant` (unknown code, already redeemed, or requested by another client).

## Prove it live

`sovrium login --host https://app.example.com --device` prints a code; approving it in the browser makes the CLI print that it is signed in.
