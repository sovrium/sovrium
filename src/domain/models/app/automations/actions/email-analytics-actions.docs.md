# Email & Notification Actions

> Sending transactional email from a running automation, and emitting the named events that notifications and metrics are built from.

## Email: send

`email/send` sends a message through the instance's SMTP settings. `to`, `subject` and `body` are required; `from` falls back to the configured sender.

```yaml
- name: orderConfirmation
  type: email
  operator: send
  props:
    to: '{{trigger.data.customer_email}}'
    subject: 'Order {{trigger.data.id}} confirmed'
    body: 'Thanks for your order. Total: {{trigger.data.amount}}'
    cc: [sales@example.com]
    replyTo: support@example.com
```

<!-- sovrium:options EmailSendActionSchema -->

With no SMTP host set, a send is logged, not delivered, so a green run is not proof of delivery. Check the operator environment.

### Values from a request or a record

A value placed in `body` is shown as text, with `<`, `>` and `&` escaped, so it cannot add a link or a layout. To keep rich text on purpose, use `{{{safeHtml value}}}`:

```yaml
body: |
  <h2>Receipt</h2>
  <p>Thanks {{trigger.data.name}}.</p>
  {{{safeHtml steps.order.record.note}}}
```

:::details When a value is refused or changed

- A templated `to`, `cc`, `bcc` or `replyTo` must be exactly one address; a second address or a `,` or `;` fails the step, and nothing is sent. A list written in the config is sent as written.
- `from` must be written in the config, as text or `$env.SENDER`; a templated `from` fails the step.
- `safeHtml` drops `class` and `id`, and adds `rel="noopener noreferrer nofollow"` to links.

:::

### Templates and attachments

Instead of `body`, `template` renders `{ asset: <path> }`, `{ key, bucket }` or `{ inline: <html> }` from `data`, which is its whole context. `text` renders the plain-text part; without it, the part is derived from the HTML.

```yaml
- name: mailInvoice
  type: email
  operator: send
  props:
    to: '{{trigger.data.customerEmail}}'
    subject: 'Your invoice {{trigger.data.number}}'
    template: { asset: templates/invoice-email.html }
    text: { asset: templates/invoice-email.txt }
    data: { invoice: '{{trigger.data}}' }
    attachments:
      - { step: renderInvoice }
      - { key: legal/terms-2026.pdf, bucket: library }
```

`attachments` takes `{ step: <name> }`, a key, `{ key, bucket }`, `{ asset }`, `{ record: { table, id, field } }` or `{ url }`, attached in order, whole or not at all.

:::details How templates are rendered

- `subject: { inline: 'Invoice {{invoice.number}}' }` renders the subject from `data`, never HTML-escaped.
- A `<style>` block is inlined onto its elements (`inlineCss`, default `true`), keeping only email-safe declarations. A linked stylesheet is never fetched. A bucket template loses every style.
- Only `http:`, `https:` and `mailto:` links keep their address; add others with `allowedLinkSchemes: [sovrium]`. `javascript`, `data` and `vbscript` are refused at validation.
- `{{image}}` and `{{qrcode}}` travel as inline `cid:` parts. `locale` picks the language of `{{t}}`, amounts and dates.
- `body` and `template` together are refused; `data`, `text`, `inlineCss` and `locale` need `template`.

:::

:::details When attachments are refused

- More than 15 MB of attachments, inline pictures included, fails with `attachments_too_large`. Send a link instead.
- An attachment list from run data may name only files this run produced (`{ step }`, or a temporary file a step wrote).
- In a run started by hand, a file the person may not download reads `Resource not found`, and nothing is sent.

:::

### Bulk sends

Give a list send a `category` (`newsletter`). It then carries the one-click `List-Unsubscribe` headers Gmail and Yahoo require, and skips recipients suppressed for that category. Set `BASE_URL` so the link carries your public address.

:::details Unsubscribe, suppression and headers

- One click suppresses the recipient for that category. Opening the link shows a confirm button, so a link scanner unsubscribes nobody. A token older than 90 days answers `404`.
- A suppressed recipient's step reads `skipped`, and the run goes on. A send without `category` is transactional and never skipped.
- `cc` and `bcc` are refused beside `category`, and `to` must be one address.
- `headers` takes `X-` headers, the `List-` headers, `Precedence`, `Auto-Submitted`, `In-Reply-To`, `References` and `Feedback-ID`. `validate` refuses others; a value with a line break fails the step.

:::

### Bounces, opens and counts

A provider reports bounces to a webhook. Verify it with the trigger's `auth`, and call `email/suppress`:

```yaml
automations:
  - name: provider-bounces
    trigger:
      type: webhook
      method: POST
      auth: { type: hmac, scheme: svix, secret: $env.MAIL_WEBHOOK_SECRET }
    actions:
      - name: recordBounce
        type: email
        operator: suppress
        props:
          address: '{{trigger.data.body.data.to}}'
          reason: bounce
          messageId: '{{trigger.data.body.data.message_id}}'
```

<!-- sovrium:options EmailSuppressActionSchema -->

`trackOpens: true` adds a one-pixel image, off by default: mention it in your privacy notice. `email/stats` returns `sent`, `opened`, `bounced`, `complained` and `unsubscribed` for a `campaign` or a category.

<!-- sovrium:options EmailStatsActionSchema -->

:::details When suppression is refused

- `email/suppress` and `email/unsuppress` are refused at validation behind a webhook without `auth`, a form submission, a `session` webhook or a `manual` trigger whose `requiredRole` is not an admin role, a `record` trigger on new rows of a table anyone can add rows to without signing in (its `create` permission is `all`, or a form open to everyone files into it), an `auth` trigger on `signUp`, `signIn` or `signOut` while `auth.allowSignUp` is `true`, and an inbound `email` trigger. A record trigger on updates alone, and an `auth` trigger on `emailVerified`, `invitationAccepted` or `passwordReset`, are accepted.
- The check follows `automation/call`: an automation one of these starts may not reach `email/suppress` through a call, directly or through further calls. Validation refuses the path, and the step refuses itself when it runs, judged on the automation that started the chain. A signed webhook, a schedule or an admin's manual automation can still call a helper that suppresses an address; otherwise let the recipient leave through the unsubscribe link.
- The suppression list is personal data: the account export lists it, and erasure deletes it.

:::

### Putting someone back on a list

`email/unsuppress` takes an address off the suppression list, for one category or, without `category`, every one:

```yaml
automations:
  - name: put-back-on-digest
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: putBack
        type: email
        operator: unsuppress
        props:
          address: '{{trigger.data.email}}'
          category: digest
```

<!-- sovrium:options EmailUnsuppressActionSchema -->

An admin does the same with `DELETE /api/admin/email/suppressions`, the address in a JSON body.

:::details When a lift is refused

- An entry recorded for a `bounce` or a `complaint` stays unless you set `force: true`. The step fails, or the route answers `409`, naming the reason.
- `email/unsuppress` is refused wherever `email/suppress` is, through `automation/call` included. An admin's manual automation can still call a helper that lifts an entry.
- Each lift is written to the audit log with the category, never the address.

:::

## Analytics: track

`analytics/track` emits a named event with properties, for notifications, metrics and other sinks.

```yaml
- name: trackSignup
  type: analytics
  operator: track
  props:
    event: user.signed_up
    properties:
      userId: '{{trigger.data.id}}'
      plan: '{{trigger.data.plan}}'
```

<!-- sovrium:options AnalyticsTrackActionSchema -->

There is no notifications block. A daily summary is an event, a `digest/collect`, and a `cron` automation that releases the batch and sends it.
