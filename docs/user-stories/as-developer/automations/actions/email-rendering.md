# Action Type: Email — Rendering

> **Feature Area**: Automations - Email Action
> **Schema**: `src/domain/models/app/automations/actions/email/send.ts` (`subject`, `inlineCss`, `locale`, `allowedLinkSchemes`)
> **Decisions**: DEC-359 (this story), DEC-330 (templates and the trust model), DEC-332 (escaping), DEC-1100 (the dropped-link notice), DEC-1101 (link schemes); `juice` in ADR-040 D6
> **Siblings**: [email.md](email.md) (the action), [email-template-attachments.md](email-template-attachments.md) (templates and attachments)

## US-AUTOMATIONS-ACTIONS-EMAIL-RENDERING: Email rendering

**As a** developer,
**I want to** write my email's subject as a template, style it with a `<style>` block and a shared layout, and get a readable plain-text part without writing one,
**so that** a templated email looks the same in Gmail, Outlook and Apple Mail as in my editor, and reads well in a text-only client.

### Overview

This story extends a templated `email/send` (one with `template`):

- **`subject` as a template.** A `subject` written as a string is filled by the run: `'Invoice {{trigger.data.number}}'`. Written as a template source — `{ inline }`, `{ asset }` or `{ key, bucket? }` — it is rendered from `data`, like the body, with its helpers, partials and translations, and never HTML-escaped (`Dupont & Fils` stays `Dupont & Fils`). A templated subject needs `template`.
- **A better derived plain-text part.** Without `text`, the plain-text part is derived from the delivered HTML: a link reads `label (url)` — just `url` when the label is the URL —, a simple table is one line per row with its cells joined by `|`, paragraphs and line breaks are kept, and the content of `<style>`, `<script>` and `<head>` never appears.
- **CSS inlining.** Most mail clients ignore `<style>` blocks, so `inlineCss` (default `true`, for asset and inline templates) copies each rule onto the elements it matches as a `style` attribute, before the message is cleaned. The `<style>` block itself is **never delivered**, inlined or not. The inlined declarations then go through the email profile of the sanitizer, so a property it refuses (`position`, `url()`, `expression`, `var()`…) is dropped whether it came from a `style` attribute or a `<style>` rule. Inlining never fetches anything: a `<link rel="stylesheet">` is removed, not followed. A bucket template loses every style (DEC-330).
- **Link schemes.** The email cleaner keeps a link's address only for `http:`, `https:` and `mailto:`; any other scheme loses its `href`, and the plain-text part derived from the HTML loses it too. A link dropped this way is **named in the step's run log**: one `warn` entry per link, giving its scheme and its text, so a desktop deep link (`sovrium://…`) that vanished from a message is visible on the run instead of silent. The message is still sent and the step still succeeds. This holds for a template and for an inline `body` alike (DEC-1100).
- **Allowing a scheme.** `allowedLinkSchemes: [sovrium]` adds schemes to the three defaults for one step, whether it sends a template or an inline `body`: a `sovrium://` link keeps its address in the HTML and in the derived text part, while a scheme on neither list is still dropped and named in the log. Each name is a scheme without its colon. `javascript`, `data` and `vbscript` are refused by `validate`, and by the cleaner whatever the list says. The list never reaches the rich-text profile pages are rendered with.
- **Shared layouts.** A layout partial (`{{#> layouts/email}}…{{/layouts/email}}`, see [partials-and-layouts.md](../templating/partials-and-layouts.md)) frames every email of an app the same way; its `<style>` block is inlined like the template's own.

### Configuration

```yaml
assets:
  - path: layouts/email.hbs
  - path: templates/invoice-email.html
automations:
  - name: mail-invoice
    trigger:
      type: webhook
      method: POST
    actions:
      - name: mailInvoice
        type: email
        operator: send
        props:
          to: '{{trigger.data.customerEmail}}'
          subject: { inline: 'Invoice {{invoice.number}} — {{formatCurrency invoice.total "EUR"}}' }
          template: { asset: templates/invoice-email.html }
          data:
            invoice: '{{trigger.data}}'
```

### Errors

The refusal of 011 reads `email/send takes exactly one of \`body\` and \`template\`; \`data\`, \`text\`, a templated \`subject\`, \`inlineCss\` and \`locale\` require \`template\``.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                        | Status |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-001        | A subject written as a template is rendered from data with its helpers and is never HTML-escaped                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-002        | A subject written as a string beside a template still reads the values of the run                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-003        | The derived plain-text part writes a link as its label followed by its address                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-004        | The derived plain-text part writes a simple table as one line per row, its cells joined by a bar                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-005        | The derived plain-text part keeps the paragraphs and never shows the content of a style or script block                                                                          | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-006        | The rules of a style block are inlined onto the elements they match, and the style block itself is not delivered                                                                 | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-007        | inlineCss false delivers the message without the style block and without inlining its rules                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-008        | An inlined declaration the email sanitizer refuses is not delivered, while the allowed ones are                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-009        | A stylesheet the template links to is never requested, and the link is not delivered                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-010        | Two automations sharing a layout partial deliver their messages inside the same frame, its styles inlined                                                                        | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-011        | A templated subject, inlineCss or locale without a template is refused by validate                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-012        | A link the email cleaner drops for its scheme is named in the run log with its scheme and its text, and the message is still sent                                                | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-013        | A link dropped for its scheme from an inline body is named in the run log, and a message whose links are all kept logs nothing                                                   | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-014        | A scheme named in allowedLinkSchemes keeps its links in the delivered message, beside the default ones                                                                           | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-015        | allowedLinkSchemes naming javascript, data or vbscript is refused by validate                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-016        | allowedLinkSchemes applies to an inline body too, and a scheme it does not name still loses its address and is named in the run log, while the scheme it names raises no warning | ✅     |
| APP-AUTOMATION-ACTION-EMAIL-RENDERING-REGRESSION | A developer mails a styled invoice inside a shared layout, with a templated subject and a readable plain-text part                                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/email/send.ts`
- **Inliner**: `juice` (`juice/client`, the synchronous call only — no `juiceResources`, no remote fetch), wrapped at one call site (ADR-040 D6)
- **Sanitizer**: `sanitizeRichTextHTML(input, { profile: 'email' })` — inlining runs BEFORE it
- **Dropped-link notice**: reported by the one canonical sanitizer module (`src/domain/kernel/sanitize/html-sanitization.ts`), never by a second parser; the step writes it to its `logs` (DEC-1100)
- **Allowed link schemes (014, 016)**: the schema key is on `send.ts` and refuses the scripting schemes; the email profile of `sanitizeRichTextHTML` takes the step's extra schemes, for a template and an inline body alike (DEC-1101)
- **Template-context skip table**: `subject.inline` is template text the run must not pre-render (DEC-328 rule 6)
