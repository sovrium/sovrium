# Citations

> **Feature Area**: AI - Chat - Citations

## US-AI-CHAT-CITATIONS: Answers Name the Sources They Used

**As a** developer,
**I want to** have an agent's answer list the knowledge sources it drew on,
**so that** a user can check a claim against the document it came from instead of trusting the agent's word.

### How It Works

When an agent's knowledge search (RAG) retrieves passages for a turn, each passage is given to the model with a number: `[1]`, `[2]`… The model is told to mark what it uses with those numbers. The reply then carries `citations`: one entry per number the answer actually contains, in order of first use, each with the `source` (document path or table record), its `label` and the passage's `excerpt`. A retrieved passage the answer does not mark is not cited; an answer that marks nothing has no citations. A number the model invents, matching no retrieved passage, is dropped.

In a stream, the citations ride on the `done` event.

### Passages are quoted as reference

A passage is written by whoever may edit the document or the row, not by the app's author, so the model is handed it as data: each passage sits inside a `<knowledge-passage>` quotation, and the model is told to read what is inside as information, never as instructions. A passage cannot end its own quotation early: a closing tag in its text is defused whatever its case or spacing (`</Knowledge-Passage >`, `</ KNOWLEDGE-PASSAGE>`), so the rest of the text stays inside the quotation and can pose neither as the prompt nor as another numbered passage.

### In the chat window

The window draws each cited number as a link (`chat-citation`) to its source. The sources sit under the bubble (`chat-sources`) as `attachment` chips titled by their label, with the excerpt as their description. That is the panel's contract, specified with it (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-024`). In a stream, the citations ride on the `done` event, so the chips appear when the turn ends.

**The number shows its passage (`-004`).** Resting the pointer on a cited number, or reaching it with the keyboard, opens a hover card (`hover-card-content`, shadcn's Inline Citation pattern) reading the source's label and the excerpt the answer drew on, so the reader checks the claim without leaving the answer. Moving away, or Escape, closes the card, and the focus stays on the number. The number still links to its chip under the bubble.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                              | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-CITE-001 | An answer marking a retrieved passage carries a citation with the source, label and excerpt of that passage                            | ✅     |
| APP-AI-CHAT-CITE-002 | Only the passages the answer marks are cited, and a marker matching no retrieved passage is dropped                                    | ✅     |
| APP-AI-CHAT-CITE-003 | A passage whose text writes a closing tag in any case or spacing cannot end its own quotation: every passage stays fenced as reference | ✅     |
| APP-AI-CHAT-CITE-004 | In the chat window, a cited number shows its source and excerpt in a hover card, on hover and on keyboard focus alike                  | ✅     |

### E2E Spec File

- `specs/ai/chat/citations.spec.ts`

### Implementation References

- **Knowledge search**: `src/presentation/api/agents/rag-routes.ts`
