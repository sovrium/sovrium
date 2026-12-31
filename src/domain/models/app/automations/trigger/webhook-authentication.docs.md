# Webhook Authentication

> Checking who calls a webhook: a shared secret, a provider's signature, a signed-in session, and a provider's subscription handshake.

Use when the person asks: "only our shop may call this webhook", "check the secret the sender sends", "only signed-in members can trigger it", "protect the webhook".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: SHOP_WEBHOOK_TOKEN }, { key: UNIPILE_WEBHOOK_SECRET }]
auth: { strategies: [{ type: emailAndPassword }] } # session needs sign-in on the app
automations:
  - name: shop-order
    trigger:
      type: webhook
      method: POST
      auth: { type: bearer, token: $env.SHOP_WEBHOOK_TOKEN } # Authorization: Bearer <token>
    actions:
      - { name: answer, type: webhook, operator: response, props: { status: 200 } }
  - name: message-received
    trigger:
      type: webhook
      method: POST
      auth: { type: apiKey, header: Unipile-Auth, key: $env.UNIPILE_WEBHOOK_SECRET } # header defaults to X-API-Key
    actions:
      - { name: answer, type: webhook, operator: response, props: { status: 200 } }
  - name: member-action
    trigger: { type: webhook, method: POST, auth: { type: session, requiredRole: member } }
    actions:
      - { name: answer, type: webhook, operator: response, props: { status: 200 } }
```

## Constraints

- `auth.type` is `bearer`, `apiKey`, `hmac`, `basic`, `session` or `projectKey`. The first four check a secret shared with one sender; every credential value takes `$env.VAR`, and every comparison is constant-time.
- A request failing the check answers `401` and runs nothing. The check comes before the method: a refused caller gets `401` whatever method she sends; only an admitted caller is told `405`.
- `sovrium validate` does not check that a `bearer` block carries a `token`: an incomplete block fails at request time. Test it by sending a request.
- A webhook whose run writes what it is sent into a `json` field: put a credential on it, or give the machine the memory to list large records.
- `projectKey` exists only beside a telemetry `protocol` (**Telemetry Ingest**). Provider signatures (`hmac`) and the Meta handshake: **Webhook Signatures**.
- `GET /api/automations` lists every secret of a webhook's `auth` and `verification` as `[redacted]`.

## Constraints on `session`

- It admits a caller with a session cookie or a user's API key in `x-api-key`. The run acts as that person, like a manual trigger, reading her at `{{trigger.user.id}}`, `role`, `email` and `name`.
- A caller with neither credential, or below `requiredRole`, gets `404` and no run. An admin satisfies any role.
- On a server reachable from elsewhere, a cookie-carrying request another site sent is refused with `403`.
- Needs an `auth` block on the app.
- A caller with an API key, a trigger with `revealWriteOnly`, or `runAs: system` runs as the system instead. `runAs: system` needs a `requiredRole` other than the role every sign-up gets.

## Prove it live

`curl -X POST https://<app>/api/automations/shop-order/webhook` answers `401`; with `-H "Authorization: Bearer $SHOP_WEBHOOK_TOKEN"` it answers `200` and the run history lists one run.
