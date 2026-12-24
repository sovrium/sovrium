# Connection Operations

> A connected service's endpoints declared once on its connection (method, path, typed parameters, pagination) and called by name from any automation step.

Use when the person asks: "fetch our bank transactions every morning", "call the CRM's list endpoint from an automation", "get every page of results, not just the first".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: QONTO_API_KEY }, { key: BANK_IBAN, secret: false }]
connections:
  - name: qonto
    type: apiKey
    props: { key: $env.QONTO_API_KEY, header: Authorization }
    baseUrl: https://thirdparty.qonto.com/v2 # literal, $env.VAR or $token.FIELD
    operations:
      - name: list-transactions
        method: GET
        path: /transactions
        params:
          iban: { in: query, type: string, required: true }
          status: { in: query, type: array, items: { type: string, enum: [pending, completed] } }
        pagination:
          {
            style: page,
            pageParam: current_page,
            itemsPath: transactions,
            nextPath: meta.next_page,
          }
automations:
  - name: rent-payments
    trigger: { type: manual }
    actions:
      - name: fetch
        type: connection
        operator: call
        props:
          {
            connection: qonto,
            operation: list-transactions,
            params: { iban: $env.BANK_IBAN, status: [completed] },
            paginate: all,
          }
```

## Constraints on a call

- Sovrium places and encodes each value and attaches the connection's credentials, refreshing an expired OAuth2 token first. A path parameter fills one `{name}` segment, even when its value holds a `/`. A query array repeats its key (`status=pending&status=completed`). Header parameters travel as headers; body parameters become a JSON object unless `body` says otherwise.
- Refused at load, naming the step: an unknown operation, a parameter the operation does not declare, a missing required parameter, or a literal of the wrong type. A value produced by a template is checked when the step runs.
- An `object` or `array` parameter filled with one whole template (`'{{steps.build.quote}}'`) receives that value, nested types intact. A template with anything around it renders as text, and text fails such a parameter when the step runs.
- A non-2xx answer fails the step, naming the operation and the status. A `429` or `503` with `Retry-After` is retried after that delay, up to three times, never after a wait over a minute.
- `timeout` runs from 1000 to 120000 milliseconds, 15 seconds by default. An answer over 5 MiB fails the step.
- Every request and redirect passes the outbound-address guard of the HTTP actions. A redirect to another host never carries the credentials.

## Constraints on pages

- `steps.<name>.data` holds the decoded response body; `steps.<name>.response.status` and `.headers` describe the last answer.
- With `paginate: all`, or `paginate: N` for at most N pages, `data` holds every page's items in order. `pagination` follows a page number, an offset, a cursor, the `Link` header, or the last item's id (`style: lastItem`, stopping when `hasMorePath` reads false).
- `paginate` must be a whole number from 1 to 1000. Zero, a fraction or more refuses the config, or fails a call from code before any request.

## Prove it live

`sovrium automations test rent-payments --input run.json` (a file holding `{}`) runs the call; `steps.fetch.data` lists the completed transactions of every page.

<!-- sovrium:options ConnectionOperationSchema -->
