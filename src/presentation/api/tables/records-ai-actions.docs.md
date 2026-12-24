# AI Summaries and Drafts

> A button that lets one of the app's agents summarise a view, and answer questions about its rows, for the reader who clicks it.

Use when the person asks: "summarise the low ratings for me", "what do customers complain about most", "ask the AI about this list", "an AI summary of this week's tickets".

## Operation

No operation ships for this yet: put an `openAiSummary` button on a page. It opens a panel where the agent summarises the view through `POST /api/ai/summaries`; unless `questions: false`, the reader can also ask about the same rows. To draft new records, see **AI Drafts**.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: insights
    role: member
    systemPrompt: You summarise customer feedback in plain words.
    tools: { tables: [customer_feedback], actions: [record.read] } # the consent that its provider receives the rows
tables:
  - name: customer_feedback
    fields: [{ id: 1, name: comment, type: long-text }, { id: 2, name: rating, type: integer }]
    permissions: { read: [admin, member], export: [admin, member] }
    views: [{ id: low_ratings, name: Low ratings }]
pages:
  - name: feedback
    path: /feedback
    components:
      - type: button
        content: Summarise low ratings
        action:
          { action: openAiSummary, table: customer_feedback, view: low_ratings, agent: insights }
```

## Constraints on what is sent

- The agent lends its model and prompt, never its tools. It reads the reader's own export of the view; `fields` narrows the columns.
- Nothing is stored but one audit entry naming the reader, table, view, agent and row count.
- Write-only and encrypted fields are never sent. Each cell is cut at 2,000 characters.
- At most `SOVRIUM_AI_SUMMARY_MAX_ROWS` rows (500 by default, 1 to 5000) and `SOVRIUM_AI_SUMMARY_MAX_CHARS` characters (200,000 by default, 1000 to 2000000). The panel says how many rows were read.
- The button shows only to signed-in readers who may read and export the table and read the view, with an AI provider and an enabled agent.

## Constraints on refusals

- Refused at load: an unknown agent, an agent whose `tools.tables` does not list the table, an app without sign-in, an unknown view or field, and `fields` naming none of the view's fields ("…the openAiSummary button's fields name none of the fields view '<view>' shows, so it would send no column. Name a field the view shows.").
- The route answers only when a page the reader may open has a matching button; otherwise `404`, as for a disabled agent or a table or view she may not read. `401` without a session; `400` for a question over 1,000 characters; `503` without an AI provider.
- It counts toward her chat rate limit, her `limits.perMember` allowance (`MEMBER_AI_LIMIT`) and the agent's `limits.maxTokensPerDay` (`AGENT_DAILY_BUDGET`), all `429`. The panel says "You have used your AI allowance for now.", "This assistant has reached its limit for today. It starts again at midnight UTC.", "Too many requests. Try again in a moment." or "The assistant is unavailable right now."

## Prove it live

With an AI provider set, the button on `/feedback` opens a panel that names how many rows it read; the console's audit log gains one entry for it.
