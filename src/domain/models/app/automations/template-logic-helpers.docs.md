# Logic and Encoding Helpers

> The template helpers that choose between values, compare them, and encode a value for a URL, Base64, a digest or a one-time code.

Use when the person asks: "write Paid or Due depending on the status", "show a dash when the VAT number is empty", "put the search term in the URL", "log in to the portal with its 2FA code".

## Operation

No operation ships for this yet: write the helper in the step's text.

## Config

```yaml
automations:
  - name: status-email
    trigger: { type: webhook, method: POST }
    actions:
      - name: send
        type: email
        operator: send
        props:
          to: '{{trigger.data.body.email}}'
          subject: '{{if trigger.data.body.paid "Paid" "Due"}}: order {{trigger.data.body.ref}}'
          body: 'VAT: {{default trigger.data.body.vat "-"}}. {{#if (gte trigger.data.body.total 100)}}Free shipping.{{/if}}'
```

## Constraints on logic

- `if cond yes [no]` inline, or `{{#if cond}}…{{else}}…{{/if}}`; `ifValue cond yes no` is the inline form under its own name.
- `default v fallback` (alias `ifEmpty`): `fallback` when `v` is missing or empty. `coalesce a b …`: the first value not missing or empty.
- `switch v "case" "result" … ["else"]`: a trailing odd argument is the fallback (`{{switch status "active" "Active" "paused" "On hold" "Unknown"}}`).
- `eq a b` / `ne a b`: compared as text. `gt`, `gte`, `lt`, `lte`: numeric. `and a b …`, `or a b …`, `not v`.
- A condition holds unless it is `false`, `0`, an empty text, or missing.

## Constraints on encoding

- `urlEncode v` (aliases `encodeUri`, `encodeUriComponent`): one URL component (`?q={{urlEncode term}}`). `urlDecode v` (aliases `decodeUri`, `decodeUriComponent`): nothing for a malformed sequence.
- `urlPath v`: a multi-segment path, slashes kept, each segment encoded, a `..` segment refused (`repos/{{urlPath trigger.data.repo}}`).
- `base64Encode v` / `base64Decode v`: of the UTF-8 text (`Basic {{base64Encode credentials}}`).
- `md5 v` / `sha256 v`: the hex digest; nothing when the value is missing, never the digest of "".
- `safeHtml v`: sanitised rich text kept as markup in an HTML output (`{{{safeHtml record.note}}}`, **Template Escaping**).
- `totp v`: the current six-digit one-time code (RFC 6238) for a base32 secret (`{{totp $env.PORTAL_TOTP_SECRET}}`).

## Prove it live

`sovrium automations test status-email --input run.json` with `paid: false` and no `vat` sends the subject `Due: order …` and `VAT: -`.
