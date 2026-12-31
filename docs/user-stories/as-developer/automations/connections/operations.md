# Connection Operations — Reusable Endpoint Actions

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/operations.ts`, `src/domain/models/app/automations/actions/connection/call.ts`
> **E2E Specs**: `specs/automations/connections/operations.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-159; DEC-322 (file parameters)

## US-AUTOMATIONS-CONNECTIONS-OPERATIONS: Call a Declared Endpoint by Name From Any Automation

**As a** developer connecting my app to a SaaS,
**I want to** declare an endpoint of that service once, with its parameters typed, and call it by name from any automation step,
**so that** I reuse the same preconfigured request everywhere without copying URLs and headers, and a wrong parameter is caught before my automation runs.

### Overview

A connection holds the credentials for one service. It can also hold the service's **root URL** (`baseUrl`) and its **operations** — each endpoint declared once with its method, its path, its parameters and how it paginates. An automation step then calls an operation by name:

```yaml
connections:
  - name: qonto
    type: apiKey
    props: { key: '$env.QONTO_LOGIN:$env.QONTO_SECRET_KEY', header: Authorization }
    baseUrl: https://thirdparty.qonto.com/v2
    operations:
      - name: list-transactions
        method: GET
        path: /transactions
        summary: List the transactions of one bank account
        params:
          iban: { in: query, type: string, required: true, format: iban }
          status: { in: query, type: array, items: { enum: [pending, completed, declined] } }
        pagination:
          {
            style: page,
            pageParam: current_page,
            itemsPath: transactions,
            nextPath: meta.next_page,
          }

automations:
  - name: daily-transactions
    trigger: { type: cron, expression: '0 7 * * *' }
    actions:
      - name: fetch
        type: connection
        operator: call
        props:
          connection: qonto
          operation: list-transactions
          params: { iban: $env.QONTO_IBAN, status: [completed] }
          paginate: all
```

The call is an ordinary step: it leaves no run of its own, and its result is read by the next steps as `steps.fetch.data` — the decoded body, or with `paginate` the items of every page read — and `steps.fetch.response.status` / `.headers`.

### What Sovrium does for each call

| Concern          | Behaviour                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Placement        | Each parameter goes where it is declared: a `{name}` path segment, the query string, a header, or the body. Every value is URL-encoded; an array in the query is repeated keys.                   |
| Body             | `in: body` parameters form a JSON object by default, a URL-encoded form with `body: form`, or multipart form data with `body: multipart`; a `raw` or `multipart-related` body is sent as written. |
| Authentication   | The connection's own: API key, basic, bearer, or OAuth2 — whose token is refreshed first when it has expired.                                                                                     |
| Pagination       | With `paginate: all`, pages are read until the last; with `paginate: N`, at most N pages. Page-number, offset, cursor and `Link`-header styles.                                                   |
| Rate limits      | A `429` or `503` carrying `Retry-After` is retried after the delay it names, once; a second refusal fails the step.                                                                               |
| Failures         | A non-2xx answer fails the step, naming the operation and the status; the status and body stay readable for `continueOnError` handling.                                                           |
| Outbound address | Every request passes the same outbound-address guard as the `http` actions.                                                                                                                       |

### Checked when the config loads

A call is refused before the app starts — naming the automation, the step and the problem — when it names an operation its connection does not declare, passes a parameter the operation does not declare, leaves out a required one, or gives a literal value of the wrong type, outside the allowed values, or without the declared format. Template values (`{{…}}`, `$env.…`) are checked when the step runs. A connection declaring operations must declare a `baseUrl`, operation names are unique within it, and every `{name}` path segment must have a parameter declared `in: path`.

### Last-item pagination (APP-AUTOMATION-CONNECTION-OPERATIONS-014)

Some services page by the id of the last item already read: Stripe's list endpoints answer `{ data, has_more }` and are asked for the next page with `starting_after=<id of the last item>`. `cursor` does not express that — it expects the answer to name the next cursor, and Stripe names none. A fifth style, `lastItem`, carries it: `afterParam` names the query parameter, `idField` (default `id`) the field of each item holding the id, `hasMorePath` the boolean that says whether more follow (without it, reading stops at an empty page), and `itemsPath` the items as for the other styles.

### A body sent as written (APP-AUTOMATION-CONNECTION-OPERATIONS-015 to -019, DEC-279)

Some endpoints take a body that is not a set of fields: a CSV line, a document's bytes, or Google Drive's upload, which is JSON metadata followed by the file as `multipart/related`. `body` then declares the payload itself: `{ kind: raw, contentType, content | file }` or `{ kind: multipart-related, parts: [{ contentType, content | file }] }`. The `in: body` parameters fill `{{params.<name>}}` placeholders instead of being sent as fields — as their JSON encoding inside a JSON content type, as text elsewhere — and a `file` is read the way the `file` actions read one (a storage key, a `data:` URI or an `https://` URL). Sovrium generates the boundary of a multipart/related body and names the first part's media type as its `type`.

```yaml
connections:
  - name: drive
    type: bearer
    props: { token: $env.DRIVE_TOKEN }
    baseUrl: https://www.googleapis.com
    operations:
      - name: upload-file
        method: POST
        path: /upload/drive/v3/files?uploadType=multipart
        params:
          name: { in: body, type: string, required: true }
          mimeType: { in: body, type: string, required: true }
          file: { in: body, type: string, required: true }
        body:
          kind: multipart-related
          parts:
            - contentType: application/json; charset=UTF-8
              content: '{"name": {{params.name}}, "mimeType": {{params.mimeType}}}'
            - contentType: '{{params.mimeType}}'
              file: '{{params.file}}'
```

A placeholder naming a parameter the operation does not declare `in: body`, and a body or part declaring both `content` and `file` or neither, are refused when the config loads, naming the connection and the operation.

### A file parameter (APP-AUTOMATION-CONNECTION-OPERATIONS-020 to -024, DEC-322)

A messaging API takes a message's attachment as a file part of a `multipart/form-data` body, or as base64 inside a JSON object. A parameter of `type: file` (`in: body` only) carries the bytes of a file named the way the `file` actions name one: a storage key, the value of an attachment field, a `data:` URI or an `https://` URL. In a `multipart` body it is sent as a file part, with the file's name (the name it was uploaded under, never the storage key) and its content type. With `encoding: base64` it is inlined as one base64 string in a `json`, `form` or `multipart` field. The file read is capped at 100 MB, like a `file` action reading a URL; a file that cannot be read fails the step naming it, and nothing is sent.

```yaml
connections:
  - name: linkedin
    type: apiKey
    props: { key: $env.UNIPILE_API_KEY, header: X-API-KEY }
    baseUrl: https://api1.unipile.com:13111/api
    operations:
      - name: send-message
        method: POST
        path: /v1/chats/{chat_id}/messages
        params:
          chat_id: { in: path, type: string }
          text: { in: body, type: string, required: true }
          attachments: { in: body, type: file, required: true }
        body: multipart
```

A `file` parameter outside the body, `encoding` on any other type, and a `file` parameter without `encoding` in a `json` or `form` body — which has no part to carry it — are refused when the config loads, naming the connection, the operation and the parameter.

A file is read with the app's own access to storage, so its name never comes from whoever calls a trigger (DEC-322, rule 7): a `file` parameter whose value reads `{{trigger.…}}` is refused when the config loads, naming the automation and the parameter. The one exception is an attachment field of the record that started a `record` trigger (`{{trigger.data.record.<attachment field>}}`). A file comes from an attachment field, a step output or a literal.

### An object or a list from a template (APP-AUTOMATION-CONNECTION-OPERATIONS-025, -026)

A POST endpoint often takes a JSON object or a list built earlier in the run: the quote a step assembled, its line items, the record that started the trigger. A parameter declared `type: object` or `type: array` and filled with ONE whole `{{…}}` expression receives that value itself, with its nested values typed, the way the `record` actions read a whole template. Only a template with text around it renders to a string, which an `object` or `array` parameter then refuses when the step runs.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                          | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-OPERATIONS-001          | Query parameters are URL-encoded and an array parameter is sent as repeated keys                                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-002          | A path parameter fills its `{name}` segment of the path, encoded                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-003          | Body parameters are sent as a JSON object and a header parameter as a request header                                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-004          | A call through an API-key connection carries the key in the configured header                                                                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-005          | A call through a basic connection carries the encoded credentials                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-006          | A call through a bearer connection carries the token                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-007          | A call through an OAuth2 connection whose token expired refreshes it first and sends the new token                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-008          | The next step reads the decoded body as `data` and the response status                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-009          | `paginate: all` reads every page and returns their items as one array                                                                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-010          | `paginate: N` stops after N pages even when more remain                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-011          | A non-2xx answer fails the step, naming the operation and the status                                                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-012          | A 429 carrying `Retry-After` is retried after the delay and the step succeeds                                                                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-013          | Refuses to start an app whose call passes a literal of the wrong type, an undeclared parameter or an unknown operation                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-014          | Reads every page of a last-item paginated operation, asking each page after the last id read, until has_more is false                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION   | A developer can declare an endpoint once and call it from an automation, authenticated and paginated                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-2 | A developer reads a service that pages by last item id, to its last page                                                                                                                                                           | [ ]    |
| APP-AUTOMATION-CONNECTION-OPERATIONS-015          | Sends a raw body exactly as written, with its placeholders filled and its content type                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-016          | Sends the bytes of a file named by a data URI as a raw body, unchanged                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-017          | Sends a multipart-related body as ordered parts under a generated boundary, the JSON part escaping what it inserts                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-018          | Refuses to start an app whose body placeholder names a parameter the operation does not declare in body                                                                                                                            | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-019          | Refuses to start an app whose raw body or part declares both content and file, or neither                                                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-3 | A developer sends a CSV line, a document and a file with its metadata exactly as each service expects                                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-020          | Sends a file parameter named by a storage key as a multipart/form-data file part with its file name and content type, and fails the step on a key nothing is stored under                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-021          | Sends an attachment field's value as a file part carrying the stored bytes, the uploaded file name and the attachment's content type                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-022          | Inlines a file parameter declared `encoding: base64` as one base64 string in a JSON body                                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-023          | Refuses to start an app whose file parameter is not in the body, whose encoding sits on another type, or whose file part has no multipart body to travel in                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-4 | A developer sends a stored file, an attachment and an inlined file to a messaging service                                                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-024          | Refuses to start an app whose file parameter reads the trigger, except an attachment field of the record that started a record trigger                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-5 | A developer cannot let a trigger caller choose which stored file is sent                                                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-025          | Sends an object parameter filled with one whole template as the object a previous step produced, not as its text                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-026          | Sends an array parameter filled with one whole template as the list of line items a previous step produced                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-027          | A run someone started by hand sends a connection no file stored in a table field's bucket when a step hands the call its key, and fails with `Resource not found` exactly as for a key nothing holds; the service receives nothing | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-6 | A developer passes the quote and the line items a step built to an operation as an object and a list                                                                                                                               | [ ]    |
| APP-AUTOMATION-CONNECTION-OPERATIONS-028          | A run an admin started by hand names the key nothing holds in its failed step, as a run nobody started does; a member who starts the same call reads `Resource not found`; the service receives nothing either way                 | ✅     |
| APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-7 | An admin who starts a call by hand is told which file is missing, a member is not                                                                                                                                                  | ✅     |

### E2E Spec File

- `specs/automations/connections/operations.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/connections/operations.ts` (`ConnectionOperationSchema`, parameters, pagination styles), `baseUrl` and `operations` on every connection type in `src/domain/models/app/connections/connection.ts`, and the `connection` / `call` action in `src/domain/models/app/automations/actions/connection/call.ts`.
- **Load-time checks**: `operationsIssue` (per connection, run by `ConnectionsSchema`) and `callIssue` (per step, run by `AppSchema` beside the rule that every `props.connection` names a declared connection).
- **Runtime**: the `connection/call` action handler, which reuses the connection authentication and outbound-address guard of the `http` family.
