# Context Awareness

> **Feature Area**: AI - Chat - Context Awareness
> **API Schema**: `src/domain/models/api/ai/chat.ts`

## US-AI-CHAT-CONTEXT: Context Awareness

**As a** developer,
**I want to** have the chat interface automatically aware of the application's table schemas, user permissions, and current page context,
**so that** the AI can provide relevant, accurate responses without the user needing to explain the data model.

### How It Works

When `AI_PROVIDER` is configured, the platform **natively** assembles a system prompt context for every chat request. No YAML configuration is needed -- the platform auto-detects all tables, fields, user permissions, and available automations at runtime. The context is assembled per-request based on the authenticated user's RBAC role and the current page.

### Native Context Injection

The platform automatically includes:

**Injected (AI receives this)**:

| Context Type          | Content                                                | Source                                    |
| --------------------- | ------------------------------------------------------ | ----------------------------------------- |
| Table schemas         | Table names, field names, field types, relationships   | Auto-detected from configured tables      |
| User permissions      | Which tables/fields the user can read/write            | RBAC role resolution                      |
| Available automations | Automation names and descriptions the user can trigger | Auto-detected from configured automations |
| Current page          | Which page the user is on, `allowedTables` scope       | Page component context (if applicable)    |
| Conversation history  | Previous messages in the current session               | Memory storage (native, always active)    |

**NOT injected (AI does NOT receive this)**:

| Excluded Data         | Reason                                           |
| --------------------- | ------------------------------------------------ |
| Raw record data       | Queried on demand, not pre-loaded into context   |
| User credentials      | Security -- passwords, tokens never in context   |
| Other users' data     | RBAC isolation -- only permitted data accessible |
| Full SQL schema       | Only abstracted table/field metadata, not DDL    |
| Environment variables | Secrets never exposed to AI context              |

### System Prompt Context Structure

The platform generates this structure automatically from the application's current state:

```json
{
  "tables": [
    {
      "name": "tickets",
      "fields": [
        { "name": "id", "type": "number", "access": "read" },
        { "name": "title", "type": "single-line-text", "access": "read-write" },
        {
          "name": "status",
          "type": "single-select",
          "access": "read-write",
          "options": ["open", "in-progress", "resolved", "closed"]
        },
        {
          "name": "priority",
          "type": "single-select",
          "access": "read-write",
          "options": ["low", "medium", "high", "critical"]
        },
        { "name": "assignee", "type": "single-line-text", "access": "read" },
        { "name": "created_at", "type": "datetime", "access": "read" }
      ]
    },
    {
      "name": "customers",
      "fields": [
        { "name": "id", "type": "number", "access": "read" },
        { "name": "name", "type": "single-line-text", "access": "read-write" },
        { "name": "email", "type": "email", "access": "read" }
      ]
    }
  ],
  "automations": [
    { "name": "weekly-report", "description": "Generate weekly sales report", "canTrigger": true },
    { "name": "daily-sync", "description": "Sync data with external CRM", "canTrigger": false }
  ],
  "pageContext": {
    "page": "support-dashboard",
    "allowedTables": ["tickets", "customers"]
  },
  "user": {
    "role": "member",
    "name": "Alice Johnson"
  }
}
```

### Environment Variables

No configuration needed -- context generation is fully native. The following env vars allow ops-level overrides:

| Variable                | Description                                      | Default |
| ----------------------- | ------------------------------------------------ | ------- |
| `AI_CONTEXT_MAX_TABLES` | Max tables included in context (performance cap) | `50`    |
| `AI_CONTEXT_MAX_FIELDS` | Max fields per table in context                  | `100`   |

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                               | Status |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-CONTEXT-001 | Context includes table names, field names, and field types for all tables the user can access                                                                                                                           | ✅     |
| APP-AI-CHAT-CONTEXT-002 | Context includes field-level access indicators (read, read-write, none) per user role                                                                                                                                   | ✅     |
| APP-AI-CHAT-CONTEXT-003 | Context excludes tables the user has no permission to access                                                                                                                                                            | ✅     |
| APP-AI-CHAT-CONTEXT-004 | Context excludes fields the user has no permission to read                                                                                                                                                              | ✅     |
| APP-AI-CHAT-CONTEXT-005 | Context includes available automation names and descriptions (only triggerable ones)                                                                                                                                    | ✅     |
| APP-AI-CHAT-CONTEXT-006 | Context includes `pageContext` when chat is used from a page component                                                                                                                                                  | ✅     |
| APP-AI-CHAT-CONTEXT-007 | Context does NOT include raw record data (records are queried on demand)                                                                                                                                                | ✅     |
| APP-AI-CHAT-CONTEXT-008 | Context does NOT include user credentials, tokens, or environment variables                                                                                                                                             | ✅     |
| APP-AI-CHAT-CONTEXT-009 | Context includes single-select and multi-select field options for accurate filtering                                                                                                                                    | ✅     |
| APP-AI-CHAT-CONTEXT-010 | Context is regenerated per-request to reflect current user permissions (not cached stale)                                                                                                                               | ✅     |
| APP-AI-CHAT-CONTEXT-011 | The context names no table the records list admits the reader no row of (a table she may read no field of, a scope table on which she holds no grant) and describes a scope table on which a grant admits her some rows | ✅     |
| APP-AI-CHAT-CONTEXT-012 | Of a table the reader lists, the context names only the fields her records list shows her, those she reads herself and those a grant on one of its rows opens to her                                                    | ✅     |

### E2E Spec File

- `specs/ai/chat/context.spec.ts`

### Implementation References

- **Context Builder**: `src/presentation/api/agents/chat-context-prompt.ts` (+ `chat-table-projection.ts` — the table/field projection the prompt is assembled from)
- **Permission Resolution**: `src/domain/models/app/auth/permission-evaluator-service.ts`
