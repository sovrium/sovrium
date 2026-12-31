# Email Templates & Attachments

> Render an email from an HTML template and its data, with a plain-text part, inline styles and pictures, and attach files the run produced or stored.

Use when the person asks: "send the invoice as a PDF attachment", "use our branded email template", "attach the terms and conditions", "send the email in the client's language".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
assets: [{ path: templates/invoice-email.html }, { path: templates/invoice-email.txt }]
automations:
  - name: mail-invoice
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: mailInvoice
        type: email
        operator: send
        props:
          to: '{{trigger.data.customerEmail}}'
          subject: { inline: 'Your invoice {{invoice.number}}' } # rendered from data
          template: { asset: templates/invoice-email.html } # or { key, bucket }, { inline: <html> }
          text: { asset: templates/invoice-email.txt }
          data: { invoice: '{{trigger.data}}' } # the template's whole context
          attachments:
            - { key: legal/terms-2026.pdf, bucket: library }
```

## Constraints on templates

- `template` replaces `body` and renders from `data`, which is its whole context. `text` renders the plain-text part; without it, the part is derived from the HTML.
- `subject: { inline: '…' }` renders the subject from `data`, never HTML-escaped.
- A `<style>` block is inlined onto its elements (`inlineCss`, default `true`), keeping only email-safe declarations. A linked stylesheet is never fetched. A bucket template loses every style.
- Only `http:`, `https:` and `mailto:` links keep their address; add others with `allowedLinkSchemes: [sovrium]`. `javascript`, `data` and `vbscript` are refused at validation.
- `{{image}}` and `{{qrcode}}` travel as inline `cid:` parts. `locale` picks the language of `{{t}}`, amounts and dates.
- Refused: `body` and `template` together. `data`, `text`, `inlineCss` and `locale` need `template`.
- An `asset` template must be declared under `assets` and exist in the project directory; `locale` must name a language under `languages`.

## Constraints on attachments

- `attachments` takes `{ step: <name> }` (a file a step produced, such as `{ step: renderInvoice }`), a key, `{ key, bucket }`, `{ asset }`, `{ record: { table, id, field } }` or `{ url }`, attached in order, whole or not at all.
- More than 15 MB of attachments, inline pictures included, fails with `attachments_too_large`. Send a link instead.
- An attachment list from run data may name only files this run produced (`{ step }`, or a temporary file a step wrote).
- In a run started by hand, a file the person may not download reads `Resource not found`, and nothing is sent.

## Prove it live

Run it by hand with your own address as `customerEmail`: the email arrives styled, with its plain-text part and the terms PDF attached.
