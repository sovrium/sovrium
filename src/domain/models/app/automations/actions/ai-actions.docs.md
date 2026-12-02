# AI Actions

> Six operators running AI work as automation steps: free-form generation, classification, structured extraction, an autonomous agent, audio transcription, and the translation of a record.

AI steps generate, classify, extract, transcribe or hand a task to an agent. The operator chooses the provider and model with `AI_PROVIDER`, `AI_MODEL` and `AI_BASE_URL`, local-first by default; a step only names a `connection` for credentials.

```yaml
- name: draftReply
  type: ai
  operator: generate
  props:
    systemPrompt: 'You are a concise support agent.'
    prompt: 'Draft a reply to: {{trigger.comment.body}}'
    responseFormat: text
    connection: anthropic-key
```

| Operator     | Does                                                             |
| ------------ | ---------------------------------------------------------------- |
| `generate`   | Produces free-form text, or JSON, from a prompt                  |
| `classify`   | Assigns an input to one of a fixed set of categories             |
| `extract`    | Pulls structured data matching a schema out of unstructured text |
| `agent`      | Invokes a configured agent to perform a multi-step task          |
| `transcribe` | Turns a stored audio recording into text                         |
| `translate`  | Fills a record's other languages from its default one            |

<!-- sovrium:options AiActionSchema -->

`responseFormat` is `text` by default, or `json`. **AI Translation** covers `translate`.

:::details When an AI step is refused at load

A step naming `provider` or `model` is refused, the message naming `AI_PROVIDER` or `AI_MODEL`: set those variables instead.

:::

## `classify`

`classify` answers one of the labels you wrote, so a branch can test it. It is always asked with temperature 0, so the same input gets the same label.

```yaml
- name: triage
  type: ai
  operator: classify
  props:
    input: '{{trigger.data.message}}'
    categories: [bug, billing, feature-request, spam]
    connection: openai-key
```

## `extract`

`extract` pulls an object matching a JSON Schema out of text. Turn a PDF into text first with a file action.

```yaml
- name: parseInvoice
  type: ai
  operator: extract
  props:
    input: '{{extractText.result}}'
    schema:
      type: object
      properties:
        total: { type: number }
        due_date: { type: string }
        vendor: { type: string }
        lines:
          type: array
          items:
            type: object
            properties:
              label: { type: string }
              amount: { type: number }
      required: [total, vendor]
    connection: openai-key
```

The output is the object itself: `{{steps.parseInvoice.total}}`, and `{{steps.parseInvoice.lines}}` for a `loop/each`.

It is always asked with temperature 0, so the same text gives the same object.

:::details When an extraction fails

- `schema` must be full JSON Schema (`type: object`, `properties`). A bare property map is not.
- A reply that is not a JSON object fails with `parse_error`; no half-extracted field reaches a later step. A `retry` policy asks again.
- The answer budget is 128 tokens plus 64 per declared property (the `items` properties for a list), at most 4096. A very wide schema can run out of it: split the extraction in two steps.

:::

## `transcribe`

`transcribe` turns a stored recording, or a video's audio track, into `text`, `language`, `durationSeconds` and `model` (plus `segments` with `timestamps: true`), on the operator's speech endpoint.

```yaml
- name: transcrire
  type: ai
  operator: transcribe
  props:
    source: '{{trigger.data.record.enregistrement}}'
    language: fr
    prompt: 'Dupont, SIRET, devis'
```

Keep the transcript with a `record/update` into a long-text field. `quality` picks `fast` or `accurate` (the default); `prompt` is a vocabulary hint.

:::details When a transcription is refused or retried

- A step naming `model` is refused; the operator maps tiers with `STT_MODEL_FAST`, `STT_MODEL_ACCURATE` and `STT_MODEL`.
- A file over `STT_MAX_FILE_BYTES`, a non-audio file, or a video without a usable audio track fails before anything is sent. A video is read up to 100 MiB.
- In a run started by hand, a recording she may not download reads `Resource not found`.
- A `5xx`, `408`, `429` or a timeout past `STT_TIMEOUT_MS` is retried under a `retry` policy; other refusals fail at once.

:::

## `agent`

`agent` hands a task to an agent declared under the app's agents, which plans several steps with its own tools. Set `maxSteps`: without it, termination depends on a model.

```yaml
- name: resolve
  type: ai
  operator: agent
  props:
    agent: support-resolver
    task: 'Resolve ticket {{trigger.data.id}} using the knowledge base.'
    context: { customerTier: '{{trigger.data.tier}}' }
    maxSteps: 8
    responseFormat: json
```

Each tool call really runs, inside the same run, after the agent's allowlist, role, limits and approval rule. A call that needs approval waits for a person, and the step lists it in `pendingApprovals`.

:::details What an agent may read

- With knowledge retrieval on, it reads its own knowledge base and the shared documents, never another agent's.
- In a run started by hand, it grounds only on records and fields the person may read. A run nobody started keeps the agent's declared reach.

:::

## When an AI step fails

The step reads `failed` with `<code>: <message>`: `rate_limit_exceeded`, `authentication_error`, `gateway_timeout`, `provider_unavailable`, `ai_not_configured`, `parse_error`, `invalid_tool`, `table_not_found`. With `continueOnError: true`, the next step reads `{{steps.<name>.error.message}}`.

:::details How retries apply

- Under `retry`, a rate limit, timeout, unavailable provider or malformed reply is attempted again; a rejected key fails at once.
- The AI service also repeats a transient provider failure a few times within one attempt, unless the step sets its own `timeout`.

:::

Where a model's answer has consequences (a refund, a message to a customer), put an approval step between the answer and the action.
