# Agent Definitions

> **Feature Area**: AI Agents - Definitions
> **Schema**: `src/domain/models/app/agents/definition.ts`

## US-AI-AGENTS-DEFINITION-001: Define AI Agents in App Configuration

**As a** developer,
**I want to** define named AI agents in my app configuration,
**so that** I can create autonomous or semi-autonomous actors that perform tasks using my application data.

### Configuration

```yaml
agents:
  - name: support-agent
    role: member
    temperature: 0.3 # optional, overrides AI_TEMPERATURE env var
    maxTokens: 2048 # optional, overrides AI_MAX_TOKENS env var
    systemPrompt: |
      You are a customer support agent for our platform.
      You help resolve tickets by looking up customer information
      and updating ticket status.
    instructions:
      - 'Always check customer history before responding'
      - 'Escalate billing issues to human admins'
      - 'Never share internal notes with customers'
      - 'Use a professional, empathetic tone'
    enabled: true

  - name: data-enrichment-bot
    role: member
    systemPrompt: 'You enrich contact records with publicly available information.'
    instructions:
      - 'Only use publicly available information'
      - 'Flag uncertain data with confidence scores'
    enabled: true

  - name: content-moderator
    role: viewer
    systemPrompt: 'You classify user-generated content as safe, flagged, or blocked.'
    enabled: false # disabled until ready for production
```

### Schema Fields

| Field          | Type     | Required | Default              | Description                                    |
| -------------- | -------- | -------- | -------------------- | ---------------------------------------------- |
| `name`         | string   | Yes      | --                   | Unique kebab-case identifier                   |
| `role`         | string   | Yes      | --                   | Auth role this agent operates as               |
| `temperature`  | number   | No       | `AI_TEMPERATURE` env | Temperature override (0-1)                     |
| `maxTokens`    | number   | No       | `AI_MAX_TOKENS` env  | Max output tokens override                     |
| `systemPrompt` | string   | Yes      | --                   | System prompt defining agent personality/rules |
| `instructions` | string[] | No       | `[]`                 | Additional behavioral instructions             |
| `enabled`      | boolean  | No       | `true`               | Whether agent can execute                      |

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                  | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-DEF-001 | Agent `name` must be unique across all agents in the schema                                                | ✅     |
| APP-AI-AGENT-DEF-002 | Agent `name` must be kebab-case (`/^[a-z0-9]+(-[a-z0-9]+)*$/`)                                             | ✅     |
| APP-AI-AGENT-DEF-003 | Agent `role` must reference a role defined in `auth.roles`                                                 | ✅     |
| APP-AI-AGENT-DEF-004 | Agent `role` referencing a non-existent role causes validation error                                       | ✅     |
| APP-AI-AGENT-DEF-005 | Agent `systemPrompt` is required and must be a non-empty string                                            | ✅     |
| APP-AI-AGENT-DEF-006 | Agent calls the model the operator sets in `AI_MODEL`                                                      | ✅     |
| APP-AI-AGENT-DEF-007 | Agent `temperature` must be between 0 and 1 (inclusive)                                                    | ✅     |
| APP-AI-AGENT-DEF-008 | Agent `temperature` overrides the global `AI_TEMPERATURE` for this agent only                              | ✅     |
| APP-AI-AGENT-DEF-009 | Agent `maxTokens` must be a positive integer                                                               | ✅     |
| APP-AI-AGENT-DEF-010 | Agent `enabled: false` prevents all execution (schedule skipped, API calls return 403)                     | ✅     |
| APP-AI-AGENT-DEF-011 | Agent `enabled` defaults to `true` when not specified                                                      | ✅     |
| APP-AI-AGENT-DEF-012 | Agent `instructions` are appended to `systemPrompt` as numbered rules in the final prompt                  | ✅     |
| APP-AI-AGENT-DEF-013 | Agents without `capabilities` config have NO table/action access (secure by default)                       | ✅     |
| APP-AI-AGENT-DEF-014 | Schema validation fails if `agents` is defined but `auth` is not configured                                | ✅     |
| APP-AI-AGENT-DEF-015 | An app that declares agents boots without `AI_PROVIDER`, and its agent stays readable (inert, not refused) | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/agents/definition.ts`

---

## US-AI-AGENTS-DEFINITION-002: Agent System Prompt Delivery

**As a** developer,
**I want to** ensure the agent's system prompt and temperature configuration, and the operator's model, are correctly delivered to the AI provider,
**so that** each agent behaves according to its defined personality and operational parameters.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                         | Status |
| ----------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-PROMPT-001 | Agent `systemPrompt` is sent as system message to the AI provider                 | ✅     |
| APP-AI-AGENT-PROMPT-002 | The model the operator sets in `AI_MODEL` is sent in the agent's AI request       | ✅     |
| APP-AI-AGENT-PROMPT-003 | Agent `temperature` override is sent in the AI request                            | ✅     |
| APP-AI-AGENT-PROMPT-004 | Default model from `AI_MODEL` env var is used when agent does not specify `model` | ✅     |
| APP-AI-AGENT-PROMPT-005 | Default temperature is used when agent does not specify `temperature`             | ✅     |
| APP-AI-AGENT-PROMPT-006 | System prompt includes injected table context after the agent prompt              | ✅     |
| APP-AI-AGENT-PROMPT-007 | Two agents with different prompts send correct prompts to the AI provider         | ✅     |
| APP-AI-AGENT-PROMPT-008 | System prompt supports template variables (e.g., `{{agent.name}}`)                | ✅     |
| APP-AI-AGENT-PROMPT-009 | Empty `systemPrompt` sends only auto-generated context to the AI provider         | ✅     |
| APP-AI-AGENT-PROMPT-010 | System prompt is not exposed in the chat API response to the user                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/agents/definition.ts`
- **E2E Spec**: `specs/ai/agents/system-prompt.spec.ts`
