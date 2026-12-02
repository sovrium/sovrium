# Reviewed AI Values

> Have a person accept or dismiss each AI field value before it is stored, with the model's answer waiting as a proposal.

With `review: true`, an AI field's answer waits as a proposal until a person accepts it.

```yaml
- id: 3
  name: ticket_category
  type: ai-categorize
  sourceFields: [subject, body]
  categories: [billing, bug, feature-request, other]
  review: true
```

The field stays empty until then. Its `_aiCompute` entry reads `proposed` and carries the text.

## Accepting and dismissing

A `table` grid shows the proposal in its cell, with **Accept suggestion** and **Dismiss suggestion**. Through the API, accept by writing the value with an ordinary update:

```
PATCH /api/tables/tickets/records/42         # accept: write the proposed value, or your own
POST  /api/tables/tickets/proposals          # ask for proposals: a field and up to 100 record ids
POST  /api/tables/tickets/proposals/dismiss  # dismiss them
```

:::details Who may see and accept a proposal

- A reviewed field needs sign-in: in an app with no `auth` block, nobody can read or accept its proposals.
- The grid buttons show to a person who may read the field and its sources, write the field and update the record. The record drawer and the operator console show the text without the buttons.
- The activity log records an acceptance as the person's.
- Asking, accepting and dismissing need read access to the field and every source field, and write access to the field. A reader missing a source sees that a proposal waits, not its text.
- A visitor not signed in sees only that a proposal waits.
- Only a person's update accepts: one record's update, an edit form, or a batch update (record by record). An automation, an import, a version restore or the table tools make ordinary writes, which end the proposal without accepting it.
- Automation steps, webhooks, live updates, search, table exports and the table tools see that a proposal waits, never its text. The records API and the account export show it to a signed-in reader allowed to see it.

:::

:::details Limits and refusals

- An accepted value is checked like any typed value: a category the field no longer lists answers `400`, and the proposal keeps waiting.
- A proposal lasts 30 days. A field holds at most `AI_PROPOSALS_MAX_PER_FIELD` (10,000) waiting at once.
- A proposal holds at most 32,768 bytes, and no more than the field's `maxLength`. A longer answer is dropped and the field reads `failed`.
- Dismissing also ends a proposal still being computed.
- With no AI provider configured, proposals already held can still be accepted until they expire.
- Turning `review` off hides waiting proposals; they are deleted after 30 days. Turning it on keeps stored values.

:::
