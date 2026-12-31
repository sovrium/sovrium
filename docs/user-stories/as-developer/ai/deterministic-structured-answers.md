# Deterministic Structured AI Answers

> **Feature Area**: AI - The model an AI step uses, and how a structured answer is asked for
> **Status**: `[x]` Complete. Each criterion of the behaviour is an acceptance criterion of the story of the feature it belongs to, listed below, where its spec is green; a spec id sits in one story only, so this page repeats none of them. Its own story covers the one case no home story does.

## Context

A model name written into the config breaks the day the operator changes AI provider, and a temperature on a classification only makes the same question get different answers. The model is the operator's (`AI_MODEL`), every structured question is asked deterministically, and the creative knobs stay where the author's intent is creative.

## What is structured and what is creative

- **Structured, asked at temperature 0**: the `ai/classify` and `ai/extract` steps, and the `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` and `ai-translate` fields. Declaring `temperature` or `maxTokens` on one is refused, with a sentence saying why. The temperature is 0 whatever `AI_TEMPERATURE` says; a model that refuses a temperature is sent none. The answer may take up to `AI_MAX_TOKENS`, since the limit a provider reads also covers the thinking a model does first, or the size of the answer itself when that is larger (DEC-2126). A local model on Ollama keeps a limit sized to the answer alone. An answer cut at its limit before it can be used fails the step, naming the limit.
- **Creative, keeping `temperature` and `maxTokens`**: the `ai/generate` step, the `ai-generate` and `ai-summary` fields, and agents (`agents[].temperature`, `agents[].maxTokens`, which override `AI_TEMPERATURE` and `AI_MAX_TOKENS`).
- **No model in the config**: an AI step, an AI field and an agent declaring `model` are refused naming `AI_MODEL`; a `transcribe` step naming one is refused naming `STT_MODEL`. An agent's knowledge retrieval limit and similarity threshold are `AI_RAG_MAX_RESULTS` and `AI_RAG_SIMILARITY` on the server.

## Where the criteria live

| Behaviour                                                                             | Story                                                                                                             |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| An AI step calls `AI_MODEL`; a step naming `model` is refused                         | US-AUTOMATIONS-ACTIONS-AI-GENERATE (`automations/actions/ai.md`)                                                  |
| A transcribe step naming `model` is refused naming `STT_MODEL`                        | US-AUTOMATIONS-ACTIONS-AI-TRANSCRIBE (`automations/actions/ai.md`)                                                |
| An agent or an AI field naming `model` is refused                                     | US-AI-CONFIGURATION-010 (`ai/configuration.md`)                                                                   |
| Knowledge retrieval tuning on an agent is refused, naming the two variables           | US-AUTOMATIONS-ACTIONS-AI-AGENT (`automations/actions/ai.md`)                                                     |
| Classify and extract steps ask at temperature 0, and refuse `temperature`/`maxTokens` | US-AUTOMATIONS-ACTIONS-AI-CLASSIFY, US-AUTOMATIONS-ACTIONS-AI-EXTRACT (`automations/actions/ai.md`)               |
| Structured AI fields ask at temperature 0, and refuse `temperature`/`maxTokens`       | the `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` and `ai-translate` stories (`tables/field-types/ai/`) |
| Generation and summary fields keep the temperature and length they declare            | US-TABLES-FIELD-TYPES-AI-AI-GENERATE, US-TABLES-FIELD-TYPES-AI-AI-SUMMARY (`tables/field-types/ai/`)              |

---

## US-AI-DETERMINISTIC-STRUCTURED-ANSWERS: The operator's defaults reach only creative answers

**As a** developer,
**I want to** know that an operator who raises `AI_TEMPERATURE` for creative writing never changes how a structured question is asked, and that the limit they set with `AI_MAX_TOKENS` is the room it has,
**so that** a classification stays the same label on every instance, whatever its operator tuned.

The criteria above check each step and field on an instance with default settings. This story checks the two together on an instance whose operator tuned both defaults, which no home story does.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-001 | GIVEN an instance with `AI_TEMPERATURE=0.9` and `AI_MAX_TOKENS=2000`, WHEN an `ai-categorize` field is computed, THEN the provider is asked with temperature 0 and a limit of 2000 tokens | ✅     |
| APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-002 | GIVEN the same instance, WHEN a classify step runs, THEN the provider is asked with temperature 0 and a limit of 2000 tokens                                                              | ✅     |
| APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-003 | GIVEN the same instance, WHEN an `ai-summary` field declaring no temperature is computed, THEN the provider is asked with the operator's 0.9                                              | ✅     |
| APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-004 | GIVEN an instance on OpenAI, Anthropic, Mistral or Google with no `AI_MAX_TOKENS`, WHEN a structured question is asked, THEN its limit is 12,288 tokens, and a summary keeps 4,096        | ✅     |
| APP-AI-DETERMINISTIC-STRUCTURED-ANSWERS-005 | GIVEN an instance on an `openai-compatible` server with no `AI_MAX_TOKENS`, WHEN a classify step runs, THEN the server is asked with a limit of 4,096 tokens                              | ✅     |

### Implementation References

- **Decisions**: DEC-1627 and DEC-1653 (output budgets) under DEC-1620, and DEC-2126 with its amendment A1 (the room a thinking model needs), in `docs/user-stories/decisions.md`
- **Declarations**: `src/domain/models/app/automations/actions/ai/`, `src/domain/models/app/tables/fields/field-types/ai/`
- **Spec**: `specs/ai/deterministic-structured-answers.spec.ts`
