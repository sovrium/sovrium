# AI Fields

> The seven AI field types (ai-generate, ai-summary, ai-categorize, ai-extract, ai-sentiment, ai-tag and ai-translate) that compute a value from other fields with a language model.

An AI field computes its value with a language model from one or more `sourceFields`. It uses the model the operator sets in `AI_MODEL`, on the provider `AI_PROVIDER` selects.

```yaml
- { id: 2, name: summary, type: ai-summary, sourceFields: [transcript] }
```

| Type            | Produces                                                  |
| --------------- | --------------------------------------------------------- |
| `ai-generate`   | Free-form generated text from a prompt template.          |
| `ai-summary`    | A summary of the source fields.                           |
| `ai-categorize` | A single category chosen from a predefined list.          |
| `ai-extract`    | Structured data matching a JSON Schema.                   |
| `ai-sentiment`  | Sentiment analysis of the source text.                    |
| `ai-tag`        | Multiple tags chosen from an allow-list.                  |
| `ai-translate`  | A translation of one source field into a target language. |

To have a person approve each value before it is stored, see **Reviewed AI Values**.

## How a value arrives

A write stores a value computed locally at once, so the record is never blank. A background refinement then replaces it with the model's answer. Each field's `_aiCompute` entry reads `pending`, `refined`, `failed` or `skipped`, and a grid marks the unsettled ones.

**A value is not proof that a model produced it.** When the refinement never lands, the local value stays, and it reads like a model result. Check the status before an AI field decides anything.

A value you write into an AI field is kept as written and reads `skipped`. Sending the current value back unchanged, as an edit form does, is not writing it.

:::details Why a field is failed, skipped or slow

- **No provider configured**: the app boots, nothing refines, and each AI field reads `failed`, naming the missing provider.
- **A form default** is a written value: it reads `skipped`. Give an AI field no default if you want it refined. An upsert or overwriting import that types a value into the field does the same.
- **Pacing**: at most 4 refinements reach the provider at once, and on a hosted provider at most 600 start per minute (`AI_CHAT_RATE_WINDOW`). One signed-in person's writes start at most 500 per window; visitors count as one person. A bulk write refines over a few minutes, and no row is dropped.
- **The database refuses the refined value** (a constraint of your own on the column): the field reads `failed` and keeps its local value. The server log names the table, field, record and error code.
- **The source changes mid-refinement**: that refinement is discarded and the field is refined again.
- **A write clears every source**: the field empties and loses its status; nothing is sent.
- **A record in the trash** is not sent; it refines at the next start after it is restored.
- **After a restart**, owed refinements resume, except for a field since switched to `computeOn: manual` (marked skipped) or a deleted record.
- Removing, renaming, retyping a field or switching it to `computeOn: manual` takes effect at the next start. A manual field keeps exactly what was written.

:::

:::details When an AI field is refused

- A field that carries `model` is refused at load. The model is the operator's `AI_MODEL`.
- An `ai-translate` with more than one source field. Translate each field into its own AI field.

:::

## `ai-generate`

Free-form text from a prompt template. `{{fieldName}}` inserts a source field as the record shows it (a checkbox as `true` or `false`).

<!-- sovrium:options AiGenerateFieldSchema -->

```yaml
- id: 1
  name: product_blurb
  type: ai-generate
  sourceFields: [name, features]
  prompt: 'Write a two-sentence blurb for {{name}}, highlighting {{features}}.'
  temperature: 0.4
```

## `ai-summary`

A summary of the source fields. Until the model answers, it holds the source trimmed and cut to `maxLength`.

<!-- sovrium:options AiSummaryFieldSchema -->

:::details Why some AI fields take no temperature

- `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` and `ai-translate` are always asked with temperature 0, so the same source gets the same answer. `temperature` and `maxTokens` there are refused; only `ai-generate` and `ai-summary` take them.

:::

## `ai-categorize`

One category from a predefined list. A category outside the list is never stored.

<!-- sovrium:options AiCategorizeFieldSchema -->

```yaml
- id: 3
  name: ticket_category
  type: ai-categorize
  sourceFields: [subject, body]
  categories: [billing, bug, feature-request, other]
```

## `ai-extract`

Structured data matching a JSON Schema, pulled out of unstructured text.

<!-- sovrium:options AiExtractFieldSchema -->

```yaml
- id: 4
  name: invoice_data
  type: ai-extract
  sourceFields: [raw_text]
  schema: { type: object, properties: { total: { type: number } } }
```

## `ai-sentiment`

The sentiment of the source text.

<!-- sovrium:options AiSentimentFieldSchema -->

```yaml
- { id: 5, name: mood, type: ai-sentiment, sourceFields: [review] }
```

## `ai-tag`

Several tags from an allow-list.

<!-- sovrium:options AiTagFieldSchema -->

```yaml
- id: 6
  name: topics
  type: ai-tag
  sourceFields: [body]
  tags: [pricing, onboarding, performance, security]
```

## `ai-translate`

A translation of exactly one source field into a target language.

<!-- sovrium:options AiTranslateFieldSchema -->

```yaml
- {
    id: 7,
    name: description_fr,
    type: ai-translate,
    sourceFields: [description],
    targetLanguage: fr,
  }
```
