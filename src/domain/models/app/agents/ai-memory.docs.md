# AI Memory

> Context that persists beyond a single message: two independent tiers, documents looked up and facts learned, both off by default.

Use when the person asks: "the assistant should remember each customer's preferences", "remember what we told it last week", "look things up in our FAQ before answering", "two assistants should not share what they learn".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: support-agent
    role: member
    systemPrompt: Be helpful and remember the customer's preferences.
    memory:
      knowledge: { enabled: true, sources: [faq, docs] }
      facts:
        enabled: true
        maxFacts: 100 # the default
        namespace: support # default: the agent's name
```

<!-- sovrium:options AgentMemorySchema -->

| Tier        | Persistence       | Direction  | Purpose                                         |
| ----------- | ----------------- | ---------- | ----------------------------------------------- |
| `knowledge` | Read-only sources | Read       | Retrieves relevant documents by semantic search |
| `facts`     | Across sessions   | Read/write | Remembers what the agent learns over time       |

## Constraints on knowledge memory

- Before each call, Sovrium searches `sources` and adds the closest documents to the context. The agent's `knowledge` block decides what is indexed; this tier decides what is retrieved (**AI RAG**).
- At most `AI_RAG_MAX_RESULTS` documents come back (default 5), each at least `AI_RAG_SIMILARITY` similar (default 0.5). Raise the threshold if loosely related material comes back; lower it if an obvious match is missed.

## Constraints on facts memory

- The agent decides what is worth remembering, and recalls facts by relevance to the task.
- Facts are partitioned by `namespace`, so two agents never read each other's facts, and one customer's facts never reach another's conversation.
- In an app serving several customer organisations, `maxFacts` is counted in each one, and apart for staff working in none.
- `POST /api/ai/agents/{name}/recall` returns only facts learned from tables the user still lists. A fact from a table she lost access to stays stored, and comes back if she regains it.
- With `auth.passkeys.requireForAdmin` on, what an agent that reads files on the server learned is recalled to an admin only in a passkey session, through any agent sharing its `namespace`. A password session or an API key gets the other facts.
- Chat history is not set here: every signed-in user's conversations are kept (**AI Conversation History**).

## Prove it live

Tell the agent a customer prefers email, then in a new conversation ask how to contact that customer: it answers email. `POST /api/ai/agents/support-agent/recall` lists the fact.
