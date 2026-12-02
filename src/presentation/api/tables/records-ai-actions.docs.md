# AI Summaries and Drafts

> An agent that summarises a view and answers questions about its rows, and an agent that drafts new records for a person to review.

`openAiSummary` opens a panel where one of the app's agents summarises a view. Unless `questions: false`, the reader can also ask about the same rows.

```yaml
type: button
content: Summarise low ratings
action: { action: openAiSummary, table: customer_feedback, view: low_ratings, agent: insights }
```

The agent lends its model and prompt, never its tools. It reads the reader's own export of the view; `fields` narrows the columns.

:::details Summary limits and refusals

- Nothing is stored but one audit entry naming the reader, table, view, agent and row count.
- Write-only and encrypted fields are never sent. Each cell is cut at 2,000 characters.
- At most `SOVRIUM_AI_SUMMARY_MAX_ROWS` rows (500 by default, 1 to 5000) and `SOVRIUM_AI_SUMMARY_MAX_CHARS` characters (200,000 by default, 1000 to 2000000). The panel says how many rows were read.
- `POST /api/ai/summaries` answers only when a page the reader may open has a matching button. Otherwise `404`, as for a disabled agent or a table or view she may not read. `401` without a session; `400` for a question over 1,000 characters; `503` without an AI provider.
- It counts toward her chat rate limit, her `limits.perMember` allowance (`MEMBER_AI_LIMIT`) and the agent's `limits.maxTokensPerDay` (`AGENT_DAILY_BUDGET`), all as `429`. The panel says "You have used your AI allowance for now.", "This assistant has reached its limit for today. It starts again at midnight UTC.", "Too many requests. Try again in a moment." or "The assistant is unavailable right now."
- Refused at load: an unknown agent, an agent whose `tools.tables` does not list the table (listing it is the consent that its provider receives the rows), an app without sign-in, an unknown view or field, and `fields` naming none of the view's fields: "Page '<page>': the openAiSummary button's fields name none of the fields view '<view>' shows, so it would send no column. Name a field the view shows."
- The button shows only to signed-in readers who may read and export the table and read the view, with an AI provider and an enabled agent.

:::

## Drafting records with AI

`openAiDrafts` opens a dialog where a person describes what she wants, up to 2,000 characters, and how many (1 to `maxCount`, default 5, at most 20). The agent drafts that many records of `fields`.

```yaml
type: button
content: Draft posts with AI
action:
  {
    action: openAiDrafts,
    table: blog_posts,
    agent: copywriter,
    fields: [title, summary],
    maxCount: 10,
  }
```

Nothing is written until she clicks "Create records". Each draft she keeps is created with her own permissions.

:::details Draft rules and refusals

- Fields a draft may fill: single-line text, long text, email, URL, phone number, integer, decimal, currency, percentage, date, date-time, checkbox and single-select. Any other type, an unknown field or agent, an agent whose `tools.tables` lacks the table, or an app without sign-in is refused at load.
- A value its field refuses, and any key outside `fields`, is left out of the draft. `{{name}}` and `$` are kept as literal text.
- `POST /api/ai/drafts` answers only behind a matching button, for a person who may create records. `401` without a session, `404` otherwise; `400` for an empty or over-long prompt or a count out of range; `502` when no usable draft came back; `503` without an AI provider.
- It costs what a summary costs and is refused the same way. A disabled agent drafts nothing.

:::
