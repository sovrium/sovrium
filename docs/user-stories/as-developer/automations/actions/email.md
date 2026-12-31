# Action Type: Email

> **Feature Area**: Automations - Email Action
> **Schema**: `src/domain/models/app/automations/actions/email/index.ts`

## US-AUTOMATIONS-ACTIONS-EMAIL: Email Action

**As a** developer,
**I want to** configure email actions with the `send` operator,
**so that** automations can send emails via the configured SMTP transport.

### Overview

The email action sends emails using the application's configured SMTP transport. It supports template variable substitution in all fields (to, subject, body), enabling dynamic email content based on trigger data and previous step results. The body supports HTML for rich formatting.

### Configuration

```yaml
automations:
  - name: welcome-flow
    trigger:
      type: auth
      events: [signUp]
    actions:
      - name: sendWelcome
        type: email
        operator: send
        props:
          to: '{{trigger.data.user.email}}'
          subject: 'Welcome to Our Platform, {{trigger.data.user.name}}!'
          body: |
            <h1>Welcome!</h1>
            <p>Hi {{trigger.data.user.name}}, thanks for joining.</p>
            <p>Get started by visiting your <a href="https://app.example.com/dashboard">dashboard</a>.</p>
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                              | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-EMAIL-SEND-001 | Email action sends via configured SMTP                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-002 | Email action supports optional cc, bcc, and replyTo fields                                                             | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-003 | Email action body supports HTML content for rich formatting                                                            | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-004 | A `to` value from run data that names more than one address fails the step and nobody receives the message             | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-005 | A `cc`, `bcc` or `replyTo` value from run data must be exactly one address, including each item of a list              | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-006 | A `from` that takes its value from run data fails the step, while a `from` written in the config sends as written      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-007 | A value from run data placed in the body is shown as text, so it cannot add a link, an image or markup to the message  | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-008 | `{{{safeHtml value}}}` places rich text from run data in the body with its formatting kept and anything unsafe removed | ✅     |

### Values from run data cannot steer the message (004–008)

> **Status**: `[x]` Complete. Decision: DEC-332.

An `email/send` step is routinely fed text nobody on the team wrote: a webhook body, a public form submission, a record a member edited. It must not choose who receives the message, who it is from, or what the operator's own domain appears to say.

The rules the specs pin:

1. **An address field rendered from run data names exactly the addresses its template declares.** Each address in `to`, `cc`, `bcc` and `replyTo` — and each item of a `cc`/`bcc`/`replyTo` list — is checked with the canonical `isValidEmail` once rendered; a value substituted from run data that contributes a separator (`,` `;`) or a second address fails the step with an error naming the field, and **nothing is sent** (no partial delivery to the valid half). A literal list written in the config (`cc: [a@x.example, b@x.example]`, or a comma list typed as literal text) is unaffected.
2. **`from` is the operator's.** A `from` written in the config — literal text or a `$env.` reference — sends exactly as written, display name included. A `from` whose value comes from run data fails the step. The check runs when the step runs, not at `validate`: ADR-039 allows refusing a config that loads only after a release of deprecation.
3. **Body values are text.** A value interpolated into `body` is HTML-escaped where it lands, whether written `{{value}}` or `{{{value}}}`; the markup written in the config itself renders (headings, paragraphs, the config's own links). `&` is escaped once in the HTML and appears verbatim in the plain-text part; the subject is never escaped.
4. **Rich text from data is opt-in and sanitized.** `{{{safeHtml value}}}` places a value's HTML with the canonical `sanitizeRichTextHTML` applied — formatting kept, scripts removed — the helper DEC-329 names for every template.

A config that means to place markup from data in its message wraps the value in `safeHtml`.

### Custom headers for bulk sends

Extra `headers`, a `category` that makes a message a bulk send with a managed one-click unsubscribe, bounce and complaint suppression, opt-in open tracking and campaign counts (DEC-880) are specified in [email-deliverability.md](email-deliverability.md).

### Not offered: a related user's address

Reading the `.email` of a related-user (created-by or relationship) field in a record trigger is not offered (DEC-052). `APP-AUTOMATION-ACTION-EMAIL-SEND-001` covers templating `to` from trigger data.

### E2E Spec File

- `specs/automations/actions/email.spec.ts` (001–008, all folded into `APP-AUTOMATION-ACTION-EMAIL-SEND-REGRESSION`)
- Cross-cutting siblings for URLs, responses and JSON bodies: [`../../security/automation-template-injection.md`](../../security/automation-template-injection.md)

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/email/send.ts`
- **Index**: `src/domain/models/app/automations/actions/email/index.ts`
