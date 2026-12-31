# Email & Notification Actions

> Send a transactional email from a running automation through the instance's SMTP settings, with record and request values shown safely.

Use when the person asks: "email the customer when the order is confirmed", "send me an email when a form comes in", "copy sales on the confirmation", "send a receipt".

## Operation

`add_automation` with `do: email`, `to` (an email detail or an address), `subject` and `message`, on `when: added`, `changed` or `schedule`:

```bash
sovrium op add_automation --json '{"name": "Confirm order", "entity": "Orders", "when": "added", "do": "email", "to": "Customer email", "subject": "Order {Reference} confirmed", "message": "Thanks for your order."}'
```

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: customer_email, type: email }
      - { id: 3, name: note, type: rich-text }
automations:
  - name: order-confirmation
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: orderConfirmation
        type: email
        operator: send
        props:
          to: '{{trigger.record.customer_email}}'
          subject: 'Order {{trigger.record.reference}} confirmed'
          body: |
            <p>Thanks for your order {{trigger.record.reference}}.</p>
            {{{safeHtml trigger.record.note}}}
          cc: [sales@riverside.example]
          replyTo: support@riverside.example
```

<!-- sovrium:options EmailSendActionSchema -->

## Constraints

- `to`, `subject` and `body` are required; `from` falls back to the configured sender.
- With no SMTP host set, a send is logged, not delivered, so a green run is not proof of delivery. Check the operator environment.
- A value placed in `body` is shown as text, with `<`, `>` and `&` escaped, so it cannot add a link or a layout. To keep rich text on purpose, use `{{{safeHtml value}}}`.
- `safeHtml` drops `class` and `id`, and adds `rel="noopener noreferrer nofollow"` to links.
- A templated `to`, `cc`, `bcc` or `replyTo` must be exactly one address; a second address or a `,` or `;` fails the step, and nothing is sent. A list written in the config is sent as written.
- `from` must be written in the config, as text or `$env.SENDER`; a templated `from` fails the step.
- A rendered template and attachments: see **Email Templates & Attachments**. A newsletter with unsubscribe links: see **Email Lists & Unsubscribes**. Bounces: see **Email Bounces & Suppression**. Events for metrics: see **Analytics Events**. In-app notifications and SMS: see **Notification Actions**.

## Prove it live

Add an order with your own address: the confirmation arrives, copied to sales. With no SMTP host, the server log shows the message instead.
