# Device Authorization

> Sign the `sovrium` CLI in with a short code approved in the browser, and hand it an API key, never a password.

Use when the person asks: "log the CLI in without typing my password", "sovrium login asks for a code", "design our own page to approve a sign-in".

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

For a narrower key, the CLI adds `"key_scope": { "automations": ["publish-draft"] }` in step 1, with the limits of **API Key Limits**. Steps 2 and 4 answer them as `scope`.

`key_name` (optional) names the key: one line, 1 to 32 characters. Without it, the key is named `Sovrium CLI` and the time. Any other value answers `400 invalid_request`.

Sovrium draws the page at `verification_uri`: it names what asks, repeats the code (`WDJB-MJHT`), lists what its key may do, and approves or denies on a press. A page your app declares at `/device` replaces it, and must do steps 2 and 3. The key carries that person's role (**API Keys**). One-click return: **Device Login Loopback**.

## Constraints

- Without `deviceAuthorization`, all this answers `404`. With it but without `apiKeys`, the config is refused.
- The first person who opens a code signed in is the only one who can answer it. Anyone else reads that it no longer works.
- Tell people to approve only a sign-in they just started: a code someone else sent hands that person a key in their name.
- On a page of your own, show `scope` when present: the key does nothing wider. A limit or a field it cannot read answers `400` `invalid_request`. Limits naming a record or an automation she cannot use answer `404` on approval, and she may still deny.
- Only `client_id: "sovrium-cli"` can request a code. Any other answers `400`.
- `GET /api/auth/device` answers 5 lookups per client address per 30 minutes, then `429`. On the page, a code that names nothing for its reader counts in the same 5; her own request opens however often she loads it.
- `POST /api/auth/device/code` issues 20 codes per client address per rate-limit window, then `429`.
- A code expires after 30 minutes, approved or not.
- `POST /api/auth/device/token` refuses every CLI code without spending it. Redeem through `/device/api-key`.

## Constraints in an app serving organisations

- Any member approves her own sign-in. Its key works in one organisation: step 2 lists hers as `organizations`, to choose from.
- With several, the decision names one: `{ "userCode": "<code>", "organization": "<id>" }`, else `400`. One she does not belong to answers `404`.
- Step 4 also answers the `organization` the key works in. To change it, sign in again.
- If she leaves it before the CLI redeems, polling answers `access_denied` and no key is minted.
- In any other app, naming an organisation answers `400`.

## Constraints on polling

Polling answers `400` with an `error` until the key: `authorization_pending` (poll again after `interval` seconds), `slow_down` (wait longer), `access_denied` (denied: start over), `expired_token` (request a new code), `invalid_grant` (unknown, already redeemed, or another client's).

## Prove it live

`sovrium login --host https://app.example.com --device` prints a code; approving it in the browser makes the CLI print that it is signed in.
