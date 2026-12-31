# AI Actions

> Run AI work as an automation step: generate text or JSON from a prompt, or sort an input into one of your categories, on the operator's local-first provider.

Use when the person asks: "draft a reply to each new comment", "sort incoming messages into bug, billing or spam", "write a summary of the ticket", "tag each request automatically".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tickets
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: category, type: single-line-text },
      ]
automations:
  - name: triage-ticket
    trigger: { type: record, table: tickets, events: [create] }
    actions:
      - name: triage
        type: ai
        operator: classify # always temperature 0: same input, same label
        props:
          input: '{{trigger.record.title}}'
          categories: [bug, billing, feature-request, spam]
      - name: draftReply
        type: ai
        operator: generate
        props:
          systemPrompt: 'You are a concise support agent.'
          prompt: 'Draft a reply to: {{trigger.record.title}}'
          responseFormat: text # or json
```

<!-- sovrium:options AiActionSchema -->

## Constraints

- Six operators: `generate` (free-form text, or JSON, from a prompt), `classify` (one of a fixed set of categories), `extract` (see **AI Extraction**), `agent` (see **AI Agent Step**), `transcribe` (see **AI Transcription**), `translate` (see **AI Translation**).
- The operator chooses the provider and model with `AI_PROVIDER`, `AI_MODEL` and `AI_BASE_URL`, local-first by default; a step only names a `connection` for credentials.
- Refused at load: a step naming `provider` or `model`, the message naming `AI_PROVIDER` or `AI_MODEL`. Set those variables instead.
- `responseFormat` is `text` by default, or `json`.
- `classify` answers one of the labels you wrote, so a branch can test it. It is always asked with temperature 0 (with none on a model that refuses one), so the same input gets the same label.
- Where a model's answer has consequences (a refund, a message to a customer), put an approval step between the answer and the action.

## Constraints on failures

- A failed step reads `failed` with `<code>: <message>`: `rate_limit_exceeded`, `authentication_error`, `gateway_timeout`, `provider_unavailable`, `ai_not_configured`, `parse_error`, `answer_limit_reached`, `invalid_tool`, `table_not_found`.
- An answer cut at its limit before it can be used fails with `answer_limit_reached`, naming `AI_MAX_TOKENS`, or the step's own `maxTokens`: raise it. A model that thinks first spends that limit on its thinking too. A generated text that is only shortened is kept.
- With `continueOnError: true`, the next step reads `{{steps.<name>.error.message}}`.
- Under `retry`, a rate limit, timeout, unavailable provider or malformed reply is attempted again; a rejected key or an answer cut at its limit fails at once.
- The AI service also repeats a transient provider failure a few times within one attempt, unless the step sets its own `timeout`.

## Prove it live

Add a ticket titled "I was charged twice": the run history shows the `triage` step answering `billing` and the `draftReply` step's text.
