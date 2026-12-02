# Connection Operations

> The endpoints of a connected service declared once on its connection (method, path, typed parameters, body and pagination) and called by name from any automation step.

A connection can declare its service's endpoints as `operations` under a `baseUrl`. An automation step then calls one by name with `type: connection` and `operator: call`.

```yaml
env:
  - { key: QONTO_API_KEY, description: Qonto API key }
  - { key: BANK_IBAN, description: IBAN of the account to read, secret: false }

connections:
  - name: qonto
    type: apiKey
    props: { key: $env.QONTO_API_KEY, header: Authorization }
    baseUrl: https://thirdparty.qonto.com/v2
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
          connection: qonto
          operation: list-transactions
          params: { iban: $env.BANK_IBAN, status: [completed] }
          paginate: all
```

Sovrium places and encodes each value and attaches the connection's credentials, refreshing an expired OAuth2 token first. A path parameter fills one `{name}` segment, even when its value holds a `/`. A query array repeats its key (`status=pending&status=completed`). Header parameters travel as headers, and body parameters become a JSON object unless `body` says otherwise.

:::details When a call is refused at load

- An unknown operation, a parameter the operation does not declare, a missing required parameter, or a literal of the wrong type. The error names the step.
- A value produced by a template is checked when the step runs instead.

:::

## Reading the result

`steps.<name>.data` holds the decoded response body. `steps.<name>.response.status` and `.headers` describe the last answer.

With `paginate: all`, or `paginate: N` for at most N pages, `data` holds every page's items in order. The operation's `pagination` follows a page number, an offset, a cursor, the `Link` header, or the last item's id (`style: lastItem`, stopping when `hasMorePath` reads false).

:::details When a call fails or stops early

- A non-2xx answer fails the step, naming the operation and the status.
- A `429` or `503` with `Retry-After` is retried after that delay, up to three times, never after a wait over a minute.
- `timeout` runs from 1000 to 120000 milliseconds, 15 seconds by default. An answer over 5 MiB fails the step.
- Every request and redirect passes the outbound-address guard of the HTTP actions. A redirect to another host never carries the credentials.
- `paginate` must be a whole number from 1 to 1000. Zero, a fraction or more refuses the config, or fails a call from code before any request.

:::

## Passing objects and lists

A parameter typed `object` or `array` filled with one whole template receives the value that template names, nested types intact.

```yaml
- name: sendQuote
  type: connection
  operator: call
  props:
    connection: qonto
    operation: create-quote
    params:
      payload: '{{steps.build.quote}}' # the object a previous step returned
      items: '{{steps.build.lines}}' # its line items, as a list
```

A template with anything around it renders as text, and text fails an `object` or `array` parameter when the step runs.

## A per-customer base URL

`baseUrl` is a literal URL, `$env.VAR`, or `$token.FIELD` for a service that returns each customer's API root with the token. Salesforce returns it as `instance_url`: keep it with the OAuth2 prop `tokenFields: [instance_url]` and set `baseUrl: $token.instance_url`.

The kept fields are captured on every token response and stored encrypted with the token. A `baseUrl` reading a field the connection does not keep is refused at load.

## A body sent as written

For a CSV file, an XML document, or a file's bytes beside its metadata, declare the body with `kind: raw` or `kind: multipart-related`. Parameters declared `in: body` then fill `{{params.<name>}}` placeholders.

```yaml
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

- `kind: raw` sends one payload under `contentType`: `content` written in the operation, or the bytes of a `file`.
- `kind: multipart-related` sends its `parts` in order, each with its own `contentType` and `content` or `file`. Sovrium generates the boundary.
- `file` is a storage key, a `data:` URI or an `https://` URL, usually `{{params.file}}`.
- In a JSON content type a placeholder becomes the JSON encoding of the value, so write `{"name": {{params.name}}}` with no quotes of your own. Elsewhere the value is inserted as text.

:::details When a written body is refused or fails

- Each body or part takes exactly one of `content` and `file`.
- A placeholder naming a parameter not declared `in: body` refuses the config at load.
- A file that cannot be read at run time (nothing stored under the key, or a URL the outbound guard refuses) fails the step, naming the file. Nothing is sent.

:::

## Sending a file as a field

Declare the parameter with `type: file` to send a file beside ordinary fields. Its value is a storage key, an attachment field's value, a `data:` URI or an `https://` URL.

```yaml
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

In a `multipart` body, the file goes as a part named after the parameter, with its uploaded name and content type. With `encoding: base64`, it is inlined as one base64 string in a `json`, `form` or `multipart` body: `attachment: { in: body, type: file, encoding: base64 }`.

:::details When a file parameter is refused or fails

- A `file` parameter outside the body, `encoding` on another type, or a `file` parameter without `encoding` in a `json` or `form` body refuses the config at load.
- A `file` value read from `{{trigger.…}}`, such as a webhook body or a manual run's input, refuses the config. The caller must never choose the file. Pass an attachment field, a step's output or a literal key. The one exception is `{{trigger.data.record.<attachment field>}}` on a `record` trigger.
- In a run started by hand, a file in a table attachment bucket, or in a bucket whose `download` permission does not admit the starter, fails with `Resource not found` unless this run wrote it. An admin starter is not refused.
- Files are read up to 100 MiB. An unreadable file fails the step, naming it. Nothing is sent.

:::

<!-- sovrium:options ConnectionOperationSchema -->
