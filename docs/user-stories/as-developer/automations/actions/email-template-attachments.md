# Action Type: Email — Templates and Attachments

> **Feature Area**: Automations - Email Action
> **Schema**: `src/domain/models/app/automations/actions/email/send.ts`
> **Decisions**: DEC-330 (templates and the trust model), DEC-328 (shared contracts), DEC-329 and DEC-332 (escaping), DEC-355 (file references from run data, `$name` in templates)
> **Sibling**: [email.md](email.md) — the `email/send` action itself, its recipients and its inline `body`

## US-AUTOMATIONS-ACTIONS-EMAIL-TEMPLATE-ATTACHMENTS: Email template attachments

**As a** developer, **I want to** send an `email/send` message from a stored HTML template filled
with my data, with a plain-text part and the documents a previous step generated attached,
**so that** an automation mails a client their invoice or contract in a properly laid-out message.

### Overview

Beside its `body`, recipients and subject ([email.md](email.md)), `email/send` takes four optional props:

| Prop          | Shape                                                               | Meaning                                                                                                                               |
| ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `template`    | `{ asset: <path> }` \| `{ key, bucket? }` \| `{ inline: <string> }` | The HTML body, rendered from a template instead of written in `body`. Exactly one of `body` and `template`.                           |
| `data`        | an object                                                           | The template's whole context, as in the `document` family: the template reads `{{invoice.number}}`, never `{{trigger.data.…}}`.       |
| `text`        | a template source, like `template`                                  | The plain-text part, rendered from the same `data` without HTML escaping. Without it, the plain-text part is derived from the HTML.   |
| `attachments` | a list of file references, or one template resolving to a list      | Files attached to the message: `{ step: <name> }`, a key, `{ key, bucket }`, `{ asset }`, `{ record: { table, id, field, index? } }`. |

`template`, `data` and `text` go together: `data` and `text` are refused without `template`.

**Trust follows the author** (DEC-330). A template read from `assets`, or written in the config as `template: { inline }`, was written by the operator and ships with the config, so its markup is cleaned with an email-safe allowlist that **keeps inline `style`** and the table layout attributes email clients need. A template read from a bucket — which anyone allowed to write to that bucket could have replaced — is cleaned like `body`, which removes `style`. Whatever the template's origin, a value from `data` is escaped where it lands; rich text from data goes through `{{{safeHtml value}}}`.

**Where an attachment may come from follows the author too.** Every form above is accepted when it is written in the config. A list that arrives with the run's data — `attachments: '{{trigger.data.files}}'`, a webhook body, a form, a record — may only name the files this run produced (`{ step }`, or the key of a temporary file a step of this run wrote): the people who send the app data never choose which bucket, asset, record or URL is mailed out ([automation-template-injection.md](../../security/automation-template-injection.md)).

**A template's `$name` reads the action template's variables.** When `email/send` is the body of a named action template (`actions[]`), its inline `template` may use the template's variables exactly like its other props: `$event` renders the value the caller passed, or the variable's default.

**Attachments travel whole or not at all**: if one cannot be read, the step fails and nothing is sent. **A message carries at most 15 MB of attachments** (15 × 1024 × 1024 bytes, the files' own sizes added up — about 20 MB once encoded for mail, under what the large mail providers accept): above that, the step fails with an error naming the limit, and nothing is sent. Larger files belong behind a link to a bucket.

### Configuration

```yaml
automations:
  - name: mail-invoice
    trigger:
      type: webhook
      method: POST
    actions:
      - name: renderInvoice
        type: document
        operator: generatePdf
        props:
          template: { asset: templates/invoice.html }
          data: { invoice: '{{trigger.data}}' }
          output: { filename: 'invoice-{{trigger.data.number}}.pdf' }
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

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                   | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-EMAIL-SEND-009          | An inline `template` filled from `data` becomes the HTML body of the delivered message                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-010          | A value from `data` that contains a link or markup is shown as text in a templated message                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-011          | A template read from `assets` keeps its inline `style` and table layout attributes in the delivered message                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-012          | A template read from a bucket loses its inline `style` but keeps its text and structure                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-013          | `text` renders the plain-text part of the message from the same `data`                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-014          | A file produced by a previous step is attached under its filename and content type, with its full size                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-015          | A file in a bucket and the file in a record's attachment field are attached alongside each other                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-016          | An attachment that cannot be read fails the step and no message is sent                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-017          | A step setting both `body` and `template`, or `data` without `template`, is refused by `validate`                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-018          | An inline `template` keeps its inline `style` like an asset template, while the same layout read from a bucket loses it                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-019          | Attachments adding up to more than 15 MB fail the step with an error naming the limit, and no message is sent                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-020          | An inline `template` inside a named action template renders its `$name` variables, whether an automation calls it directly or an AI client starts, over MCP, a manual automation that calls it                                              | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-021          | An inline `template` inside a named action template renders its `$name` variables when the template is called from a `path` branch or a `loop` body                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-022          | A run someone started by hand mails no file stored in a table field's bucket, as an attachment or as the message's template, when named by key, and fails with `Resource not found` exactly as for a key nothing holds; no message is sent  | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-023          | A calendar invite a previous step built is attached when named by its step (`{ step: invite }`) or by its file template (`'{{steps.invite.file}}'`), inside a loop too, and the run history shows the attached file by its key and filename | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-SEND-REGRESSION-3 | A developer mails a client a templated message with a plain-text part and two attached documents, and data cannot add markup                                                                                                                | ✅     |

### Not in this story

Templated subjects, CSS inlining from a `<style>` block, shared layouts and the derived plain-text part are in [email-rendering.md](email-rendering.md); the console preview is in `as-business-admin/admin/console/dashboard/templates-preview.md`.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/email/send.ts`
- **Shared contracts**: `src/domain/models/app/automations/actions/document/shared.ts` (`TemplateSourceSchema`, `FileRefListSchema`)
- **Port**: `EmailSender` (`src/application/ports/services/email-sender.ts`)
