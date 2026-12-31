# Email Lists & Unsubscribes

> Send a newsletter or other list email with the one-click unsubscribe Gmail and Yahoo require, skip people who left, and count opens and bounces per campaign.

Use when the person asks: "send the monthly newsletter", "add an unsubscribe link", "stop emailing people who unsubscribed", "how many opened the campaign?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: subscribers
    fields: [{ id: 1, name: email, type: email }]
automations:
  - name: monthly-newsletter
    trigger:
      { type: cron, expression: 'on the 1st of every month at 09:00', timezone: Europe/Paris }
    actions:
      - { name: people, type: record, operator: list, props: { table: subscribers } }
      - name: send
        type: loop
        operator: each
        props:
          items: '{{people.records}}'
          actions:
            - name: mail
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}' # one address
                subject: 'News from Riverside Studio'
                body: '<p>This month at the studio.</p>'
                category: newsletter # adds List-Unsubscribe, skips the suppressed
                trackOpens: true
      - name: figures
        type: email
        operator: stats
        props: { category: newsletter }
```

<!-- sovrium:options EmailStatsActionSchema -->

## Constraints

- A send with a `category` carries the one-click `List-Unsubscribe` headers and skips recipients suppressed for that category. Set `BASE_URL` so the link carries your public address.
- One click suppresses the recipient for that category. Opening the link shows a confirm button, so a link scanner unsubscribes nobody. A token older than 90 days answers `404`.
- A suppressed recipient's step reads `skipped`, and the run goes on. A send without `category` is transactional and never skipped.
- Refused beside `category`: `cc` and `bcc`. `to` must be one address.
- `headers` takes `X-` headers, the `List-` headers, `Precedence`, `Auto-Submitted`, `In-Reply-To`, `References` and `Feedback-ID`. `validate` refuses others; a value with a line break fails the step.
- `trackOpens: true` adds a one-pixel image, off by default: mention it in your privacy notice.
- `email/stats` returns `sent`, `opened`, `bounced`, `complained` and `unsubscribed` for a `campaign` or a category.

## Prove it live

Run it with your own address as the only subscriber: the email shows an unsubscribe action in the mail client; after you click it, the next run reads `skipped` for you and `email/stats` counts one `unsubscribed`.
