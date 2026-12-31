# Function Endpoints

> Serve an automation at an address of your own under `/fn/`, and answer the caller with what its steps computed.

Use when the person asks: "an API endpoint that returns a shipping price", "my website should call the app to get a quote", "a small serverless function", "an address our shop can call from the browser".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: quote-price
    trigger:
      type: webhook
      method: POST
      path: quotes/price # served at /fn/quotes/price only
      auth: { type: public } # required; public only beside path
      cors: { origins: [https://shop.riverside.example] } # '*' only with auth: public
    actions:
      - name: price
        type: code
        operator: runTypescript
        props:
          inputData: { kg: '{{trigger.data.body.weightKg}}' }
          code: |
            async function execute(context: CodeContext) {
              return { total: Number(context.inputData['kg']) * 2.5 }
            }
      - name: answer
        type: webhook
        operator: response
        props: { status: 200, body: { total: '{{price.total}}' } }
```

## Constraints on callers

- `auth` is required: `sovrium validate` refuses a function endpoint without it. `session` admits a signed-in person or a user's API key in `x-api-key` (the run sees `trigger.user`); `apiKey`, `bearer`, `basic`, `hmac` a caller with the shared secret; `public` anyone.
- Not admitted, unknown path or paused automation: `404`. Wrong shared secret: `401`. Undeclared method: `405`. The `/api/automations/<name>/webhook` address answers `404`.
- Every `/fn/` request counts against the API's per-address budget (`API_IP_RATE_LIMIT` per `RATE_LIMIT_WINDOW_SECONDS`) before credentials are checked; past it, `429` with `Retry-After`. A wrong secret spends it too: use a secret of at least 32 random characters. A `public` endpoint also takes 120 calls a minute per address unless it declares `rateLimit`. Behind a reverse proxy, set `TRUSTED_PROXY_HOPS`.
- Without `cors.origins`, no `Access-Control-Allow-Origin` is sent; a preflight from an undeclared origin gets no `Access-Control-*` header.
- A `session` endpoint called from another site's page gets no session (the cookie is `SameSite=Lax`) and answers `404`: declare it `public` and check what it receives, or call it from that site's server with an API key. Never put an API key in a page.

## Constraints on limits

- A body over 1 MB, or a JSON one listing thousands of objects keyed by high whole numbers alone (`{"999":0}`): `413`, no run.
- A run still going at 30 s is cancelled and answered `504`; a database write already sent may still complete. Time waiting for a slot counts.
- More calls than twice `concurrency.limit` (default 5) running and waiting: `503` with `Retry-After`, no run. The body must arrive within `API_TIMEOUT_MS`.
- Refused by `sovrium validate`: a `Set-Cookie`, `Access-Control-*`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options` or `Cross-Origin-*` header (the engine sets them); a header name with a space, a colon or another invalid character; `respondImmediately`, `protocol` or `verification`; a `path` another automation uses or beside a page at or under `/fn`; `cors` or `auth: { type: public }` on a webhook without `path`.

## Prove it live

`curl -X POST -H 'content-type: application/json' -d '{"weightKg": 18}' https://<app>/fn/quotes/price` answers `{ "total": 45 }`.
