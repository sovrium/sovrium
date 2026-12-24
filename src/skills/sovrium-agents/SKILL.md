---
name: sovrium-agents
description: 'Use when a Sovrium app''s own AI has to be designed, built or reviewed: an assistant, a chatbot, a support or sales agent, "let the AI answer from our FAQ", "let the AI read this table", RAG on documents, AI fields, AI steps in an automation, voice dictation, a local model with Ollama, or an outside AI client reaching the app''s live data. It plans the agents, the ai-chat component, AI fields and actions, the provider, and proves the agent with realistic questions. Not for editing the config with an AI client or the config MCP (`sovrium-app`), nor the chat rate cap as a launch item (`sovrium-security`).'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium agents

An agent is as good as its answers to real people about real records: test it so.

## With only the edit operations

No operation creates an agent or a chat. A table the agent should answer from is `add_entities`; who may read it is `set_access` (`sovrium-app`). For the agent itself, say plainly you cannot build it here. Call only the tools you were given.

## In a terminal: the loop

1. Write its job in one sentence, its audience, and what it must never do.
2. List the tables and actions the job needs; `tools.actions` holds nothing else.
3. Give it a role of its own, at the lowest level needed. Never `admin`.
4. Write the entry under `agents`: `systemPrompt` (who it is), `instructions` (one rule per line), `tools`, `approval`, `permissions.trigger`, `limits`.
5. Place it: an `ai-chat` component on a page, an automation step, or a schedule.
6. Run `sovrium validate` until it passes.
7. Write ten realistic questions, each with one answer you check in the records first. Include two it must refuse and one that needs two tables.
8. Ask all ten on the running app as two users of different reach. Fix the prompt, tools or permissions, never the expected answer. Ask again.

Manual, in a terminal: `sovrium docs agents/ai-agents`, `sovrium docs components-more/ai-chat-component`.

## Rules

- The provider is the operator's environment: `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`. Never in the config. There is no top-level `ai` key.
- In a chat the agent acts as the person talking to it, with her reach and never more: the tables' permissions protect the data.
- On a schedule or an automation step, it acts with its own role, and has `limits`.
- An action that cannot be undone (`email.send`, `record.delete`) waits for approval: `mode: selective`, listed in `approval.required`.
- Write `permissions.trigger` on every agent people can reach. Omitted, any signed-in caller may use it.
- Table knowledge needs PostgreSQL; on SQLite it retrieves nothing, silently. Documents work on both.
- A page with an `ai-chat` shows an alternative where AI cannot run (`unlessRuntime: ai`).
- An outside AI client reaches what its user may reach, once the operator sets `MCP_ENABLED`. It signs in with her API key (`x-api-key`) or an OAuth token; nothing is declared per table, and no AI provider is needed. The config MCP (`sovrium mcp`, `MCP_CONFIG_WRITE`) edits files, serves no records, and is `sovrium-app`'s.
- An AI field's value is not proof a model wrote it.

## Report

Agent, role, trigger, provider route; each question, expected and actual; fixes; what fails; confidence. End with `Decisions to record: <title — touches>`, or `Decisions to record: none`.

## References

- [references/review-checklist.md](references/review-checklist.md): all rules, an example, the report.
- [references/agents-config.md](references/agents-config.md): every key.
- [references/providers-and-env.md](references/providers-and-env.md): providers.
- [references/knowledge-memory-rag.md](references/knowledge-memory-rag.md): knowledge.
- [references/chat-fields-actions.md](references/chat-fields-actions.md): chat, fields, actions.
- [references/mcp-server.md](references/mcp-server.md): the app's MCP server.
- [references/agent-options.generated.md](references/agent-options.generated.md): every option.
- [references/sources.md](references/sources.md): sources.
