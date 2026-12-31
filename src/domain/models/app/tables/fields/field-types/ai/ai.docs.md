# AI Fields

> The seven AI field types, from ai-generate to ai-translate, that compute a value from other fields with a language model.

Use when the person asks: "summarise each call transcript", "sort support tickets into categories automatically", "translate the description into French", "tell me if each review is positive", "write a blurb for each product".

## Operation

No operation ships for this yet: an AI field needs an AI provider, so `add_field` has no AI kind. Edit the config below.

## Config

```yaml
- { id: 1, name: transcript, type: long-text }
- { id: 2, name: summary, type: ai-summary, sourceFields: [transcript] } # trimmed source until the model answers
- {
    id: 3,
    name: blurb,
    type: ai-generate,
    sourceFields: [transcript],
    prompt: 'Two sentences on {{transcript}}.',
    temperature: 0.4,
  }
- {
    id: 4,
    name: category,
    type: ai-categorize,
    sourceFields: [transcript],
    categories: [billing, bug, feature-request, other],
    computeOn: create,
  }
- {
    id: 5,
    name: invoice_data,
    type: ai-extract,
    sourceFields: [transcript],
    schema: { type: object, properties: { total: { type: number } } },
    computeOn: create,
  }
- { id: 6, name: mood, type: ai-sentiment, sourceFields: [transcript] }
- {
    id: 7,
    name: topics,
    type: ai-tag,
    sourceFields: [transcript],
    tags: [pricing, onboarding, security],
    computeOn: both,
  }
- {
    id: 8,
    name: transcript_fr,
    type: ai-translate,
    sourceFields: [transcript],
    targetLanguage: fr,
    computeOn: both,
  }
```

### `ai-generate`

<!-- sovrium:options AiGenerateFieldSchema -->

### `ai-summary`

<!-- sovrium:options AiSummaryFieldSchema -->

### `ai-categorize`

<!-- sovrium:options AiCategorizeFieldSchema -->

### `ai-extract`

<!-- sovrium:options AiExtractFieldSchema -->

### `ai-sentiment`

<!-- sovrium:options AiSentimentFieldSchema -->

### `ai-tag`

<!-- sovrium:options AiTagFieldSchema -->

### `ai-translate`

<!-- sovrium:options AiTranslateFieldSchema -->

## Constraints

- The model is the operator's `AI_MODEL`, on the provider `AI_PROVIDER` selects. Refused at load: a field carrying `model`.
- `computeOn` (`create`, `update` or `both`) is required on `ai-categorize`, `ai-extract`, `ai-tag` and `ai-translate`.
- `{{fieldName}}` in a `prompt` inserts a source field as the record shows it (a checkbox as `true` or `false`).
- `ai-categorize` never stores a category outside `categories`; `ai-tag` picks several from `tags`; `ai-extract` returns data matching its JSON Schema.
- `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` and `ai-translate` are always asked at temperature 0 (with none on a model that refuses one), so the same source gets the same answer. Refused on them: `temperature` and `maxTokens` (only `ai-generate` and `ai-summary` take them).
- Refused: an `ai-translate` with more than one source field. Translate each field into its own AI field.
- A value is computed locally first, then refined by the model; check its status before it decides anything: **AI Field Status and Refinement**.
- A person approving each value before it is stored: **Reviewed AI Values**.

## Prove it live

With `AI_PROVIDER` set, a new record's `_aiCompute.summary` reads `pending`, then `refined`, and `summary` holds the model's answer.
