# AI Fields

> **Feature Area**: Tables - Field Types - AI
> **Schema**: `src/domain/models/app/tables/`
> **E2E Specs**: `specs/tables/field-types/ai/`

---

## Overview

AI fields are **computed, read-only** field types that use a configured AI provider to generate values based on other fields in the same record. Like formula fields, they store the computed result in PostgreSQL and are NOT recomputed on every read.

AI fields use a single AI provider configured via environment variables (`AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_TEMPERATURE`). There is no per-field provider selection -- all AI fields share the same provider configuration.

### AI Fields vs Automation AI Actions

| Concern       | AI Fields                            | Automation AI Actions                  |
| ------------- | ------------------------------------ | -------------------------------------- |
| Scope         | Per-record, declarative              | Event-driven, imperative               |
| Trigger       | Record create/update (configurable)  | Workflow events (webhooks, schedules)  |
| Configuration | Field definition in table schema     | Automation rule definition             |
| Output        | Stored in a column on the record     | Side effects (emails, API calls, etc.) |
| Recompute     | On record mutation or manual trigger | On event firing                        |

## AI Field Types

| Field Type    | User Story                           | Description                                 |
| ------------- | ------------------------------------ | ------------------------------------------- |
| AI Summary    | [ai-summary.md](ai-summary.md)       | Summarizes content from source fields       |
| AI Categorize | [ai-categorize.md](ai-categorize.md) | Classifies into one category from a list    |
| AI Tag        | [ai-tag.md](ai-tag.md)               | Multi-label classification into tags        |
| AI Extract    | [ai-extract.md](ai-extract.md)       | Extracts structured JSON from text          |
| AI Generate   | [ai-generate.md](ai-generate.md)     | Free-form text generation from prompt       |
| AI Translate  | [ai-translate.md](ai-translate.md)   | Translates field content to target language |
| AI Sentiment  | [ai-sentiment.md](ai-sentiment.md)   | Analyzes sentiment of text content          |

> **Refinement (two-phase)**: all AI field types follow the two-phase
> baseline-then-refined contract (DEC-030). See
> [ai-compute-refinement.md](ai-compute-refinement.md) for the cross-cutting
> refinement behavior, the `_aiCompute` observable signal, and cross-dialect parity.

> **Review**: an AI field declared `review: true` keeps the model's answer as a
> proposal that a person accepts or dismisses, and is never written by the engine.
> See [ai-review.md](ai-review.md).

## Shared AI Field Properties

All AI field types support the following common properties:

| Property       | Type                                         | Required | Default                  | Description                                                  |
| -------------- | -------------------------------------------- | -------- | ------------------------ | ------------------------------------------------------------ |
| `sourceFields` | `string[]`                                   | Yes      | --                       | Field names in the same table used as input                  |
| `model`        | `string`                                     | No       | `AI_MODEL` env var       | Override the default AI model                                |
| `prompt`       | `string`                                     | No       | Type-specific default    | Custom prompt template with `{{fieldName}}` variable support |
| `temperature`  | `number`                                     | No       | `AI_TEMPERATURE` env var | Override temperature (0-1)                                   |
| `computeOn`    | `"create" \| "update" \| "both" \| "manual"` | No       | `"both"`                 | When to trigger AI computation                               |

### Environment Variables

| Variable         | Required         | Description                                                    |
| ---------------- | ---------------- | -------------------------------------------------------------- |
| `AI_PROVIDER`    | Yes (at runtime) | AI provider identifier (e.g., `openai`, `anthropic`, `ollama`) |
| `AI_API_KEY`     | Yes (at runtime) | API key for the configured provider                            |
| `AI_MODEL`       | No               | Default model (provider-specific default if unset)             |
| `AI_TEMPERATURE` | No               | Default temperature (provider-specific default if unset)       |
| `AI_BASE_URL`    | No               | Custom base URL (for self-hosted providers like Ollama)        |

## Cross-Cutting Acceptance Criteria

These acceptance criteria apply to ALL AI field types.

| Spec ID                       | Criterion                                                                                          | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-AI-CROSS-001 | AI fields require `AI_PROVIDER` env var at runtime; server returns clear error if missing          | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-002 | AI fields are read-only; API rejects manual value writes with 400 error                            | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-003 | `sourceFields` must reference existing fields in the same table; schema validation fails otherwise | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-004 | `sourceFields` cannot reference other AI fields (prevents circular dependencies)                   | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-005 | AI fields store computed result in PostgreSQL (not recomputed on read)                             | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-006 | `computeOn` triggers recomputation appropriately (`create`, `update`, `both`, `manual`)            | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-007 | AI field computation errors do not block record creation; field value is NULL with error logged    | [ ]    |
| APP-TABLES-FIELD-AI-CROSS-008 | Manual recompute via `POST /api/tables/:table/records/:id/recompute` endpoint                      | [ ]    |

---

## Regression Tests

| Spec ID                                     | Workflow                                                                        | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-FIELD-AI-CROSS-REGRESSION`      | Cross-cutting AI field behaviors (env vars, read-only, sourceFields validation) | `[ ]`  |
| `APP-TABLES-FIELD-AI-SUMMARY-REGRESSION`    | Developer creates table with AI summary field and verifies computed output      | `[ ]`  |
| `APP-TABLES-FIELD-AI-CATEGORIZE-REGRESSION` | Developer creates table with AI categorize field and verifies classification    | `[ ]`  |
| `APP-TABLES-FIELD-AI-TAG-REGRESSION`        | Developer creates table with AI tag field and verifies multi-label output       | `[ ]`  |
| `APP-TABLES-FIELD-AI-EXTRACT-REGRESSION`    | Developer creates table with AI extract field and verifies JSON extraction      | `[ ]`  |
| `APP-TABLES-FIELD-AI-GENERATE-REGRESSION`   | Developer creates table with AI generate field and verifies text output         | `[ ]`  |
| `APP-TABLES-FIELD-AI-TRANSLATE-REGRESSION`  | Developer creates table with AI translate field and verifies translation        | `[ ]`  |
| `APP-TABLES-FIELD-AI-SENTIMENT-REGRESSION`  | Developer creates table with AI sentiment field and verifies analysis           | `[ ]`  |

---

## Coverage Summary

| User Story                                | Title                   | Spec Count              | Status |
| ----------------------------------------- | ----------------------- | ----------------------- | ------ |
| US-TABLES-FIELD-TYPES-AI-AI-CROSS-CUTTING | AI Fields Cross-Cutting | 8                       | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-SUMMARY       | AI Summary Fields       | 13                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-CATEGORIZE    | AI Categorize Fields    | 13                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-TAG           | AI Tag Fields           | 14                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-EXTRACT       | AI Extract Fields       | 14                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-GENERATE      | AI Generate Fields      | 13                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-TRANSLATE     | AI Translate Fields     | 12                      | `[ ]`  |
| US-TABLES-FIELD-TYPES-AI-AI-SENTIMENT     | AI Sentiment Fields     | 13                      | `[ ]`  |
| **Total**                                 |                         | **~100 + 8 regression** |        |
