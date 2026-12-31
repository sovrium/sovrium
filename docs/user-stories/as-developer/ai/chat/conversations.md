# Conversation Management in the Chat

> **Feature Area**: AI - Chat - Conversations

## US-AI-CHAT-CONVERSATIONS: Find, Edit, Regenerate and Branch Conversations

**As a** developer,
**I want to** have the chat window list a user's past conversations and let them edit a message or regenerate an answer without losing what came before,
**so that** a user can come back to a thread, correct a question, or ask for another answer, the way they do in any modern assistant.

### How It Works

Conversations are stored per user and per agent (see [conversation history](../memory/conversation-history.md)). This story adds what the window does with them, and the branch a conversation becomes once a message is edited or regenerated.

- **List and switch**: the window shows the user's conversations with the current agent, newest first, by title; choosing one loads its messages.
- **Edit**: `POST /api/ai/conversations/{sessionId}/messages/{messageId}/edit` with new text replaces a user message from that point on: a new branch starts at the edited message, the agent answers it, and the previous branch is kept.
- **Regenerate**: `POST /api/ai/conversations/{sessionId}/messages/{messageId}/regenerate` asks for another answer to the same user message; the new answer is a sibling of the old one.
- **Branches**: reading a conversation returns its current branch; each message that has siblings lists them, so the window can show "2 of 3" and switch.

- **Asking from an earlier answer**: a streamed turn may name `parentId`, the answer it follows (the last message of the branch the reader is on). It is saved below that answer, as a new branch beside whatever already followed it. Only an earlier **answer** of the caller's own conversation counts: a message of another user, of another of her conversations, an id that names nothing, or one of her own questions is ignored, and the turn follows the current branch. A question is never saved under a question.

### In the chat window

Without `ai-chat.conversations: true`, the panel draws no list. The conversation routes never read the key, so the server criteria (APP-AI-CHAT-CONV-002 … -004) hold on an app without it.

With `conversations: true`, the panel's header holds a **Conversations** button (`chat-conversations-trigger`). It opens a popover holding a `navigation` named "Conversations", with one link per conversation (`chat-conversation`, titled by its first question, newest first) and a **New conversation** button (`chat-new-conversation`). Choosing a link loads that conversation's current branch into the transcript as `message` turns, and later turns continue it. Edit, Regenerate and the "2 / 2" pager sit in each turn's `message-footer`. They are the panel's contract and are specified with it (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-025`).

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                              | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-CONV-001 | The chat window lists the past conversations of the user with its agent, newest first, and choosing one shows its messages                                             | ✅     |
| APP-AI-CHAT-CONV-002 | Editing a user message starts a new branch from it: the agent answers the new text, and the old branch is kept as a sibling                                            | ✅     |
| APP-AI-CHAT-CONV-003 | Regenerating an answer adds a sibling answer to the same question, sent to the model without the old answer                                                            | ✅     |
| APP-AI-CHAT-CONV-004 | The conversation of another user cannot be edited or regenerated: both answer 404 and nothing changes                                                                  | ✅     |
| APP-AI-CHAT-CONV-005 | A turn follows the parent it names only when that is an earlier answer of the caller's own thread; any other parent is ignored and the turn follows the current branch | ✅     |

### E2E Spec File

- `specs/ai/chat/conversations.spec.ts`

### Implementation References

- **Conversation routes**: `src/presentation/api/agents/conversations-routes.ts`
- **Window controls**: `src/presentation/islands/ai-chat-island/chat-branch-controls.tsx` (the list, and each turn's Edit, Regenerate and pager)
