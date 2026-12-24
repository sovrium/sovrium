# AI summary of long notes

> Keep a short summary of a long text field, written by the AI model the operator chose.

Use when the person asks: "summarise long notes automatically", "a one-line summary of each meeting", "shorten what clients write to us".

## What it means

An `ai-summary` field reads `sourceFields` and stores a summary, refreshed when the source changes. The model is set by the operator (`AI_PROVIDER`, `AI_MODEL`), never in the config.

## Config

```yaml
tables:
  - name: meetings
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: notes, type: long-text }
      - { id: 3, name: summary, type: ai-summary, sourceFields: [notes], maxLength: 300 }
```

## Engine features

- **AI Fields**: `ai-summary`, its status and what happens without a provider.
- **AI Providers** (`ai/ai-providers`): `AI_PROVIDER` and `AI_MODEL`, including a local model.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), saving notes fills Summary at once with the trimmed text, then the model's summary replaces it. Without a provider the field reads `failed`, naming what to set.

## When they say it's wrong

- "It costs money": each refresh is a call billed to the operator's key; a local model (`AI_PROVIDER=ollama`) costs nothing per call.
- "Let me approve it first": see **Reviewed AI Values** (`fields/ai-field-review`).
- "Summarise in French": an `ai-generate` field with a `prompt` that says so.
