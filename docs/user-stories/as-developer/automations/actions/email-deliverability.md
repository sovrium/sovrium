# Action Type: Email — Deliverability

> **Feature Area**: Automations - Email Action
> **Schema**: `src/domain/models/app/automations/actions/email/send.ts`, `send-headers.ts`, `suppress.ts`, `unsuppress.ts`, `stats.ts`
> **Decisions**: DEC-880 (headers, category, one-click unsubscribe, suppression), DEC-881 (bounces and complaints, open tracking, counts), DEC-882 (the scheduled-broadcast recipe)
> **Sibling**: [email.md](email.md) — the `email/send` action itself, its recipients and its inline `body`

## US-AUTOMATIONS-ACTIONS-EMAIL-DELIVERABILITY: Email deliverability

**As a** developer sending newsletters and other bulk mail from an automation,
**I want to** add the headers mailbox providers require, give every recipient a one-click way to leave a list, stop mailing addresses that left, bounced or complained, put back on a list someone who asks to return, and count what a campaign achieved,
**so that** my app's mail keeps reaching inboxes and respects the people who asked to stop receiving it.

### Overview

Since February 2024 Gmail and Yahoo require bulk senders to carry a working one-click unsubscribe (RFC 8058, `List-Unsubscribe` + `List-Unsubscribe-Post`) and to stop mailing an address that unsubscribed. Mail services built for this (Mailchimp, Brevo, Postmark's broadcast streams, Amazon SES with its suppression list) all have the same three parts: the headers, an endpoint the mailbox provider POSTs to, and a suppression list every later send consults. `email/send` carries the three.

| Option / operator         | Meaning                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email/send` `headers`    | Extra headers, name to a value filled from the run. Accepted names: any `X-` header, the `List-` headers, `Precedence`, `Auto-Submitted`, `In-Reply-To`, `References`, `Feedback-ID`. Every other name — `From`, `To`, `Cc`, `Bcc`, `Subject`, `Reply-To`, `Content-Type` … — is refused by `validate`, naming the header. At most 20.                               |
| `email/send` `category`   | A literal slug (`newsletter`). Makes the message a bulk send: one recipient per message (`cc`/`bcc` refused), a managed `List-Unsubscribe` link signed for this recipient and category, and a suppression check before sending.                                                                                                                                      |
| `email/send` `campaign`   | A name grouping messages for counting (`broadcast-{{trigger.data.id}}`).                                                                                                                                                                                                                                                                                             |
| `email/send` `trackOpens` | Off by default. Adds a one-pixel image whose first load counts the message as opened.                                                                                                                                                                                                                                                                                |
| `email/suppress`          | Adds an address to the suppression list for one category or for all, with a reason (`bounce`, `complaint`, `unsubscribe`) and optionally the Message-ID it reports on. How a provider's bounce or complaint report reaches the engine: a signed webhook automation reads the report and calls this step. Refused by `validate` behind an unsigned webhook or a form. |
| `email/unsuppress`        | Takes an address off the suppression list: for one category, or (without `category`) every entry it has. A bounce or complaint entry is lifted only with `force: true`. Refused by `validate` where `email/suppress` is. Each lift is written to the audit log.                                                                                                      |
| `email/stats`             | Counts, for a campaign and/or a category, the messages sent, opened, bounced, complained about and unsubscribed from.                                                                                                                                                                                                                                                |

### Configuration

```yaml
automations:
  - name: monthly-newsletter
    trigger: { type: cron, expression: '0 9 1 * *' }
    actions:
      - name: members
        type: record
        operator: list
        props: { table: members }
      - name: mailEach
        type: loop
        operator: each
        props:
          items: '{{steps.members.records}}'
          actions:
            - name: mail
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: 'News for {{loop.item.name}}'
                body: '<p>This month at the club…</p>'
                category: newsletter
                campaign: 'newsletter-{{trigger.data.date}}'
                trackOpens: true
                headers:
                  X-Campaign: newsletter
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

### How it behaves

1. **The unsubscribe link.** With `category` set, the delivered message carries `List-Unsubscribe: <{base}/api/email/unsubscribe?token=…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, where `{base}` is `BASE_URL` (or the address the server listens on when it is unset). The token is signed by the server and names the recipient, the category and the message; it reveals nothing about other recipients and nothing a reader could forge.
2. **One click.** A `POST` to that address suppresses the recipient for that category and answers `200`. A `GET` — a person clicking the link, or a mail scanner following it — shows a page with a confirm button and changes nothing until the button posts. A forged token, a token whose signature does not match, or one older than 90 days answers `404` and changes nothing.
3. **Suppression.** Before a bulk send, the recipient (compared without case) is looked up for its category and for every category. A suppressed recipient is not mailed: the step is recorded as `skipped`, with the reason `recipient is suppressed for category "<category>"`, and the run continues. A send without `category` is transactional and never skipped. A bulk send goes to exactly one address, matched bare (`Ann <ann@example.com>` is looked up as `ann@example.com`); a `to` holding a list fails the step and nothing is sent. The same rules, and the header allow-list, hold for a send a code step or an agent dispatches, which never meets `validate`.
4. **Headers.** Accepted header values are filled from the run like any prop. A value that would end the header line (a carriage return or line feed, typically from a request) fails the step, naming the header, and nothing is sent. With `category` set, `List-Unsubscribe` and `List-Unsubscribe-Post` are the engine's: writing them in `headers` is refused by `validate`. Without `category`, an author may write their own (a `mailto:` unsubscribe, for instance).
5. **Bounces and complaints.** A provider reports them to a webhook; the automation verifies it with the webhook trigger's own `auth` (Svix, Stripe-style, HMAC — whatever the provider signs with) and calls `email/suppress`. Without `category`, the address is suppressed from every category, which is what a hard bounce or a spam complaint calls for. `validate` refuses `email/suppress` in an automation started by a webhook without `auth`, or by a form: a stranger must not be able to stop the app mailing someone. Behind a `session` webhook it also needs a `requiredRole` that is admin-equivalent (the built-in `admin`, or the role the app makes its admin): otherwise any signed-in member could stop the app mailing anyone. The check follows `automation/call`: an automation a form or a webhook without `auth` starts may not reach `email/suppress` through a call, directly or through further calls. `validate` refuses such a path, naming the starting automation and the step, and the step refuses itself when it runs, judged on the automation that started the chain, which also covers a call from a code step. A signed webhook, a schedule or an admin's manual automation can still call a helper that suppresses an address. Two more starts are refused, for both `email/suppress` and `email/unsuppress`, at validation and at run time, through calls as well: a `manual` trigger whose `requiredRole` is not an admin role (any member could start it), and a `record` trigger on the `create` event of a table anyone can add rows to without signing in, because its `create` permission is `all` or a form open to everyone files into it. A record trigger on updates alone, or on a table only signed-in people add rows to, is accepted. Two further starts are refused the same way: an `auth` trigger on `signUp`, `signIn` or `signOut` while self-registration is open (a stranger can register someone else's address before confirming it; `emailVerified`, `invitationAccepted` and `passwordReset` prove the address and are accepted), and every inbound `email` trigger (anyone who can mail the app writes the message). A `comment` trigger stays accepted: a signed-out visitor's comment starts no automation.
6. **Opens.** With `trackOpens: true`, the HTML part ends with `<img src="{base}/api/email/open/<token>" width="1" height="1" alt="">`. Loading it answers a transparent GIF with `Cache-Control: no-store` and counts the message as opened the first time; later loads, and loads with an unknown token, answer the same GIF and count nothing. Off by default: open tracking is a privacy choice, the manual says so, and the count is a lower bound (clients block or preload images).
7. **Counts.** `email/stats` returns `{ sent, opened, bounced, complained, unsubscribed }` for the messages whose `campaign` and/or `category` match. A bounce or complaint is counted when its `email/suppress` step names the Message-ID of a message the campaign sent; an unsubscribe is counted on the message whose link was used. Skipped recipients are not counted as sent.
8. **Personal data.** The suppression list is keyed by address and is personal data. The data export lists the categories the caller's address is suppressed from (`emailSuppressions`), and erasing the account hard-deletes every suppression entry of its address. The message counts keep no address.
9. **Putting someone back on a list.** `email/unsuppress` (an automation step) and `DELETE /api/admin/email/suppressions` (an admin, from the console or a script) take an address off the suppression list: a member who unsubscribed by mistake, or who asks to receive the digest again. With `category`, only the entry for that category is lifted; without it, every entry of the address is, the every-category one included. An entry recorded for a `bounce` or a `complaint` is lifted only with `force: true`: mailing an address that bounced or complained again harms the sender's reputation, so it must be a deliberate choice. Without `force`, a lift that would touch such an entry lifts nothing, and the step fails (the route answers `409`) naming the reason. An address with no entry lifts nothing and succeeds. The step is refused by `validate`, and refuses itself at run time, behind the same triggers as `email/suppress`: a stranger must not be able to re-subscribe someone. The route answers every caller but an admin who may make operational writes the `404` an unknown route gets. Each lift that took an entry off writes one audit-log entry naming who lifted it (the admin, or the automation and its run) and the category, never the address: the audit trail outlives an erasure.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                       | Status |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-001        | A send with a category carries a List-Unsubscribe link to the app's unsubscribe address and the one-click List-Unsubscribe-Post header                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-002        | A send without a category carries no List-Unsubscribe header                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-003        | After a one-click POST to the unsubscribe link, the next send of that category to that recipient is skipped and the run names the suppression                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-004        | A recipient who left one category still receives a send of another category                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-005        | A POST with a forged or altered token answers 404 and changes nothing, so the next send is still delivered                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-006        | A GET on the unsubscribe link shows a confirmation page and unsubscribes nobody until its button posts                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-007        | Accepted extra headers reach the delivered message with their values filled from the run                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-008        | Validate refuses a header the action owns or does not allow, a category beside cc, and a List-Unsubscribe header beside a category, naming the header or the rule                                                               | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-009        | A header value from run data containing a line break fails the step, naming the header, and nothing is sent                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-010        | The data export lists the categories the caller's address left, and erasing the account deletes them so a later send of that category is delivered                                                                              | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-011        | A bounce recorded by email/suppress from a signed webhook makes the next send of any category to that address skipped                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-012        | Validate refuses email/suppress in an automation started by a webhook without auth or by a form, naming the step                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-013        | With trackOpens the message carries one pixel of the app, and loading it twice counts one open in email/stats                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-014        | Without trackOpens the delivered message carries no image pointing at the app                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-015        | The open address with an unknown token answers the same transparent image and counts nothing                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-016        | email/stats counts a campaign's sent messages, a bounce linked by its Message-ID and an unsubscribe, and leaves a skipped recipient out of sent                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-017        | Validate refuses email/suppress behind a session webhook unless its requiredRole is admin-equivalent, naming the step and requiredRole                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-018        | A bulk send whose recipient is written with a display name is skipped when the bare address is suppressed                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-019        | A bulk send whose to is a list of addresses written in the config fails the step and nothing is sent                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-020        | A code step calling actions.email.send with a header name validate refuses fails and nothing is sent                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-021        | Validate refuses email/suppress inside a branch path of an automation started by a form, naming the step                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-022        | An email/unsuppress step an admin starts puts back an address that left a category: the next send of that category is delivered and email/stats counts it as sent                                                               | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-023        | Without force, email/unsuppress refuses to lift a bounce entry: the step fails naming the reason, the entry stays and the next send is still skipped; with force it is lifted                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-024        | Validate refuses email/unsuppress in an automation started by a webhook without auth or by a form, naming the step                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-025        | Each lift by email/unsuppress writes an audit-log entry naming the automation, its run and the category, and never the address                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-026        | DELETE /api/admin/email/suppressions lets an admin put an address back on a category, and the audit log names the admin and the category, never the address                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-027        | The suppression route answers a member and a caller with no session the 404 an unknown route gets, and lifts nothing                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-028        | The suppression route refuses a complaint entry without force with 409 naming the reason, keeps it, and lifts it with force                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-029        | Validate refuses an automation a form submission starts that reaches email/unsuppress through automation/call, naming the caller, the step and the action; an admin's manual automation calling the same helper lifts the entry | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-030        | Validate refuses an automation a form submission or a webhook without auth starts that reaches email/suppress through automation/call, naming the caller, the step and the action                                               | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-031        | An email/suppress step a code step reaches through a call, in an automation a webhook without auth starts, is refused when it runs and suppresses nobody                                                                        | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-032        | A signed webhook or a schedule may still reach email/suppress through automation/call, and the signed relay suppresses the address                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-033        | Validate refuses email/suppress and email/unsuppress behind a manual trigger whose requiredRole is not an admin role, directly or through automation/call, naming the step and requiredRole                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-034        | Validate refuses email/suppress started by the creation of a record in a table anyone can add rows to without signing in, through the records API or an open form, naming the table                                             | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-035        | A member who starts a manual automation open to members, whose code step calls an email/suppress helper, is refused when it runs and suppresses nobody                                                                          | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-036        | A leave request filed without signing in, whose record automation calls an email/suppress helper from a code step, is refused when it runs and suppresses nobody                                                                | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-037        | Validate refuses email/suppress and email/unsuppress behind an auth trigger on signUp, signIn or signOut while self-registration is open, directly or through automation/call, naming the events                                | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-038        | Validate refuses email/suppress and email/unsuppress behind an inbound email trigger, directly or through automation/call, naming the step and the action                                                                       | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-039        | A stranger who registers someone else's address, whose sign-up automation calls an email/suppress helper from a code step, is refused when it runs and suppresses nobody                                                        | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-040        | A message mailed to the app in someone else's name, whose inbound automation calls an email/suppress helper from a code step, is refused when it runs and suppresses nobody                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-REGRESSION | A developer sends a tracked bulk campaign, a recipient unsubscribes in one click, a provider reports a bounce, and the next send skips both while the counts add up                                                             | ✅     |

### Not in this story

- A visible unsubscribe link in the body (`{{unsubscribeUrl}}` in the template context): the header is what mailbox providers require.
- Click tracking: link rewriting changes the message body the author wrote; not planned.
- An engine-owned stats screen: counts are step output, written by the app wherever it shows them (the scheduled-broadcast recipe writes them on the broadcast row, [library-catalogue.md](../../cli/library-catalogue.md)).
- A token expiry under 90 days is not driven by E2E (it needs the clock); the token codec's unit tests hold it.

### E2E Spec File

- `specs/automations/actions/email-deliverability.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/email/send.ts`, `send-headers.ts`, `suppress.ts`, `unsuppress.ts`, `stats.ts`
- **Route contract**: `src/domain/models/api/admin/email/suppressions.ts`
- **Export contract**: `src/domain/models/api/auth/account/account.ts` (`accountExportEmailSuppressionSchema`)
- **Handler**: `src/application/use-cases/automations/action-handlers/email.ts`, over the `EmailSender` port (`src/application/ports/services/email-sender.ts`)
