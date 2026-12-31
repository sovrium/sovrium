# Action Types: AI Actions

> **Feature Area**: Automations - AI Actions
> **Schema**: `src/domain/models/app/automations/actions/ai/index.ts`

---

## US-AUTOMATIONS-ACTIONS-AI-CLASSIFY: AI Classification

**As a** developer,
**I want to** configure an AI classify action,
**so that** automations can categorize input text into predefined categories using an LLM provider.

### Configuration

```yaml
automations:
  - name: ai-workflow
    trigger:
      type: webhook
    actions:
      - name: classifyTicket
        type: ai
        operator: classify
        props:
          prompt: 'Classify this support ticket'
          input: '{{trigger.data.message}}'
          categories:
            - bug
            - feature-request
            - question
            - billing
          connection: my-openai
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                     | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-CLASSIFY-001 | AI classify action categorizes input into one of the provided categories                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AI-CLASSIFY-002 | A classify step asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`, so the same message gets the same label                                                   | ✅     |
| APP-AUTOMATION-ACTION-AI-CLASSIFY-003 | A classify or extract step declaring `temperature` or `maxTokens` is refused at startup, the message saying its answer is deterministic                                                       | ✅     |
| APP-AUTOMATION-ACTION-AI-CLASSIFY-004 | GIVEN a model that thinks before it answers, WHEN a classify step asks it on an instance with default settings, THEN the answer has room after the thinking and the step returns its category | ✅     |
| APP-AUTOMATION-ACTION-AI-CLASSIFY-005 | GIVEN a model whose thinking uses the whole limit, WHEN a classify step asks it, THEN the step fails saying the model reached its limit before answering and naming `AI_MAX_TOKENS`           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/classify.ts`

---

## US-AUTOMATIONS-ACTIONS-AI-EXTRACT: AI Structured Data Extraction

**As a** developer,
**I want to** configure an AI extract action,
**so that** automations can pull structured data from unstructured text according to a provided schema.

### Configuration

```yaml
automations:
  - name: ai-workflow
    trigger:
      type: webhook
    actions:
      - name: extractContactInfo
        type: ai
        operator: extract
        props:
          prompt: 'Extract contact information from this email'
          input: '{{trigger.data.emailBody}}'
          schema:
            type: object
            properties:
              name: { type: string }
              email: { type: string, format: email }
              phone: { type: string }
              company: { type: string }
            required: [name, email]
            additionalProperties: false
          connection: my-openai
```

> **Schema shape**: `schema` is a **JSON Schema object** (with `type`, `properties`, `required`, etc.), NOT a shorthand `{ field: 'type' }` record. The runtime forwards this directly to the provider via OpenAI's `response_format: { type: 'json_schema', json_schema: { name: ..., schema: ... } }` (on OpenAI, Mistral, Gemini and a compatible endpoint) to constrain output. Claude is asked in words only, see below.

> **Output**: the step's output is the parsed object itself. A field is read as `{{steps.extractContactInfo.email}}`, and the `.result` alias every step carries reads the same object (`{{steps.extractContactInfo.result.email}}`); there is no `data` wrapper. A list is declared `type: array` with `items`, which can be an object schema of its own (`items: { type: object, properties: { … } }`), and is read whole by a `loop/each` (`items: '{{steps.decoupage.reponses}}'`). A reply that is not JSON fails the step (see the error-handling story below).

> **Mistral**: Mistral validates `response_format` strictly and refuses a `json_schema` constraint that carries no `name` (HTTP 422, before any generation); OpenAI's strict structured-output contract requires the name too. The runtime therefore always sends a stable, non-empty schema name beside the caller's schema, which it forwards unchanged.

> **Claude**: Anthropic's OpenAI-compatible endpoint accepts a `response_format` only when it is strict, and strict refuses schemas a config may declare (an object without `additionalProperties: false`, `minimum`, `nullable`). A step on Claude is therefore sent none: the prompt carries the schema and asks for the JSON object alone, as the `ai-extract` field does on every provider (DEC-2126).

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                   | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-EXTRACT-001 | AI extract action returns structured data matching the provided schema                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AI-EXTRACT-002 | The structured-output constraint names its schema, so a provider that requires the name (Mistral) returns the extracted object                                                              | ✅     |
| APP-AUTOMATION-ACTION-AI-EXTRACT-003 | An extract step asks the provider with temperature 0 and room for the answer up to `AI_MAX_TOKENS`                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-AI-EXTRACT-004 | GIVEN Claude, which refuses a `response_format` that is not strict, WHEN an extract step whose schema is open and bounds a number asks it, THEN the step returns the object                 | ✅     |
| APP-AUTOMATION-ACTION-AI-EXTRACT-005 | GIVEN a model that thinks before it answers, WHEN an extract step asks it on an instance with default settings, THEN the answer has room after the thinking and the step returns the object | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/extract.ts`

---

## US-AUTOMATIONS-ACTIONS-AI-GENERATE: AI Text Generation

**As a** developer,
**I want to** configure an AI generate action,
**so that** automations can leverage LLM providers for free-form text generation.

### Configuration

```yaml
automations:
  - name: ai-workflow
    trigger:
      type: webhook
    actions:
      - name: generateSummary
        type: ai
        operator: generate
        props:
          prompt: 'Summarize this article: {{trigger.data.articleBody}}'
          connection: my-openai
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                               | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-GENERATE-001 | AI generate action sends prompt to LLM provider, on the model the operator sets in AI_MODEL, and returns generated text                                                 | ✅     |
| APP-AUTOMATION-ACTION-AI-GENERATE-002 | An AI step that names a `model` is refused at startup, the message naming AI_MODEL                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AI-GENERATE-003 | An AI step that names a `provider` is refused at startup, the message naming AI_PROVIDER                                                                                | ✅     |
| APP-AUTOMATION-ACTION-AI-GENERATE-004 | GIVEN a generate step declaring a `maxTokens` its model uses up thinking, WHEN it runs, THEN the step fails naming `maxTokens` instead of succeeding with an empty text | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/classify.ts`
- **Schema**: `src/domain/models/app/automations/actions/ai/extract.ts`
- **Schema**: `src/domain/models/app/automations/actions/ai/generate.ts`

---

## US-AUTOMATIONS-ACTIONS-AI-TRANSCRIBE: AI Audio Transcription

**As a** developer,
**I want to** configure an AI transcribe action that turns a stored recording into text,
**so that** a voice memo, a meeting recording or a customer voicemail attached to a record becomes searchable text on that same record, without any code and without sending the audio to a third party.

### Configuration

```yaml
tables:
  - id: 1
    name: comptes_rendus
    fields:
      - { id: 1, name: titre, type: single-line-text }
      - { id: 2, name: enregistrement, type: single-attachment }
      - { id: 3, name: transcription, type: long-text }

automations:
  - name: transcrire-compte-rendu
    trigger:
      type: record
      table: comptes_rendus
      events: [create]
    actions:
      - name: transcrire
        type: ai
        operator: transcribe
        props:
          source: '{{trigger.data.record.enregistrement}}'
          language: fr
          prompt: 'Sovrium, SIRET, devis'
      - name: enregistrerTexte
        type: record
        operator: update
        props:
          table: comptes_rendus
          data:
            transcription: '{{steps.transcrire.text}}'
          filter:
            conditions:
              - { field: id, operator: equals, value: '{{trigger.data.record.id}}' }
```

The step output is `{ text, language, durationSeconds, model }`, plus `segments` (`[{ start, end, text }]`) when `timestamps: true`. The speech endpoint and its models are configured by the operator through the `STT_*` environment variables (`docs/user-stories/as-developer/ai/speech-to-text.md`); the action names only a `quality` tier, `accurate` by default, which the operator maps to a model with `STT_MODEL_FAST` and `STT_MODEL_ACCURATE` (both falling back to `STT_MODEL`). A step naming `model` is refused at load, the message naming `STT_MODEL`.

**Size limit.** A recording larger than `STT_MAX_FILE_BYTES` is refused without being read: the step checks the size the storage catalog holds for the file before it downloads a byte, so an oversized recording costs neither the download nor the memory to hold it. A file the catalog does not know is still checked once its bytes are read.

This is the documented way to get a transcript onto a record: attach the recording, let a record-created automation transcribe it, write the text back with `record/update`. There is no dedicated transcript field type.

**A video is transcribed from its audio track.** Calls are recorded as video far more often than as audio, so `transcribe` accepts the video containers a recorder writes — `video/mp4`, `video/quicktime`, `video/webm` and `video/x-matroska` — and, when the file holds a video track, copies its audio track out in-process before anything is sent: AAC from an MP4 or `.mov` is sent as `.m4a` (`audio/mp4`), Opus or Vorbis from a WebM or `.mkv` as `.webm` (`audio/webm`). It is the same remux `file/extractAudio` performs, so nothing is re-encoded and the binary gains no codec. `STT_MAX_FILE_BYTES` is then checked against the extracted audio, not the video — a one-hour call is hundreds of megabytes of picture around a few tens of megabytes of sound. The video itself is read only up to the file-read limit (100 MiB), refused from its catalogued size before a byte is downloaded. An audio-only file, and a `video/ogg` file, are sent as they are. A video with no audio track, or whose audio codec cannot be copied into an audio container (PCM in a Matroska file, for instance), fails the step at once with a message saying so, and nothing is sent.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                       | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-001 | A record-created automation transcribes the recording attached to the new record, and the step output carries the transcript, its language, its duration and the model                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-002 | A following `record/update` step writes `{{steps.<name>.text}}` into a long-text field, and reading the record back returns the transcript                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-003 | The `language` and `prompt` props reach the speech endpoint as the request's `language` and `prompt` fields                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-004 | A non-audio attachment fails the step with an error naming the unsupported file type, and nothing is sent to the speech endpoint                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-005 | A speech endpoint slower than `STT_TIMEOUT_MS` fails the step with a timeout error, the request is sent exactly `retry.maxAttempts` times, and the run ends `exhausted`                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-006 | A recording whose catalogued size is above `STT_MAX_FILE_BYTES` fails the step with an error naming the limit before it is downloaded, and nothing is sent to the speech endpoint                                                                               | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-007 | A browser recording stored as `.weba` reaches the speech endpoint under a `.webm` name derived from its `audio/webm` type, and the stored file keeps its `.weba` name                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-008 | Under a retry policy, a speech endpoint that answers 400 fails the step at once: the recording is sent once and the run ends `failed`, not `exhausted`                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-009 | Under a retry policy, a speech endpoint that answers 503 is retried up to `retry.maxAttempts` and the run ends `exhausted`                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-010 | Under a retry policy, a non-audio attachment fails the step at once and the run ends `failed`, not `exhausted`                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-011 | A run someone started by hand transcribes no file stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds or a stored file that is not audio; nothing reaches the speech endpoint            | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-012 | An MP4 video attached to a record is transcribed from its audio track: the speech endpoint receives one `.m4a` file announced as `audio/mp4`, smaller than the video, and the transcript is written onto the record                                             | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-013 | A QuickTime, a WebM and a Matroska video are each transcribed from their audio track: the `.mov` reaches the speech endpoint as an `audio/mp4` `.m4a`, the WebM and the `.mkv` as an `audio/webm` `.webm`, each smaller than its video                          | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-014 | `STT_MAX_FILE_BYTES` applies to the audio extracted from a video, not to the video: a video larger than the limit whose audio track fits under it is transcribed                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-015 | A video whose extracted audio is larger than `STT_MAX_FILE_BYTES` fails the step with an error naming the limit, and nothing is sent to the speech endpoint                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-016 | Under a retry policy, a video with no audio track, and a video whose audio codec cannot be extracted, each fail the step at once with an error saying why: the run ends `failed`, not `exhausted`, and nothing is sent                                          | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-017 | A video whose catalogued size is above the 100 MiB file-read limit fails the step with an error naming that limit before it is downloaded, and nothing is sent to the speech endpoint                                                                           | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-018 | A run someone started by hand transcribes a video stored in a bucket no field stores into from its audio track, and a video there with no audio track fails with `Resource not found`, word for word as a key nothing holds; nothing is sent for either refusal | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-019 | A file filed as a video whose container cannot be read fails the step at once with an error saying so, and nothing is sent to the speech endpoint                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-020 | A Matroska video carrying AAC, as a screen recorder writes it, is transcribed from its audio track: the speech endpoint receives one `.m4a` file announced as `audio/mp4`, smaller than the video, and the transcript is written onto the record                | ✅     |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-021 | A transcribe step that names a `model` is refused at startup, the message naming STT_MODEL, and the same step without it starts                                                                                                                                 | ✅     |

> **Which failures spend the retry budget (`-008` to `-010`).** A retry is worth its time only when a second attempt could succeed, which is the rule `http` steps follow: a 4xx other than 408 and 429 fails at once, and so does a refusal of the input or a speech endpoint that is not configured; a 5xx, a 408, a 429 and a timeout are retried.

### Regression Test

| Spec ID                                          | Description                                                                        | Spec File                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION   | Recording attached → transcribed → written back, plus the refusal path             | `specs/automations/actions/ai/ai-audio-transcription.spec.ts` |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-2 | An oversized recording is refused from its catalogued size, before download        | `specs/automations/actions/ai/ai-audio-transcription.spec.ts` |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-3 | A browser recording is sent to the speech endpoint under a name its engine accepts | `specs/automations/actions/ai/ai-audio-transcription.spec.ts` |
| APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-4 | A transcribe step retries an unavailable endpoint and fails at once on a refusal   | `specs/automations/actions/ai/ai-audio-transcription.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/transcribe.ts`
- **Speech configuration**: `docs/user-stories/as-developer/ai/speech-to-text.md`
- **Audio extraction**: the remux `file/extractAudio` performs (`src/domain/models/app/automations/actions/file/extract-audio.ts`), run in-process before the size check
- **Closest analogue**: `file/extractText` (`src/domain/models/app/automations/actions/file/extract-text.ts`) — a stored file in, text out
- **Error contract**: `US-AUTOMATIONS-ACTIONS-AI-ERROR-HANDLING` below

---

## US-AUTOMATIONS-ACTIONS-AI-AGENT: Agent

**As a** developer,
**I want to** configure an AI agent action,
**so that** automations can delegate a task to a preconfigured AI agent that autonomously executes allowed actions to complete it.

### Configuration

```yaml
agents:
  - name: support-agent
    role: member
    systemPrompt: |
      You are a support agent that helps resolve customer tickets.
      Analyze the ticket, look up the customer's history, and draft a response.
    instructions:
      - Always check the customer's previous tickets before responding
      - Escalate billing issues to admin
    memory:
      knowledge:
        sources: [product-docs, faq-database]
      facts:
        maxFacts: 500
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update]
    limits:
      maxActionsPerMinute: 10
      maxTokensPerDay: 100000

automations:
  - name: auto-triage-ticket
    trigger:
      type: record
      table: tickets
      events: [create]
    actions:
      - name: triageTicket
        type: ai
        operator: agent
        props:
          agent: support-agent
          task: |
            Analyze this support ticket and:
            1. Categorize it (bug, feature-request, billing, question)
            2. Look up the customer's previous tickets
            3. Update the ticket with category and priority
          context:
            ticketId: '{{trigger.record.id}}'
            subject: '{{trigger.record.subject}}'
            body: '{{trigger.record.body}}'
            customerEmail: '{{trigger.record.email}}'
          maxSteps: 5
          responseFormat: json
          timeout: 60
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                         | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-AGENT-001 | AI agent action dispatches task to the named agent from app.agents[]                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-002 | Agent respects its configured tool allowlist (tables + actions)                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-003 | Agent execution stops after maxSteps or timeout, whichever comes first                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-005 | Agent with knowledge memory retrieves the documents at least as similar as the operator's AI_RAG_SIMILARITY asks, via RAG                                                         | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-006 | Agent with facts memory persists and recalls learned facts across sessions                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-007 | Schema rejects ai:agent referencing non-existent agent name                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-008 | Schema rejects ai:agent when app.agents is not configured                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-009 | An agent run by an automation retrieves from its own knowledge, not from the index of an agent whose role reads more                                                              | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-010 | The signed-out caller of a webhook is not answered with what an agent read under its admin role                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-011 | A member an approval names reads nothing of what an agent earlier in the run read under its admin role                                                                            | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-012 | An agent step of a run a member starts by hand shows her nothing she may not read                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-013 | An approval requested after an agent step, in a run a webhook started, is listed to the member it names with its message                                                          | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-014 | An agent step whose model calls a tool of a server the environment does not declare records that call as failed on the step, naming the server, and nothing is sent to any server | ✅     |
| APP-AUTOMATION-ACTION-AI-AGENT-015 | An agent whose knowledge memory names `retrievalLimit` or `similarityThreshold` is refused at startup, the message naming AI_RAG_MAX_RESULTS or AI_RAG_SIMILARITY                 | ✅     |

### A run started by hand is user-triggered (`-012`)

A run an automation starts by hand records who started it, so it has a human caller, as a chat with a declared agent does: its agent steps never show the starter more than she may read. The automation agent loop runs no record tool, so what an agent step reads is its knowledge retrieval, and what the starter is shown is the step's output — in the manual trigger's answer and in the run she may then open. A payroll review started by an admin is answered with the salary its agent retrieved; the same review started by a member who may not read the salaries is answered without it.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/agent.ts`
- **Agent Definition**: `src/domain/models/app/agents/definition.ts`
- **Agent Capabilities**: `src/domain/models/app/agents/tools.ts`
- **Agent Memory**: `src/domain/models/app/agents/memory.ts`

---

## US-AUTOMATIONS-ACTIONS-AI-ERROR-HANDLING: AI Runtime Error Handling

**As a** developer,
**I want to** rely on a uniform error-handling contract across all AI actions (`generate`, `classify`, `extract`, `agent`),
**so that** my automations surface structured errors (rate-limit, auth failure, timeout, parse failure, token overflow, tool-call failure) without crashing or leaking provider credentials.

### Error Contract

Every AI action error FAILS its step (DEC-516) — a malformed reply, a provider refusal (rate limit, authentication, timeout, unavailable), an unreachable or unconfigured AI service, an agent tool call refused by its allowlist. The run does not carry on with empty data, and `retry` and `continueOnError` apply.

- The step's status is `failed`, and its error reads `<code>: <message>`, so `{{steps.<name>.error.message}}` names the code. The message is free of secret values. The step exposes no generated or extracted fields.
- The error's `retryable` decides whether a `retry` policy attempts it again: rate limits, timeouts, unavailable providers and malformed replies (`parse_error`) are retried up to `maxAttempts`, and a run that used every attempt ends `exhausted`; an authentication error or another refusal fails at once and the run ends `failed`.
- `continueOnError: true` tolerates it like any failure: the run goes on, and a later step reads `{{steps.<name>.status}}` (`failed`) and `{{steps.<name>.error.message}}`.
- Without `continueOnError`, the run fails and the steps after it do not run. A synchronous webhook caller receives what any failed run answers: HTTP 500 with `{ id, status }`, whether the run ended `failed` or, under a `retry` policy, `exhausted`. The error itself is read from the run's step in run history.

The codes:

```typescript
{
  code: 'rate_limit_exceeded' | 'authentication_error' | 'gateway_timeout' | 'provider_unavailable' |
        'provider_error' | 'ai_not_configured' | 'parse_error' | 'invalid_tool' | 'table_not_found' |
        'agent_provider_error',
  message: string,            // operator-facing, free of secret values
  retryable: boolean,         // whether a `retry` policy attempts the step again
}
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                           | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AI-ERROR-001 | A provider answering 429 fails the step with a rate-limit error, and the run fails rather than going on                                                             | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-002 | A provider answering 401 fails the step with an authentication error that is not retried under a `retry` policy, and the API key never appears in the error         | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-003 | A provider answering 504 fails the step with a timeout-tagged error                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-004 | `ai:extract` given a reply that is not JSON fails the step with `parse_error` and leaves no extracted field for a later step                                        | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-005 | Provider `finish_reason: 'length'` surfaces a partial-output warning                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-006 | An `ai:agent` tool call outside the agent's allowlist fails the step with a structured tool error and no credential in it                                           | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-007 | An extraction that fails with `parse_error` stops the run before the `loop/each` over its list, so no record is written from an empty list                          | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-008 | Under `retry: { maxAttempts: 3 }`, an extraction answered with malformed JSON three times is attempted three times and the run ends `exhausted`                     | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-009 | With `continueOnError: true`, a failed extraction lets the run go on, and the next step reads its `failed` status, its `parse_error` message and no extracted field | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-010 | Under `retry: { maxAttempts: 3 }`, a rate-limited generation is attempted three times as often as without a policy, and the run ends `exhausted`                    | ✅     |
| APP-AUTOMATION-ACTION-AI-ERROR-011 | An extraction that recovers on its second attempt under a `retry` policy completes with the extracted fields, and the run completes                                 | ✅     |

### Regression Test

| Spec ID                                     | Description                                                                                       | Spec File                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| APP-AUTOMATION-ACTION-AI-ERROR-REGRESSION   | Error-contract holds across rate-limit, unauth, parse fail                                        | `specs/automations/actions/ai/ai-runtime-error-handling.spec.ts` |
| APP-AUTOMATION-ACTION-AI-ERROR-REGRESSION-2 | Every AI error fails its step, is retried when retryable and is tolerated under `continueOnError` | `specs/automations/actions/ai/ai-runtime-error-handling.spec.ts` |

### Implementation References

- **Spec**: `specs/automations/actions/ai/ai-runtime-error-handling.spec.ts`
- **Mock-server seeding**: `specs/fixtures/ai.ts` (`AiTestHelper.seedErrorResponse`)
- **Secret redaction (cross-cutting)**: `specs/ai/configuration/ai-provider-startup-logging.spec.ts` (`APP-AI-CONFIG-032`)
