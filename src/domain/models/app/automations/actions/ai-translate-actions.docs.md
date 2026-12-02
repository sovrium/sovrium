# AI Translation

> Fill a record's other languages from its source language with one AI step, under the app's glossary and tone, without overwriting what a person wrote.

`ai/translate` fills the other languages of a record's translatable fields from its source language, following `languages.translation` (tone, formality, glossary, terms never translated). It usually runs from a record trigger.

```yaml
- name: translateProduct
  type: ai
  operator: translate
  props:
    table: products
    record: '{{trigger.data.record.id}}'
    fields: [name, description]
    to: [fr, de]
    maxCharacters: 20000
```

`fields` defaults to every translatable field, `from` to the default language, `to` to every other declared language. The step uses the instance's provider and model, local-first; it takes no `provider`, `model` or `connection`.

The output lists `translated`, `reused`, `kept` and `skipped` (each `{ field, language }`, with a `reason` for the last two), plus `calls` and `characters`.

## The settings it follows

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
  translation:
    tone: Warm and plain; short sentences.
    formality: informal
    glossary:
      - term: workspace
        translations: { fr: espace de travail } # the answer must use it
    exclude: [Sovrium] # never translated
```

A translation that changes an excluded term, or skips a glossary term's required translation, is not written.

## What it reuses and keeps

An unchanged source, settings and model reuse the previous translation at no cost. A value a person wrote, or changed since the step wrote it, is `kept` unless the step sets `replace: all`.

:::details What is sent and stored

- Sent, per field and language: the field's text, the language names, the table and field names, the tone, the formality, and the glossary and excluded terms the text uses. Never the record's other fields, its id, an account, or a secret.
- Stored: a sha256 of the source, the settings and the value written, never the text. Changing `AI_MODEL` makes translations stale.
- Written like any `record/update` of the run: its permissions apply, a locked record refuses it, and nothing is written when nothing changes.
- Undone with the run's other writes under `onFailure: rollback`.

:::

## Why a field is skipped

| Reason                                                            | Means                                     |
| ----------------------------------------------------------------- | ----------------------------------------- |
| `no source text`                                                  | The field is empty in the source language |
| `too long: 25000 characters over the 20000 limit`                 | Sending it would pass `maxCharacters`     |
| `excluded term changed: "Sovrium"`                                | The answer did not keep an excluded term  |
| `glossary term not used: "workspace" must be "espace de travail"` | The answer ignored a glossary term        |
| `no translation returned`                                         | The provider answered with no text        |
| `time limit reached: 120 seconds`                                 | The run's time on the provider was spent  |

`maxCharacters` (20,000 by default, 200,000 at most) caps the source text one run sends, and a run waits at most 120 seconds on the provider.

:::details When a translation step is refused

- At start: an app with no languages, a table with no translatable field, a `fields` entry that is not translatable, an undeclared `from` or `to` language, `to` holding the source language, or two steps translating the same field into the same language from different sources.
- At run time: a missing table or record fails the step. A provider failure writes nothing.
- A field holding a plain string holds the default language's text; with another `from`, it is skipped.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only` with no local model, the step fails and nothing leaves the machine.

:::
