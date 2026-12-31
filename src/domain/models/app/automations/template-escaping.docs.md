# Template Escaping

> How a value a template inserts is encoded for the place it lands: an HTML body, an SVG or Word file, a URL, a JSON body or plain text.

Use when the person asks: "the client name with & breaks the email", "keep the bold in the note", "the repo name in the URL has a slash", "send the list as JSON in the body".

## Operation

No operation ships for this yet: write the template; the place it lands decides the encoding, never a setting.

## Config

```yaml
env: [{ key: GITHUB_API }]
automations:
  - name: post-repo
    trigger: { type: webhook, method: POST }
    actions:
      - { name: fetch, type: record, operator: list, props: { table: repos } }
      - name: push
        type: http
        operator: post
        props:
          url: 'https://api.riverside.example/repos/{{urlPath trigger.data.repo}}' # each segment encoded
          body: '{"name": "{{trigger.data.name}}", "items": {{json fetch.records}} }'
tables:
  - name: repos
    fields: [{ id: 1, name: title, type: single-line-text }]
```

## Constraints

- `html`: an HTML template (PDF, HTML image), an email `template`, the `body` of `email/send`. `&`, `<`, `>`, `"` and `'` are HTML-escaped (`Dupont & Fils <SARL>` prints as written); kept as is: `escapeHtml`, `safeHtml`, `pageBreak`, `image`, `qrcode`.
- `xml`: an SVG or Word (`.docx`) template. XML-escaped, control characters removed; no helper is kept as is. There `{{escapeHtml name}}` escapes twice (`Dupont &amp; Fils`): drop it.
- `text`: an email's plain-text part, a plain-text template, every other action prop. Inserted unchanged; `{{escapeHtml value}}` hands HTML-safe text to another system.
- `url`: the `url` of an `http` or `webhook/send` step. Percent-encoded as one path segment or query value; a `.` or `..` segment fails the step. A `url` that is exactly one expression is sent as given; for several segments use `{{urlPath value}}`. Kept as is: `urlEncode`, `encodeUri`, `encodeUriComponent`, `urlPath`.
- `json`: a string `body` sent as JSON. Escaped as a JSON string's content only inside quotes; outside quotes it is inserted unencoded, so `"items": {{json …}}` places a structure. Put data values inside quotes, or use an object `body`.
- Leave a space before a JSON closing brace (`{{json list}} }`): `}}}` ends a triple-brace expression, and the body is sent as written.
- `{{{triple braces}}}` change nothing. `{{{safeHtml record.note}}}` is the only way to keep markup, in `html` only: bold, lists and links kept, scripts removed.
- A bare `{{$env.SUPPORT_EMAIL}}` is inserted as written. Every helper: **Template Helpers**.

## Prove it live

A test run with `repo: acme/site` calls `/repos/acme/site`; with `repo: ../admin` the step fails before any request.
