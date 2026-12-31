# AI Provider Configuration

> **Feature Area**: AI - Configuration

## Overview

AI provider configuration for Sovrium applications. AI is configured via **environment variables** (like `DATABASE_URL` and `STORAGE_PROVIDER`), not in the app schema. This follows Sovrium's principle that infrastructure credentials are env-var-based while application configuration is schema-based.

**AI Provider Priority**:

1. `AI_PROVIDER=anthropic` + `AI_API_KEY` --> Anthropic (Claude)
2. `AI_PROVIDER=openai` + `AI_API_KEY` --> OpenAI
3. `AI_PROVIDER=mistral` + `AI_API_KEY` --> Mistral
4. `AI_PROVIDER=google` + `AI_API_KEY` --> Google Gemini
5. `AI_PROVIDER=ollama` + `AI_BASE_URL` --> Ollama (local, no API key needed)
6. `AI_PROVIDER=openai-compatible` + `AI_BASE_URL` + `AI_API_KEY` --> Custom OpenAI-compatible endpoint
7. `AI_PROVIDER` not set --> AI features disabled

**Wire-Format Verification**: The test mock at `specs/containers/ai-server/server.ts` natively implements all 5 provider wire formats (OpenAI `/v1/chat/completions`, Anthropic `/v1/messages`, Gemini `/v1beta/models/{model}:generateContent`, Mistral `/mistral/v1/chat/completions`, Ollama `/api/chat`). Each per-provider config spec verifies the configured env vars drive the runtime to dispatch to the correct provider-native endpoint with the correct payload shape.

**Negative-path coverage**: Startup failures when an `AI_PROVIDER` is configured without its corresponding API key are consolidated in [`specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts`](../../../../specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts) (`APP-AI-CONFIG-MISSING-KEY-001..006` + regression). The per-provider config specs leave this contract to it.

### Common Environment Variables

| Variable         | Required | Description                                                | Example                  |
| ---------------- | -------- | ---------------------------------------------------------- | ------------------------ |
| `AI_PROVIDER`    | Yes      | Provider type                                              | `anthropic`              |
| `AI_API_KEY`     | Yes\*    | API key (\*not needed for ollama)                          | `sk-ant-...`             |
| `AI_MODEL`       | No       | Default model override                                     | `claude-sonnet-5-6`      |
| `AI_BASE_URL`    | No\*     | Custom endpoint (\*required for ollama, openai-compatible) | `http://localhost:11434` |
| `AI_TEMPERATURE` | No       | Default temperature (0-1, default: 0.7)                    | `0.3`                    |
| `AI_MAX_TOKENS`  | No       | Default max output tokens                                  | `4096`                   |

### Provider-Specific Aliases

Provider-specific env var names are supported as aliases for convenience. The generic `AI_*` vars always take precedence.

| Variable            | Alias for     | When                    |
| ------------------- | ------------- | ----------------------- |
| `ANTHROPIC_API_KEY` | `AI_API_KEY`  | `AI_PROVIDER=anthropic` |
| `OPENAI_API_KEY`    | `AI_API_KEY`  | `AI_PROVIDER=openai`    |
| `MISTRAL_API_KEY`   | `AI_API_KEY`  | `AI_PROVIDER=mistral`   |
| `GOOGLE_API_KEY`    | `AI_API_KEY`  | `AI_PROVIDER=google`    |
| `OLLAMA_BASE_URL`   | `AI_BASE_URL` | `AI_PROVIDER=ollama`    |

**Resolution order**: `AI_API_KEY` > `{PROVIDER}_API_KEY` > error

### Default Models per Provider

| Provider            | Default Model                | Notes                          |
| ------------------- | ---------------------------- | ------------------------------ |
| `anthropic`         | `claude-sonnet-5-6`          | Balance of speed and quality   |
| `openai`            | `gpt-5.4`                    | Reasons only when asked to     |
| `mistral`           | `mistral-large-latest`       | Mistral's flagship model       |
| `google`            | `gemini-3.8-flash`           | Fast and capable               |
| `ollama`            | `llama3.1`                   | Popular open-source model      |
| `openai-compatible` | _none_ (must set `AI_MODEL`) | No default for custom endpoint |

---

## US-AI-CONFIGURATION-001: Configure Anthropic (Claude) via Environment Variables

**As a** developer,
**I want to** configure Anthropic's Claude as my AI provider via environment variables,
**so that** all AI features (fields, chat, agents) use Claude models.

### Configuration

| Variable            | Required | Description            | Example             |
| ------------------- | -------- | ---------------------- | ------------------- |
| `AI_PROVIDER`       | Yes      | Must be `anthropic`    | `anthropic`         |
| `AI_API_KEY`        | Yes      | Anthropic API key      | `sk-ant-api03-...`  |
| `AI_MODEL`          | No       | Model override         | `claude-sonnet-5-6` |
| `ANTHROPIC_API_KEY` | No       | Alias for `AI_API_KEY` | `sk-ant-api03-...`  |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                            | Status |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-CONFIG-001 | When `AI_PROVIDER=anthropic` and `AI_API_KEY` is set, AI initializes with Anthropic backend                                                                                          | ✅     |
| APP-AI-CONFIG-002 | When `AI_PROVIDER=anthropic` but `AI_API_KEY` is missing, startup fails with error: "AI_API_KEY required for Anthropic provider"                                                     | ✅     |
| APP-AI-CONFIG-003 | `ANTHROPIC_API_KEY` is accepted as alias when `AI_API_KEY` is not set                                                                                                                | ✅     |
| APP-AI-CONFIG-004 | Default model is `claude-sonnet-5-6` when `AI_MODEL` is not set                                                                                                                      | ✅     |
| APP-AI-CONFIG-055 | GIVEN the default Claude model, an agent that sets a temperature and `AI_TEMPERATURE` set, WHEN the agent is asked, THEN the request carries no temperature and the turn is answered | ✅     |
| APP-AI-CONFIG-056 | GIVEN a Claude model that accepts a temperature (`claude-haiku-4-5`), WHEN the agent is asked, THEN the request carries the temperature the agent sets                               | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-002: Configure OpenAI via Environment Variables

**As a** developer,
**I want to** configure OpenAI as my AI provider via environment variables,
**so that** all AI features use OpenAI models.

### Configuration

| Variable         | Required | Description            | Example       |
| ---------------- | -------- | ---------------------- | ------------- |
| `AI_PROVIDER`    | Yes      | Must be `openai`       | `openai`      |
| `AI_API_KEY`     | Yes      | OpenAI API key         | `sk-proj-...` |
| `AI_MODEL`       | No       | Model override         | `gpt-5.4`     |
| `OPENAI_API_KEY` | No       | Alias for `AI_API_KEY` | `sk-proj-...` |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                      | Status |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-005 | When `AI_PROVIDER=openai` and `AI_API_KEY` is set, AI initializes with OpenAI backend                                                                          | ✅     |
| APP-AI-CONFIG-006 | When `AI_PROVIDER=openai` but `AI_API_KEY` is missing, startup fails with descriptive error                                                                    | ✅     |
| APP-AI-CONFIG-007 | `OPENAI_API_KEY` is accepted as alias when `AI_API_KEY` is not set                                                                                             | ✅     |
| APP-AI-CONFIG-008 | Default model is `gpt-5.4` when `AI_MODEL` is not set                                                                                                          | ✅     |
| APP-AI-CONFIG-057 | GIVEN `AI_PROVIDER=openai` and `AI_MAX_TOKENS=2000`, WHEN an agent is asked, THEN the request carries the limit as `max_completion_tokens` and no `max_tokens` | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-003: Configure Mistral via Environment Variables

**As a** developer,
**I want to** configure Mistral as my AI provider via environment variables,
**so that** all AI features use Mistral models for cost-effective European-hosted AI.

### Configuration

| Variable          | Required | Description            | Example                     |
| ----------------- | -------- | ---------------------- | --------------------------- |
| `AI_PROVIDER`     | Yes      | Must be `mistral`      | `mistral`                   |
| `AI_API_KEY`      | Yes      | Mistral API key        | `...`                       |
| `AI_MODEL`        | No       | Model override         | `mistral-large-latest`      |
| `AI_BASE_URL`     | No       | Endpoint override      | `https://api.mistral.ai/v1` |
| `MISTRAL_API_KEY` | No       | Alias for `AI_API_KEY` | `...`                       |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                                          | Status |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-009 | When `AI_PROVIDER=mistral` and `AI_API_KEY` is set, AI initializes with Mistral backend                                                                                                                                                            | ✅     |
| APP-AI-CONFIG-010 | When `AI_PROVIDER=mistral` but `AI_API_KEY` is missing, startup fails with descriptive error                                                                                                                                                       | ✅     |
| APP-AI-CONFIG-011 | `MISTRAL_API_KEY` is accepted as alias when `AI_API_KEY` is not set                                                                                                                                                                                | ✅     |
| APP-AI-CONFIG-012 | Default model is `mistral-large-latest` when `AI_MODEL` is not set                                                                                                                                                                                 | ✅     |
| APP-AI-CONFIG-051 | A plain Mistral reply whose message carries `tool_calls: null` yields its text                                                                                                                                                                     | ✅     |
| APP-AI-CONFIG-052 | Default endpoint is the Mistral public API (`https://api.mistral.ai/v1`) when `AI_BASE_URL` is not set                                                                                                                                             | ✅     |
| APP-AI-CONFIG-061 | GIVEN Mistral answers with a list of parts, WHEN an agent is asked, THEN the reply and the stored message are the text parts joined in order, the thinking is in neither, and the agent's day counts every token Mistral reports                   | ✅     |
| APP-AI-CONFIG-062 | GIVEN Mistral streams its thinking in lists and then plain text, WHEN the chat turn is streamed, THEN the answer is whole from its first word, it alone is stored, and the thinking arrives as reasoning, apart from the answer                    | ✅     |
| APP-AI-CONFIG-063 | GIVEN Mistral thinks in a list of parts and calls a tool in the same reply, WHEN the turn runs, THEN the call runs once and the turn ends with the text of the next reply                                                                          | ✅     |
| APP-AI-CONFIG-068 | GIVEN `AI_MODEL=mistral-5-0-flash`, which refuses any temperature but its own, an agent that sets one and `AI_TEMPERATURE` set, WHEN the agent is asked and a classify step runs, THEN neither request carries a temperature and both are answered | ✅     |
| APP-AI-CONFIG-069 | GIVEN a Mistral model that accepts a temperature (`mistral-large-latest`), WHEN the agent is asked, THEN the request carries the temperature the agent sets                                                                                        | ✅     |

### Mistral

Mistral speaks the OpenAI chat-completions wire format with three differences
that matter. Every plain reply carries `"tool_calls": null` where OpenAI omits
the key, so a reply is read as "no tool calls" whether the key is absent or
null. And, like the other first-party cloud providers, Mistral has a public
endpoint of its own: `AI_BASE_URL` is needed only to point at a proxy or a
self-hosted gateway, never to reach Mistral itself.

A model that reasons, such as the default `mistral-large-latest`, answers with a
list of parts where OpenAI sends a string: its thinking first, then its answer.
Only the answer is the reply. The thinking is treated like the reasoning any
other provider sends apart from its answer: a streamed chat shows it in the
closed Reasoning line, and nothing keeps it.

Mistral 5 Flash accepts no temperature but its own. The models of that
generation (`mistral-5-…`) are asked without one, whoever set it: an agent, a
step, `AI_TEMPERATURE` or the builder (DEC-2134). Every other model on this
provider is sent the temperature.

### Implementation References

---

## US-AI-CONFIGURATION-004: Configure Google Gemini via Environment Variables

**As a** developer,
**I want to** configure Google Gemini as my AI provider via environment variables,
**so that** all AI features use Gemini models.

### Configuration

| Variable         | Required | Description            | Example            |
| ---------------- | -------- | ---------------------- | ------------------ |
| `AI_PROVIDER`    | Yes      | Must be `google`       | `google`           |
| `AI_API_KEY`     | Yes      | Google AI API key      | `AIza...`          |
| `AI_MODEL`       | No       | Model override         | `gemini-3.8-flash` |
| `GOOGLE_API_KEY` | No       | Alias for `AI_API_KEY` | `AIza...`          |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                      | Status |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-CONFIG-013 | When `AI_PROVIDER=google` and `AI_API_KEY` is set, AI initializes with Google Gemini backend                                                                                   | ✅     |
| APP-AI-CONFIG-014 | When `AI_PROVIDER=google` but `AI_API_KEY` is missing, startup fails with descriptive error                                                                                    | ✅     |
| APP-AI-CONFIG-015 | `GOOGLE_API_KEY` is accepted as alias when `AI_API_KEY` is not set                                                                                                             | ✅     |
| APP-AI-CONFIG-016 | Default model is `gemini-3.8-flash` when `AI_MODEL` is not set                                                                                                                 | ✅     |
| APP-AI-CONFIG-054 | A chat turn with `GOOGLE_API_KEY` is sent to `AI_BASE_URL`'s OpenAI-compatible endpoint with that key, model `gemini-3.8-flash`, the system prompt and the message             | ✅     |
| APP-AI-CONFIG-059 | GIVEN Gemini makes two tool calls at once and signs the first, WHEN the results go back to it, THEN the first call carries the signature unchanged and the second carries none | ✅     |
| APP-AI-CONFIG-060 | GIVEN the same agent in a streamed chat turn, WHEN the results go back to Gemini, THEN the call it signed carries its signature unchanged                                      | ✅     |
| APP-AI-CONFIG-066 | GIVEN Gemini reports its thinking in the total and not in the answer, WHEN an agent is asked, THEN the agent's day counts the total Gemini reports                             | ✅     |
| APP-AI-CONFIG-067 | GIVEN the same report at the end of a streamed chat turn, WHEN the turn ends, THEN the agent's day counts the total Gemini reports                                             | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-005: Configure Ollama (Local) via Environment Variables

**As a** developer,
**I want to** configure Ollama as my AI provider via environment variables,
**so that** all AI features run locally without external API calls (air-gapped, zero cost).

### Configuration

| Variable          | Required | Description                   | Example                  |
| ----------------- | -------- | ----------------------------- | ------------------------ |
| `AI_PROVIDER`     | Yes      | Must be `ollama`              | `ollama`                 |
| `AI_BASE_URL`     | Yes      | Ollama server URL             | `http://localhost:11434` |
| `AI_MODEL`        | No       | Model override                | `llama3.1`               |
| `AI_API_KEY`      | No       | Not required (ignored if set) | _n/a_                    |
| `OLLAMA_BASE_URL` | No       | Alias for `AI_BASE_URL`       | `http://localhost:11434` |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                    | Status |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-017 | When `AI_PROVIDER=ollama` and `AI_BASE_URL` is set, AI initializes with Ollama backend                                       | ✅     |
| APP-AI-CONFIG-018 | When `AI_PROVIDER=ollama` but `AI_BASE_URL` is missing, startup fails with error: "AI_BASE_URL required for Ollama provider" | ✅     |
| APP-AI-CONFIG-019 | `AI_API_KEY` is not required for Ollama (ignored if present)                                                                 | ✅     |
| APP-AI-CONFIG-020 | `OLLAMA_BASE_URL` is accepted as alias when `AI_BASE_URL` is not set                                                         | ✅     |
| APP-AI-CONFIG-021 | Default model is `llama3.1` when `AI_MODEL` is not set                                                                       | ✅     |

### Compatibility

Works with any Ollama deployment:

- Local desktop installation (`http://localhost:11434`)
- Docker container (`http://ollama:11434`)
- Remote server on private network

### Implementation References

---

## US-AI-CONFIGURATION-006: Configure OpenAI-Compatible Endpoint via Environment Variables

**As a** developer,
**I want to** configure a custom OpenAI-compatible endpoint via environment variables,
**so that** I can use providers like Together AI, Groq, Fireworks, or self-hosted vLLM/TGI servers.

### Configuration

| Variable      | Required | Description                       | Example                         |
| ------------- | -------- | --------------------------------- | ------------------------------- |
| `AI_PROVIDER` | Yes      | Must be `openai-compatible`       | `openai-compatible`             |
| `AI_BASE_URL` | Yes      | Endpoint base URL                 | `https://api.together.xyz/v1`   |
| `AI_API_KEY`  | Yes      | API key for the endpoint          | `...`                           |
| `AI_MODEL`    | Yes      | Model name (no default available) | `meta-llama/Meta-Llama-3.1-70B` |

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                             | Status |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-022 | When `AI_PROVIDER=openai-compatible` and all required vars are set, AI initializes                                                                                                                                    | ✅     |
| APP-AI-CONFIG-023 | When `AI_BASE_URL` is missing, startup fails with descriptive error                                                                                                                                                   | ✅     |
| APP-AI-CONFIG-024 | When `AI_API_KEY` is missing, startup fails with descriptive error                                                                                                                                                    | ✅     |
| APP-AI-CONFIG-025 | When `AI_MODEL` is missing, startup fails with error: "AI_MODEL required for openai-compatible provider (no default model)"                                                                                           | ✅     |
| APP-AI-CONFIG-058 | GIVEN `AI_PROVIDER=openai-compatible` and `AI_MAX_TOKENS=2000`, WHEN an agent is asked, THEN the request carries the limit as `max_tokens` and no `max_completion_tokens`                                             | ✅     |
| APP-AI-CONFIG-064 | GIVEN a compatible endpoint whose model answers with a list of parts, WHEN an automation and a streamed chat turn ask it, THEN both read the text parts joined in order, and the thinking is never part of the answer | ✅     |

### Compatibility

Works with any endpoint implementing the OpenAI Chat Completions API:

- Together AI (`https://api.together.xyz/v1`)
- Groq (`https://api.groq.com/openai/v1`)
- Fireworks AI (`https://api.fireworks.ai/inference/v1`)
- vLLM (self-hosted, `http://localhost:8000/v1`)
- Text Generation Inference (self-hosted)
- LiteLLM proxy

### Implementation References

---

## US-AI-CONFIGURATION-007: AI Disabled When AI_PROVIDER Not Set

**As a** developer,
**I want to** have AI features completely disabled when `AI_PROVIDER` is not set,
**so that** my application works without AI dependencies and I don't get unexpected errors.

### Behavior

- When `AI_PROVIDER` is NOT set --> no AI provider is initialized (AI is disabled)
- AI-compute table fields still boot — the deterministic baseline is the guaranteed floor (DEC-030 Phase 2); refinement is simply off
- AI agent definitions boot **inert** (declared-but-not-runnable) with a clear one-line startup warning naming `AI_PROVIDER` — the app does NOT crash (DEC-057)
- The global AI chat endpoint (`/api/ai/chat`) returns `404 Not Found`
- Per-agent endpoints stay listed (`GET /api/agents`) but execution/chat returns `503 AI provider not configured` (graceful, never a 500)
- No AI-related startup overhead beyond the single inert-agent warning
- Startup log: the banner's `⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)` line — printed ONLY when the config uses AI, and never for an app that declares none

> **Where the banner line is asserted.** Both halves of that behaviour — the warning
> appearing when the config uses AI, and staying silent when it declares no AI surface —
> are acceptance criteria of **US-CLI-SERVER-LOGGING-WARNINGS** in
> [`cli/server-logging.md`](../cli/server-logging.md), and are tested in
> `specs/cli/server-logging/warning-display-and-security-gating.spec.ts` alongside every
> other banner criterion, because the assertion reads the CLI's stdout rather than this
> story's HTTP surface. They are deliberately NOT repeated as acceptance criteria here: a
> spec ID belongs to exactly one story, and duplicating the rows would make this story
> claim coverage that lives — and is maintained — next door.

> **Boundary (DEC-057)**: the inert path fires ONLY when `AI_PROVIDER` is unset/empty (no
> AI choice made). When `AI_PROVIDER=<provider>` is set but its API key / base URL / model
> is missing, startup still **fails loud** (see US-AI-CONFIGURATION-012 and
> `APP-AI-CONFIG-018`) — an explicitly-chosen provider must be correctly configured.

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                                             | Status |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-026 | When `AI_PROVIDER` is not set, startup succeeds and logs "AI: Not configured"                                                                                                                                                                         | ✅     |
| APP-AI-CONFIG-027 | When `AI_PROVIDER` is not set and schema contains AI-compute fields, startup still succeeds. The deterministic baseline is the guaranteed floor, so refinement is simply disabled rather than blocking boot                                           | ✅     |
| APP-AI-CONFIG-028 | When `AI_PROVIDER` is not set and schema contains agents, startup SUCCEEDS with the agents **inert**: the app boots and logs a warning naming `AI_PROVIDER`, rather than failing. Graceful degradation is exercised by `APP-AI-AGENT-INERT-001..006`. | ✅     |
| APP-AI-CONFIG-029 | When `AI_PROVIDER` is set to an unknown value, startup fails with: "Unknown AI_PROVIDER: '{value}'. Supported: anthropic, openai, mistral, google, ollama, openai-compatible"                                                                         | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-008: AI Provider Startup Logging

**As a** developer,
**I want to** see clear startup logs indicating which AI provider is active,
**so that** I can verify my AI configuration is correct.

### Log Messages

| Scenario                     | Log Message                                                    |
| ---------------------------- | -------------------------------------------------------------- |
| Anthropic configured         | `AI: Anthropic (model: {model})`                               |
| OpenAI configured            | `AI: OpenAI (model: {model})`                                  |
| Mistral configured           | `AI: Mistral (model: {model})`                                 |
| Google Gemini configured     | `AI: Google Gemini (model: {model})`                           |
| Ollama configured            | `AI: Ollama (endpoint: {base_url}, model: {model})`            |
| OpenAI-compatible configured | `AI: OpenAI-compatible (endpoint: {base_url}, model: {model})` |
| No AI configured             | `AI: Not configured (AI_PROVIDER not set)`                     |

### Acceptance Criteria

| Spec ID           | Criterion                                                                    | Status |
| ----------------- | ---------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-030 | AI provider type and model are logged at startup                             | ✅     |
| APP-AI-CONFIG-031 | Ollama/openai-compatible logs include endpoint URL (NOT API key)             | ✅     |
| APP-AI-CONFIG-032 | API keys are NEVER logged (not even partially masked)                        | ✅     |
| APP-AI-CONFIG-033 | No-AI log is emitted at info level (not warning) when AI_PROVIDER is not set | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-009: Common AI Parameters

**As a** developer,
**I want to** set default AI parameters (temperature, max tokens) via environment variables,
**so that** all AI features share consistent generation settings without per-feature configuration.

### Behavior

- `AI_TEMPERATURE` sets the default temperature for all AI calls (0-1, default: 0.7)
- On Anthropic, the temperature is sent only to Claude 4.6 and earlier models: later ones refuse it
- On Mistral, the temperature is not sent to the Mistral 5 models: Mistral 5 Flash refuses any but its own
- `AI_MAX_TOKENS` sets the default max output tokens for all AI calls
- Unset, it is 4,096 tokens, or 12,288 for a structured question on OpenAI, Anthropic, Mistral and Google (DEC-2126, A1)
- Individual features (agents, fields) can override these defaults in their own config
- Invalid values (temperature < 0 or > 1) cause startup validation failure

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                                     | Status |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-034 | `AI_TEMPERATURE=0.3` sets default temperature to 0.3 for all AI calls                                                                                                                                                                         | ✅     |
| APP-AI-CONFIG-035 | `AI_TEMPERATURE` defaults to 0.7 when not set                                                                                                                                                                                                 | ✅     |
| APP-AI-CONFIG-036 | `AI_TEMPERATURE=1.5` causes startup validation error: "AI_TEMPERATURE must be between 0 and 1"                                                                                                                                                | ✅     |
| APP-AI-CONFIG-037 | `AI_MAX_TOKENS=4096` sets default max tokens for all AI calls                                                                                                                                                                                 | ✅     |
| APP-AI-CONFIG-038 | Agent-level and field-level config can override global defaults                                                                                                                                                                               | ✅     |
| APP-AI-CONFIG-053 | An AI variable that fails its check (`AI_MAX_TOKENS=-5`, `AI_EMBEDDING_DIMENSIONS=1536.5`, `AI_BASE_URL=ftp://…`) stops startup with a message naming that variable and the value given, never the internal property name; valid values start | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-010: Model String Validation

**As a** developer,
**I want to** get a startup warning when my `AI_MODEL` doesn't match the provider's known model list,
**so that** I catch typos and deprecated model names before they cause runtime failures.

### Behavior

Model validation applies to the one place a model is named: the `AI_MODEL` environment variable. The config names no model: an agent, an AI field or an AI automation step that carries `model` is refused at load, the message naming `AI_MODEL` (a transcription step's model is `STT_MODEL`).

**Validation rules**:

1. **Format validation** (hard error): Model string must be non-empty, contain no whitespace, and be <= 128 characters
2. **Known model check** (warning only): If the model string doesn't match the configured provider's known model list, log a WARNING at startup — not a hard error, because providers frequently add new models

**Known model lists** (non-exhaustive, updated periodically):

| Provider            | Known Models (examples)                                                                                                                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `anthropic`         | `claude-sonnet-5-6`, `claude-sonnet-5-5`, `claude-sonnet-5`, `claude-sonnet-4-6`, `claude-opus-5-6`, `claude-opus-5-5`, `claude-opus-5`, `claude-opus-4-8`, `claude-opus-4-7`, `claude-opus-4-6`, `claude-haiku-5-5`, `claude-haiku-4-5` |
| `openai`            | `gpt-5.4`, `gpt-5.4-mini`, `gpt-5.2`, `gpt-4o`, `gpt-4o-mini`                                                                                                                                                                            |
| `mistral`           | `mistral-large-latest`, `mistral-small-latest`                                                                                                                                                                                           |
| `google`            | `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`                                                                                                                                                                          |
| `ollama`            | _skip validation_ (models are locally installed, list varies per deployment)                                                                                                                                                             |
| `openai-compatible` | _skip validation_ (custom endpoint, unknown model catalog)                                                                                                                                                                               |

A model is on this list when its provider serves it today and it accepts the request Sovrium sends. A model its provider has retired comes off the list, so an instance still naming it in `AI_MODEL` gets the warning.

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                 | Status |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-039 | GIVEN `AI_MODEL` is empty string, WHEN app starts, THEN startup fails with error: "AI_MODEL must be a non-empty string"                                                   | ✅     |
| APP-AI-CONFIG-040 | GIVEN `AI_MODEL` contains whitespace (e.g., `"claude sonnet"`), WHEN app starts, THEN startup fails with format error                                                     | ✅     |
| APP-AI-CONFIG-041 | GIVEN `AI_MODEL` exceeds 128 characters, WHEN app starts, THEN startup fails with error: "AI_MODEL exceeds maximum length (128)"                                          | ✅     |
| APP-AI-CONFIG-042 | GIVEN `AI_PROVIDER=anthropic` and `AI_MODEL=gpt-4o`, WHEN app starts, THEN startup logs WARNING: "Model 'gpt-4o' is not a known Anthropic model — verify this is correct" | ✅     |
| APP-AI-CONFIG-043 | GIVEN `AI_PROVIDER=anthropic` and `AI_MODEL=claude-sonnet-5-6`, WHEN app starts, THEN no warning is logged (known model)                                                  | ✅     |
| APP-AI-CONFIG-044 | GIVEN `AI_PROVIDER=ollama`, WHEN any model string is set, THEN no unknown-model warning is logged (local models vary)                                                     | ✅     |
| APP-AI-CONFIG-045 | GIVEN `AI_PROVIDER=openai-compatible`, WHEN any model string is set, THEN no unknown-model warning is logged (custom endpoint)                                            | ✅     |
| APP-AI-CONFIG-046 | GIVEN an agent that names a model, WHEN app starts, THEN startup is refused with a message naming AI_MODEL                                                                | ✅     |
| APP-AI-CONFIG-047 | GIVEN an AI field that names a model, WHEN schema is validated, THEN validation fails with a message naming AI_MODEL                                                      | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-011: Model Selection Guide

**As a** developer,
**I want to** understand which model tier is appropriate for different AI task types,
**so that** I can choose the one `AI_MODEL` an instance runs every AI field, agent and step on, for cost, speed and quality.

### Model Tier Recommendations

Different AI tasks have different requirements. The model is the operator's: one `AI_MODEL` per instance, for the provider `AI_PROVIDER` selects, and that provider's default when it is unset. The config names none. Use this guide to choose the model that suits the instance's main work:

| Task Type                      | Recommended Tier    | Example Models                                              | Rationale                                        |
| ------------------------------ | ------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| Classification, tagging        | Fast / cheap        | `claude-haiku-5-5`, `gpt-5.4-mini`, `gemini-3.5-flash-lite` | Simple decision boundary, low token usage        |
| Sentiment analysis             | Fast / cheap        | `claude-haiku-5-5`, `gpt-5.4-mini`                          | Binary/ternary classification, minimal reasoning |
| Translation                    | Balanced            | `claude-sonnet-5-6`, `gpt-5.4`                              | Needs linguistic nuance, moderate complexity     |
| Summarization                  | Balanced            | `claude-sonnet-5-6`, `gpt-5.4`                              | Requires comprehension and conciseness           |
| Data extraction (structured)   | Balanced            | `claude-sonnet-5-6`, `gpt-5.4`                              | JSON output, schema adherence                    |
| Content generation (marketing) | Balanced to Premium | `claude-sonnet-5-6`, `gpt-5.4`                              | Creative quality matters, moderate reasoning     |
| Complex reasoning, multi-step  | Premium             | `claude-opus-5-6`                                           | Multi-step logic, high accuracy required         |
| Agent orchestration            | Premium             | `claude-opus-5-6`                                           | Tool use, planning, long context reasoning       |
| Code generation                | Balanced to Premium | `claude-sonnet-5-6`                                         | Syntax correctness, logic complexity varies      |
| Content moderation             | Fast / cheap        | `claude-haiku-5-5`, `gpt-5.4-mini`                          | Policy classification, high throughput needed    |

### Cost-Performance Tiers

| Tier         | Characteristics                                      | When to Use                                  |
| ------------ | ---------------------------------------------------- | -------------------------------------------- |
| **Fast**     | Lowest cost, fastest response, good for simple tasks | High-volume classification, tagging, routing |
| **Balanced** | Best cost/quality ratio, handles most tasks well     | Default for most AI fields and actions       |
| **Premium**  | Highest quality, best reasoning, most expensive      | Agents, complex generation, critical tasks   |

### Configuration Examples

```bash
# An instance whose AI work is mostly tagging and moderation: a fast model
AI_PROVIDER=anthropic
AI_MODEL=claude-haiku-5-5

# An instance running support agents: a premium model
AI_PROVIDER=anthropic
AI_MODEL=claude-opus-5-6
```

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                         | Status |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-048 | GIVEN no `model` override on a field/agent/action, WHEN AI is invoked, THEN the global `AI_MODEL` default is used | ✅     |
| APP-AI-CONFIG-049 | GIVEN two agents, WHEN each executes, THEN both call the model the operator sets in AI_MODEL                      | ✅     |
| APP-AI-CONFIG-050 | GIVEN two AI fields on one table, WHEN both compute, THEN both call the model the operator sets in AI_MODEL       | ✅     |

### Implementation References

---

## US-AI-CONFIGURATION-012: AI Missing API Key Fails Startup

**As a** Sovrium operator,
**I want to** know immediately at server startup when an `AI_PROVIDER` is configured but its corresponding API key env var is missing,
**so that** I do not deploy a server that silently fails on the first AI call hours later — startup MUST fail loudly with a descriptive error naming both the provider AND the missing env var. Ollama is the exception (no API key required).

### Why Centralized

Each per-provider configuration story (US-AI-CONFIGURATION-001..006) already declares positive-path wire-format verification. This story consolidates the **negative path**: what happens when `AI_PROVIDER=<x>` is set but the matching API key is absent. Centralizing here keeps each provider's positive spec focused on the wire format, while every provider receives identical negative-path treatment.

The contract is exercised by [`specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts`](../../../../specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts).

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                          | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-MISSING-KEY-001 | `AI_PROVIDER=openai` without `AI_API_KEY` MUST fail startup with an error naming OpenAI and `AI_API_KEY`                           | ✅     |
| APP-AI-CONFIG-MISSING-KEY-002 | `AI_PROVIDER=anthropic` without `AI_API_KEY` or `ANTHROPIC_API_KEY` MUST fail startup with an error naming Anthropic and the key   | ✅     |
| APP-AI-CONFIG-MISSING-KEY-003 | `AI_PROVIDER=gemini` without `AI_API_KEY` or `GOOGLE_API_KEY` MUST fail startup with an error naming Gemini and the key            | ✅     |
| APP-AI-CONFIG-MISSING-KEY-004 | `AI_PROVIDER=mistral` without `AI_API_KEY` or `MISTRAL_API_KEY` MUST fail startup with an error naming Mistral and the key         | ✅     |
| APP-AI-CONFIG-MISSING-KEY-005 | `AI_PROVIDER=openai-compatible` (with `AI_BASE_URL`) without `AI_API_KEY` MUST fail startup with an error naming openai-compatible | ✅     |
| APP-AI-CONFIG-MISSING-KEY-006 | `AI_PROVIDER=ollama` (with `OLLAMA_BASE_URL`) without any API key MUST start successfully, since Ollama does not require auth      | ✅     |

### Regression Test

| Spec ID                              | Description                                                  | Spec File                                                         |
| ------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------- |
| APP-AI-CONFIG-MISSING-KEY-REGRESSION | Missing-key startup-failure contract holds for all providers | `specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts` |

### Implementation References

- **Spec**: `specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts`
- **Startup config**: `src/infrastructure/ai/parse-ai-env-config.ts` (the provider config resolver) + `src/application/use-cases/ai/validate-ai-configuration.ts`
- **Cross-reference**: Each per-provider positive-path spec (US-AI-CONFIGURATION-001..006) leaves this negative-path contract to it

---

## Summary

| User Story              | Title                                            | Acceptance Criteria | Status   |
| ----------------------- | ------------------------------------------------ | ------------------- | -------- |
| US-AI-CONFIGURATION-001 | Anthropic (Claude) provider                      | 6                   | Complete |
| US-AI-CONFIGURATION-002 | OpenAI provider                                  | 5                   | Complete |
| US-AI-CONFIGURATION-003 | Mistral provider                                 | 11                  | Complete |
| US-AI-CONFIGURATION-004 | Google Gemini provider                           | 9                   | Complete |
| US-AI-CONFIGURATION-005 | Ollama (local) provider                          | 5                   | Complete |
| US-AI-CONFIGURATION-006 | OpenAI-compatible endpoint                       | 6                   | Complete |
| US-AI-CONFIGURATION-007 | AI disabled when not configured                  | 4                   | Complete |
| US-AI-CONFIGURATION-008 | Startup logging                                  | 4                   | Complete |
| US-AI-CONFIGURATION-009 | Common AI parameters                             | 6                   | Complete |
| US-AI-CONFIGURATION-010 | Model string validation                          | 9                   | Complete |
| US-AI-CONFIGURATION-011 | Model selection guide                            | 3                   | Complete |
| US-AI-CONFIGURATION-012 | AI missing API key fails startup (negative-path) | 6                   | Complete |
| **Total**               |                                                  | **74**              |          |

---

## Layered Override Pattern

AI configuration follows a **layered approach**:

1. **Default (env vars)**: `AI_PROVIDER` + `AI_API_KEY` set the global default used by all built-in AI features (fields, chat, agents, RAG)
2. **Override (connections)**: Automation AI actions can optionally specify a `connection` reference to use a different provider for specific tasks (e.g., using Anthropic for classification while OpenAI is the default)

When an automation AI action does **not** specify a `connection`, it inherits the default provider from env vars. This keeps simple setups simple (one provider) while enabling multi-provider workflows when needed.

## Decision References

- **DEC-009**: AI configuration via environment variables (not app schema) -- follows storage pattern (DEC-007)
