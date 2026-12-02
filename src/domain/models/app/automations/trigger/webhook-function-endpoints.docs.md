# Function Endpoints

> Serve an automation at an address of your own under `/fn/`, and answer the caller with what its steps computed.

A webhook trigger with `path` is served at `/fn/<path>` only. The caller waits, a `code` step computes, and a `webhook/response` step answers.

```yaml
automations:
  - name: quote-price
    trigger:
      type: webhook
      method: POST
      path: quotes/price
      auth:
        type: public
      cors:
        origins:
          - https://shop.example.com
    actions:
      - name: price
        type: code
        operator: runTypescript
        props:
          inputData:
            kg: '{{trigger.data.body.weightKg}}'
          code: |
            async function execute(context: CodeContext) {
              return { total: Number(context.inputData['kg']) * 2.5 }
            }
      - name: answer
        type: webhook
        operator: response
        props:
          status: 200
          body:
            total: '{{price.total}}'
```

A `POST` to `/fn/quotes/price` with `{ "weightKg": 18 }` is answered `{ "total": 45 }`. The automation's `/api/automations/<name>/webhook` address answers `404`.

## Who may call it

`auth` is required: `sovrium validate` refuses a function endpoint without it, so none becomes public by omission.

| `auth.type`                         | Who is admitted                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| `session`                           | A signed-in person (session cookie) or a user's API key in `x-api-key`; the run sees `trigger.user` |
| `apiKey`, `bearer`, `basic`, `hmac` | A caller presenting the shared secret, as on any webhook                                            |
| `public`                            | Anyone. Accepted only beside `path`                                                                 |

A caller the endpoint does not admit gets `404`, like an unknown path or a paused automation. A wrong shared secret gets `401`, and an undeclared method `405`.

:::details Rate limits

- Every `/fn/` request counts against the per-address budget the API shares (`API_IP_RATE_LIMIT` per `RATE_LIMIT_WINDOW_SECONDS`), before credentials are checked. Past it, `429` with `Retry-After`. A wrong secret spends it too, so use a shared secret of at least 32 random characters.
- A `public` endpoint also accepts 120 calls a minute per address unless it declares `rateLimit`.
- Behind a reverse proxy, set `TRUSTED_PROXY_HOPS`, or every caller shares the proxy's budget.

:::

## Calling it from a browser

`cors.origins` lists the other sites whose pages may read the answer. Without it, no `Access-Control-Allow-Origin` is sent.

```yaml
cors:
  origins: [https://shop.example.com, 'http://localhost:5173'] # '*' only with auth: public
```

:::details When a browser call fails

- A `session` endpoint called from a page on another site receives no session (the cookie is `SameSite=Lax`) and answers `404`. Declare it `public` and check what it receives, or call it from that site's server with an API key.
- Never put an API key in a page: every visitor can read it.
- A preflight from an undeclared origin gets no `Access-Control-*` header.

:::

## Limits

| Limit                                 | What happens                                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A body over 1 MB                      | Answered `413`; no run starts                                                                                                             |
| A run still going at 30 s             | The run is cancelled and the caller gets `504`. The step in progress is stopped; a database write it had already sent may still complete. |
| More calls than twice its concurrency | Answered `503` with `Retry-After`; no run starts                                                                                          |

Twice the concurrency means `concurrency.limit` (else 5) running and as many waiting. Time waiting for a slot counts against the 30 seconds. The idle guard does not cut a call before that deadline, but its body must arrive within `API_TIMEOUT_MS`.

:::details What a function may not declare

- `Set-Cookie`, any `Access-Control-*`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options` or a `Cross-Origin-*` header: the engine sets them, and `sovrium validate` refuses them, naming the header.
- A header name holding a space, a colon or another invalid character.
- `respondImmediately`, `protocol` or `verification`.
- A `path` another automation uses, or one beside a page at `/fn` or under it.
- `cors` or `auth: { type: public }` on a webhook without `path`.

:::
