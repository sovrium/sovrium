# AI Field Status and Refinement

> How an AI field's value arrives: a local value at once, a model's answer later, and the status that says which one a record holds.

Use when the person asks: "the AI summary is empty", "the category never changes", "is this value from the AI?", "the AI fields stay pending", "I imported 5,000 rows and the AI is slow".

## Operation

No operation ships for this yet: an AI field and its `computeOn` are edited in the config.

## Config

```yaml
- { id: 1, name: transcript, type: long-text }
- { id: 2, name: summary, type: ai-summary, sourceFields: [transcript] }
```

A record answers `"_aiCompute": { "summary": "refined" }` beside its fields: `pending`, `refined`, `failed` or `skipped`. A grid marks the unsettled ones.

## Constraints

- A write stores a value computed locally at once, so the record is never blank; a background refinement then replaces it with the model's answer.
- A value is not proof that a model produced it: when the refinement never lands, the local value stays and reads like a model result. Check the status before an AI field decides anything.
- A value written into an AI field is kept as written and reads `skipped`. Sending the current value back unchanged, as an edit form does, is not writing it.
- A form default is a written value (`skipped`): give an AI field no default to have it refined. An upsert or overwriting import typing a value does the same.
- No provider configured: the app boots, nothing refines, and each AI field reads `failed`, naming the missing provider. The refinements stay owed; the next start with a provider fills them, four calls at a time, each billed to the provider key.
- At most 4 refinements reach the provider at once; on a hosted provider at most 600 start per minute (`AI_CHAT_RATE_WINDOW`). One signed-in person's writes start at most 500 per window; visitors count as one person. A bulk write refines over a few minutes, and no row is dropped.
- The database refusing the refined value (a constraint of your own on the column): the field reads `failed` and keeps its local value; the server log names the table, field, record and error code.
- A source changing mid-refinement discards that refinement and refines again. A write clearing every source empties the field and its status; nothing is sent.
- A record in the trash is not sent; it refines at the next start after it is restored.
- After a restart, owed refinements resume, except for a field since switched to `computeOn: manual` (marked `skipped`) or a deleted record.
- Removing, renaming or retyping a field, or switching it to `computeOn: manual`, takes effect at the next start. A manual field keeps exactly what was written.

## Prove it live

`GET /api/tables/calls/records/1` answers `"_aiCompute": { "summary": "refined" }`; with no provider set, it reads `failed`.
