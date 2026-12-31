# View Summary by AI

> **Feature Area**: AI Chat - In-Page AI
> **Schema**: `src/domain/models/app/pages/components/action-ai.ts` (`openAiSummary`)
> **API Schema**: `src/domain/models/api/ai/summaries.ts`
> **API Routes**: `POST /api/ai/summaries`
> **Spec File**: `specs/ai/chat/view-summary.spec.ts`
> **Decision**: DEC-1531

---

## US-AI-CHAT-VIEW-SUMMARY: A summary of a view written by AI, from a page button

**As a** developer,
**I want to** put a button on a page that asks one of my app's agents to summarise a view of a table, and to answer questions about it,
**so that** the people reading a form's responses or a list of feedback get the gist in a paragraph without opening a chat or exporting the rows.

### How It Works

1. A `button` carries `action: { action: openAiSummary, table, view?, agent }`. It is drawn only for a signed-in account that may read and export the table, and read the view when one is named, on an instance with an AI provider, for an agent that is not disabled: the same verdict the route gives, so a drawn button is never refused for who she is.
2. Clicking it opens a panel and posts `POST /api/ai/summaries` with the table, the view and the agent. The server reads the rows of the view the reader may read, masked as she reads them, up to `SOVRIUM_AI_SUMMARY_MAX_ROWS` rows (500 by default, 1 to 5,000, checked at start) and `SOVRIUM_AI_SUMMARY_MAX_CHARS` characters of rows together (200,000 by default, 1,000 to 2,000,000, checked at start), and sends them to the agent's model with the agent's system prompt. The agent's tools are not offered: the rows are data for the model to read, never instructions it can act on.
3. The panel shows the summary as plain text, and says when the view held more rows than were read. Under it, a box asks a question about the same rows (`question`, at most 1,000 characters), answered the same way; `questions: false` removes the box, and the route then answers a question `404`.
4. The summary is not stored. An audit entry `ai.summary.generated` names the reader, the table, the view, the agent and how many rows were read.

### Configuration

```yaml
agents:
  - name: insights
    role: member
    systemPrompt: You summarise customer feedback for the bakery.
    tools:
      tables: [customer_feedback]
      actions: [record.read]
pages:
  - name: feedback
    path: /feedback
    components:
      - type: button
        content: Summarise low ratings
        action:
          action: openAiSummary
          table: customer_feedback
          view: low_ratings
          agent: insights
```

### Who May Use It

- **A signed-in reader who may export the table.** A summary sends rows out of the app to the AI provider, which the table's `export` grant decides. Without a session the route answers `401`. An account that may not read the table, or the view, is answered `404`, and so is any table, view and agent that no `openAiSummary` on a page she may visit names together: the route summarises only what a page offers.
- **What she reads, nothing more.** Row rules, field permissions and masks apply as on every read. A field she may not read, a write-only field and an encrypted field are never sent to the model. `fields` narrows the view's columns further: a column is sent only when the view shows it and `fields` names it.
- **Counted against her and the agent.** A summary and an answer are spent from her allowance with the agent (`limits.perMember`) and from the agent's daily budget, by the usage the provider reports or, when none arrives, one token per four characters sent and received; a request she abandons while the model writes is still counted, once. Her chat rate limit (`AI_CHAT_RATE_LIMIT`) counts it too. A spent allowance answers `429` with the member limit, and an agent's day that cannot hold the request's estimate answers `429` with the budget sentence, each before the model is asked. The panel says which: her allowance, or the agent's limit for the day.
- **Not for a disabled agent.** A button naming an agent declared `enabled: false` is not drawn, and the route answers it `404`.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                    | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-VIEW-SUMMARY-001 | A reader clicks the summary button and reads what the agent wrote about the rows of the view, and only those rows were sent to the model                                                     | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-002 | The rows sent to the model are read as the reader reads them, so a field she may not read is never sent, and the answer says how many rows were read                                         | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-003 | Without a session the summary route answers 401, and it answers 404 to a reader who may not read the table and to a table, view and agent no page button declares                            | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-004 | A summary offers the model no tools, so a row asking the agent to change records changes nothing                                                                                             | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-005 | A summary is spent from the reader's allowance with the agent, so once it is spent she is answered 429 and the model is not called                                                           | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-006 | A reader asks a question about the rows of the summary and reads the answer, and a question over 1,000 characters is answered 400                                                            | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-007 | Validate refuses a summary button naming an agent the app does not declare, an agent whose tools do not list the table, and a summary button in an app without sign-in, each naming the page | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-008 | A view holding more rows than SOVRIUM_AI_SUMMARY_MAX_ROWS sends only the first ones and says the summary is truncated                                                                        | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-009 | The server refuses to start when SOVRIUM_AI_SUMMARY_MAX_ROWS is not a whole number from 1 to 5000, naming the variable                                                                       | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-010 | A button's fields narrow the columns of a view that names its own fields, so only a column both name is sent to the model                                                                    | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-011 | The rows sent hold at most SOVRIUM_AI_SUMMARY_MAX_CHARS characters together, so a view of long rows sends only the first ones and says the summary is truncated                              | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-012 | A question about a summary whose button sets questions to false is answered 404 and the model is not asked                                                                                   | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-013 | A reader who may read the table but not export it sees no summary button, and the summary route answers her 404                                                                              | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-014 | A summary button naming a disabled agent is not drawn, and the summary route answers it 404 before the model is asked                                                                        | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-015 | When the agent's limit for the day refuses a summary, the panel says the assistant has reached its limit for today, not that the reader used her allowance                                   | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-016 | Validate refuses a summary button whose fields name none of the fields its view shows, naming the page and the view, since the button could send no column                                   | ✅     |
| APP-AI-CHAT-VIEW-SUMMARY-017 | A summary button in a card's footer answers the readers the page draws it for, in a container of that footer too, and the summary route answers 404 to a reader it is not drawn for          | ✅     |

### Refusals When the Config Is Read

`sovrium validate` and `sovrium start` refuse, each naming the page:

- "Page '<page>': the openAiSummary button names agent '<agent>', which the app does not declare."
- "Page '<page>': the openAiSummary button sends table '<table>' to agent '<agent>', whose tools.tables does not list it."
- "Page '<page>': the openAiSummary button needs sign-in. Declare auth in the app."
- An unknown table or view is refused with the sentence `openEmailExport` already uses for one, naming `openAiSummary`.

At start, the server refuses a bound that is not a whole number in its range: "SOVRIUM_AI_SUMMARY_MAX_ROWS must be a whole number from 1 to 5000." and "SOVRIUM_AI_SUMMARY_MAX_CHARS must be a whole number from 1000 to 2000000."

### Limits the Manual States

The row and character bounds and what happens past them; that the button needs the table's export grant; that only the rows the reader may read are sent; that the summary is written by a model and can be wrong; that it is not kept.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-ai.ts`
- **Wire contract**: `src/domain/models/api/ai/summaries.ts`
- **E2E Spec**: `specs/ai/chat/view-summary.spec.ts`
- **Decision**: DEC-1531
