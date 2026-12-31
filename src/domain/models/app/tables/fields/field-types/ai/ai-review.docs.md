# Reviewed AI Values

> Have a person accept or dismiss each AI field value before it is stored, with the model's answer waiting as a proposal.

Use when the person asks: "let me approve the AI's category before it is saved", "the AI should suggest, not decide", "review the AI summaries first".

## Operation

No operation ships for this yet: add `review: true` to the AI field in the config.

## Config

```yaml
- { id: 1, name: subject, type: single-line-text }
- { id: 2, name: body, type: long-text }
- {
    id: 3,
    name: ticket_category,
    type: ai-categorize,
    sourceFields: [subject, body],
    categories: [billing, bug, feature-request, other],
    computeOn: create,
    review: true,
  }
```

The field stays empty until a person accepts; its `_aiCompute` entry reads `proposed` and carries the text. A `table` grid shows the proposal in its cell, with **Accept suggestion** and **Dismiss suggestion**. Through the API:

```
PATCH /api/tables/tickets/records/42         # accept: write the proposed value, or your own
POST  /api/tables/tickets/proposals          # ask for proposals: a field and up to 100 record ids
POST  /api/tables/tickets/proposals/dismiss  # dismiss them
```

## Constraints

- A reviewed field needs sign-in: with no `auth` block, nobody can read or accept its proposals.
- Asking, accepting and dismissing need read access to the field and every source field, and write access to the field. The grid buttons also need the right to update the record. A reader missing a source, or a visitor not signed in, sees only that a proposal waits.
- The record drawer and the operator console show the text without the buttons. The activity log records an acceptance as the person's.
- Only a person's update accepts: one record's update, an edit form, or a batch update (record by record). An automation, an import, a version restore or the table tools make ordinary writes, which end the proposal without accepting it.
- Automation steps, webhooks, live updates, search, table exports and the table tools see that a proposal waits, never its text. The records API and the account export show it to a signed-in reader allowed to see it.
- An accepted value is checked like any typed value: a category the field no longer lists answers `400`, and the proposal keeps waiting.
- A proposal lasts 30 days. A field holds at most `AI_PROPOSALS_MAX_PER_FIELD` (10,000) waiting at once.
- A proposal holds at most 32,768 bytes, and no more than the field's `maxLength`; a longer answer is dropped and the field reads `failed`.
- Dismissing also ends a proposal still being computed.
- With no AI provider configured, proposals already held can still be accepted until they expire.
- Turning `review` off hides waiting proposals, deleted after 30 days. Turning it on keeps stored values.

## Prove it live

A new ticket answers `"_aiCompute": { "ticket_category": "proposed" }` with `ticket_category` empty; after **Accept suggestion** it holds `billing`.
