# Templating: Translations and Locale

> **Feature Area**: Automations - Templating
> **Schema**: `src/domain/models/app/automations/actions/document/shared.ts` (`TemplateLocaleSchema`, the `locale` prop of every `document/*` generator and `email/send`), `src/domain/models/app/languages/` (`languages.translations`)
> **Decisions**: DEC-358 rule 4 (`{{t}}` and `locale`)
> **Related**: [helpers.md](helpers.md) (`formatCurrency` and `formatNumber` follow the same locale)

## US-AUTOMATIONS-TEMPLATING-TRANSLATIONS: Template translations

**As a** developer, **I want to** write `{{t 'invoice.title'}}` in a document or email template and
choose the language per step, or per recipient, **so that** one invoice template and one reminder
email serve every language my app speaks, from the same `languages.translations` my pages use.

### Overview

`{{t 'key'}}` prints the translation of `key` from `languages.translations`, in the **render's language**. That language is the step's `locale` prop — `document/generatePdf`, `generateImage`, `generateDocx`, `generateXlsx` (template mode) and `email/send` all take one — and, without it, the default language of `languages`.

- `locale` is a language **code** declared in `languages.supported` (`fr`, not `fr-FR`); that entry's `locale` (`fr-FR`) is what dates, numbers and amounts are formatted in.
- `locale` may be a template, `'{{trigger.data.lang}}'`, so each recipient gets their own language. A value that names no declared language renders in the default language; a literal one is refused by `validate`.
- A key missing in the render's language falls back to `languages.fallback`, then to the default language.
- A translation is text: it is escaped like any value.

| When                                                                               | Then                                                                                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A literal `locale` names no declared language                                      | `validate` refuses it: `automation "<name>" step "<step>": locale "pt" is not a declared language (en, fr)`                  |
| An asset or inline template's `{{t}}` names a key absent from the default language | `validate` refuses it: `template <where> translates "invoice.titel", which languages.translations.<default> does not define` |
| A template stored in a bucket names a key missing in every language                | the step fails: `translation "invoice.titel" is not defined in languages.translations`                                       |
| A template uses `{{t}}` and the app declares no `languages`                        | `validate` refuses it (asset or inline), the step fails otherwise: `{{t}} needs languages.translations`                      |

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    en: { invoice.title: Invoice, invoice.due: Due on }
    fr: { invoice.title: Facture, invoice.due: À régler le }
automations:
  - name: issue-invoice
    trigger:
      type: webhook
      method: POST
    actions:
      - name: renderInvoice
        type: document
        operator: generateDocx
        props:
          template: { asset: templates/invoice.docx }
          locale: '{{trigger.data.customerLanguage}}'
          data:
            invoice: '{{trigger.data}}'
          output:
            filename: 'invoice-{{trigger.data.number}}.docx'
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                           | Status |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-001        | t prints the translation of the key in the locale of the step                                                       | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-002        | Without a locale, t prints the translation of the default language                                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-003        | A locale read from run data gives each recipient of an email their own language                                     | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-004        | A key missing in the locale of the step falls back to the fallback language, then to the default language           | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-005        | The locale of the step also sets the month names formatDate prints                                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-006        | A templated locale that names no declared language renders in the default language                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-007        | A literal locale that names no declared language is refused by validate, naming the step and the declared languages | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-008        | An asset or inline template translating a key the default language lacks is refused by validate, naming the key     | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-009        | A translation holding markup is printed as text in an HTML template                                                 | ✅     |
| APP-AUTOMATION-TEMPLATING-TRANSLATIONS-REGRESSION | A developer issues the same invoice template in English and French and mails each customer in their own language    | ✅     |

### Implementation References

- **Lookup**: `src/domain/models/app/languages/translation-resolver.ts`, `locale-lookup-service.ts`
- **Literal-locale and static-key checks**: app-level rules beside the asset checks (they need `languages` and the asset contents)
