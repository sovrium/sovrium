# Connection Operation File Parameters

> Send a file beside ordinary fields in a connection operation: as a multipart part named after the parameter, or inlined as base64 in a JSON or form body.

Use when the person asks: "attach the invoice PDF to the message we send", "send the record's attachment to the API", "the API wants the file as base64".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: CHAT_TOKEN }]
connections:
  - name: team-chat
    type: bearer
    props: { token: $env.CHAT_TOKEN }
    baseUrl: https://api.chat.example
    operations:
      - name: send-message
        method: POST
        path: /v1/chats/{chat_id}/messages
        params:
          chat_id: { in: path, type: string }
          text: { in: body, type: string, required: true }
          attachments: { in: body, type: file, required: true } # or { in: body, type: file, encoding: base64 }
        body: multipart
```

Declare the parameter with `type: file`. Its value is a storage key, an attachment field's value, a `data:` URI or an `https://` URL. In a `multipart` body the file goes as a part named after the parameter, with its uploaded name and content type. With `encoding: base64`, it is inlined as one base64 string in a `json`, `form` or `multipart` body.

## Constraints

- Refused at load: a `file` parameter outside the body, `encoding` on another type, or a `file` parameter without `encoding` in a `json` or `form` body.
- A `file` value read from `{{trigger.…}}`, such as a webhook body or a manual run's input, refuses the config: the caller must never choose the file. Pass an attachment field, a step's output or a literal key. The one exception is `{{trigger.data.record.<attachment field>}}` on a `record` trigger.
- In a run started by hand, a file in a table attachment bucket, or in a bucket whose `download` permission does not admit the starter, fails with `Resource not found` unless this run wrote it. An admin starter is not refused.
- Files are read up to 100 MiB. An unreadable file fails the step, naming it. Nothing is sent.

## Prove it live

A `connection/call` step with `operation: send-message` and `attachments: '{{trigger.data.record.invoice_pdf}}'` posts the message with the PDF attached; the run shows status `200`.
