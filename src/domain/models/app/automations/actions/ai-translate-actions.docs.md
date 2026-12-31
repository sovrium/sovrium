# AI Translation

> Fill a record's other languages from its source language with one AI step, under the app's glossary and tone, without overwriting what a person wrote.

Use when the person asks: "translate each new product into French and German", "always write 'espace de travail' for workspace", "never translate our brand name".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported:
    [{ code: en, label: English }, { code: fr, label: Français }, { code: de, label: Deutsch }]
  translation:
    tone: Warm and plain; short sentences.
    formality: informal
    glossary: [{ term: workspace, translations: { fr: espace de travail } }] # the answer must use it
    exclude: [Sovrium] # never translated
tables:
  - name: products
    fields:
      - { id: 1, name: name, type: single-line-text, translatable: true }
      - { id: 2, name: description, type: long-text, translatable: true }
automations:
  - name: translate-product
    trigger: { type: record, table: products, events: [create] }
    actions:
      - name: translateProduct
        type: ai
        operator: translate
        props:
          table: products
          record: '{{trigger.data.record.id}}'
          fields: [name, description] # default: every translatable field
          to: [fr, de] # default: every other declared language
          maxCharacters: 20000
```

## Constraints

- `from` defaults to the default language. The step uses the instance's provider and model, local-first; it takes no `provider`, `model` or `connection`.
- The output lists `translated`, `reused`, `kept` and `skipped` (each `{ field, language }`, with a `reason` for the last two), plus `calls` and `characters`.
- An unchanged source, settings and model reuse the previous translation at no cost. Changing `AI_MODEL` makes translations stale.
- A value a person wrote, or changed since the step wrote it, is `kept` unless the step sets `replace: all`.
- Written like any `record/update` of the run: its permissions apply, a locked record refuses it, and nothing is written when nothing changes. Undone with the run's other writes under `onFailure: rollback`.
- `maxCharacters` (20,000 by default, 200,000 at most) caps the source text one run sends, and a run waits at most 120 seconds on the provider.
- A field holding a plain string holds the default language's text; with another `from`, it is skipped.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only` with no local model, the step fails and nothing leaves the machine.

## Constraints on refusals and skips

- Refused at start: an app with no languages, a table with no translatable field, a `fields` entry that is not translatable, an undeclared `from` or `to` language, `to` holding the source language, or two steps translating the same field into the same language from different sources.
- At run time, a missing table or record fails the step. A provider failure writes nothing.
- A translation that changes an excluded term, or skips a glossary term's required translation, is not written.
- Skip reasons: `no source text` (empty in the source language), `too long: 25000 characters over the 20000 limit`, `excluded term changed: "Sovrium"`, `glossary term not used: "workspace" must be "espace de travail"`, `no translation returned` (the provider answered with no text), `time limit reached: 120 seconds`.

## Constraints on what is sent

- Sent, per field and language: the field's text, the language names, the table and field names, the tone, the formality, and the glossary and excluded terms the text uses. Never the record's other fields, its id, an account, or a secret.
- Stored: a sha256 of the source, the settings and the value written, never the text.

## Prove it live

Add a product in English: its French and German values fill in, and the run's output lists each `{ field, language }` under `translated`.
