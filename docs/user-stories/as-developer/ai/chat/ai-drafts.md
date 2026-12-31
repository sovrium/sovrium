# Records Drafted by AI

> **Feature Area**: AI Chat - In-Page AI
> **Schema**: `src/domain/models/app/pages/components/action-ai.ts` (`openAiDrafts`)
> **API Schema**: `src/domain/models/api/ai/drafts.ts`
> **API Routes**: `POST /api/ai/drafts`
> **Spec File**: `specs/ai/chat/ai-drafts.spec.ts`
> **Decision**: DEC-1532

---

## US-AI-CHAT-AI-DRAFTS: Records drafted by AI from a page button, created by a person

**As a** developer,
**I want to** put a button on a page that asks one of my app's agents to draft one or more records from a prompt,
**so that** the people writing my app's content (posts, product descriptions, announcements) start from a draft they review, alone or in bulk, without the AI writing anything they did not keep.

### How It Works

1. A `button` carries `action: { action: openAiDrafts, table, agent, fields, maxCount? }`. It is drawn only for a signed-in account the table lets create records, on an instance with an AI provider, for an agent that is not disabled.
2. Clicking it opens a dialog: a box labelled "What to write" (at most 2,000 characters), a number labelled "How many" (1 to `maxCount`, 5 by default, 20 at most), and a "Draft" button. The dialog posts `POST /api/ai/drafts`.
3. The server asks the agent's model, with the agent's system prompt, for that many drafts of `fields`, as a JSON array of objects keyed by field name. The agent's tools are not offered. Each value is checked against its field as a create would check it; a value its field refuses, and any key that is not one of `fields`, is left out of its draft. Nothing is written.
4. The dialog lists the drafts. The person removes any she does not want, and "Create records" creates the ones left through the table's ordinary create, with her own permissions, so field write permissions, required fields, validations, automations and the audit trail apply as for any record she creates.

She changes a value in a record once it is created, where the field's own editor and rules apply (DEC-1532 A1).

Text the model writes is kept as written: a `{{placeholder}}` or a `$` in a draft is stored as those characters, never filled or read as a reference.

### Configuration

```yaml
agents:
  - name: copywriter
    role: member
    systemPrompt: You write short, warm posts for a neighbourhood bakery.
    tools:
      tables: [blog_posts]
      actions: [record.read]
pages:
  - name: posts
    path: /posts
    components:
      - type: button
        content: Draft posts with AI
        action:
          action: openAiDrafts
          table: blog_posts
          agent: copywriter
          fields: [title, summary, reading_minutes]
          maxCount: 3
```

### Who May Use It

- **A signed-in account that may create records of the table.** Without a session the route answers `401`; an account the table does not let create, or a table and agent no `openAiDrafts` on a page she may visit names together, is answered `404`.
- **Counted against her and the agent**, as a summary is (DEC-1531): her allowance with the agent, the agent's daily budget, reserved before the model is asked (DEC-1521 A2), and her chat rate limit; an abandoned request is still counted, once. The dialog says which limit refused her: her allowance, or the agent's limit for the day.
- **Not for a disabled agent.** A button naming an agent declared `enabled: false` is not drawn, and the route answers it `404`.
- **Bounded.** 1 to `maxCount` drafts, a prompt of 1 to 2,000 characters (`400` otherwise, before the model is asked); a model answer that holds no usable draft answers `502`.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                             | Status |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-AI-DRAFTS-001 | A writer asks the agent for two posts from the page button, reviews the drafts, and creates them, and nothing is written before she does                                                                              | ✅     |
| APP-AI-CHAT-AI-DRAFTS-002 | The drafts route answers the drafts holding only the action's fields, each value checked against its field, and writes no record                                                                                      | ✅     |
| APP-AI-CHAT-AI-DRAFTS-003 | Without a session the drafts route answers 401, and it answers 404 to an account that may not create records of the table and to a table and agent no page button declares                                            | ✅     |
| APP-AI-CHAT-AI-DRAFTS-004 | A count outside 1 to the action's maxCount, an empty prompt and a prompt over 2,000 characters are answered 400 before the model is asked                                                                             | ✅     |
| APP-AI-CHAT-AI-DRAFTS-005 | A draft offers the model no tools, and text the model writes is kept as written, so a draft holding placeholders and a dollar sign is created as that literal text                                                    | ✅     |
| APP-AI-CHAT-AI-DRAFTS-006 | Drafts are spent from the writer's allowance with the agent, so once it is spent she is answered 429 and the model is not called                                                                                      | ✅     |
| APP-AI-CHAT-AI-DRAFTS-007 | Validate refuses a drafts button naming a field the table does not have, a field the AI cannot draft, an agent whose tools do not list the table, and a drafts button in an app without sign-in, each naming the page | ✅     |
| APP-AI-CHAT-AI-DRAFTS-008 | A drafts button naming a disabled agent is not drawn, and the drafts route answers it 404 before the model is asked                                                                                                   | ✅     |

### Refusals When the Config Is Read

`sovrium validate` and `sovrium start` refuse, each naming the page:

- "Page '<page>': the openAiDrafts button names field '<field>', which table '<table>' does not have."
- "Page '<page>': the openAiDrafts button names field '<field>', which the AI cannot draft. Name text, number, date, checkbox or single-select fields."
- "Page '<page>': the openAiDrafts button names agent '<agent>', which the app does not declare."
- "Page '<page>': the openAiDrafts button sends table '<table>' to agent '<agent>', whose tools.tables does not list it."
- "Page '<page>': the openAiDrafts button needs sign-in. Declare auth in the app."

The fields the AI may draft: single-line text, long text, email, URL, phone, integer, decimal, currency, percentage, date, date-time, checkbox and single-select (its value one of the options).

### A Help Agent Over the Manual

Agents can also read the manual the binary carries: see [the agent tools](../agents/tools.md), `manual.search` and `manual.read` (`APP-AI-AGENT-TOOLS-021`, `-022`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-ai.ts`
- **Wire contract**: `src/domain/models/api/ai/drafts.ts`
- **E2E Spec**: `specs/ai/chat/ai-drafts.spec.ts`
- **Decision**: DEC-1532
