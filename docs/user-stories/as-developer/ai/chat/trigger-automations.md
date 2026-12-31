# Trigger Automations via Chat

> **Feature Area**: AI - Chat - Trigger Automations
> **API Schema**: `src/domain/models/api/ai/chat.ts`

## US-AI-CHAT-TRIGGER-AUTOMATIONS: Trigger Automations and Work with Results

**As a** developer,
**I want to** enable users to trigger automations and view their results through the chat interface,
**so that** users can execute business workflows conversationally without navigating to the automations UI.

### How It Works

When `AI_PROVIDER` is configured, the chat API **natively** supports automation triggering. The platform auto-detects all configured automations and their trigger types. Users describe the automation they want to run in natural language. The AI resolves the request against available automations, checks that the user has permission (only automations with `manual` trigger type and matching role restrictions), executes it, and returns the results in the conversation. No YAML configuration is needed -- automation discovery is automatic.

### Who may run an automation from the chat

The chat is one more road to a `manual` automation, beside the direct trigger
route (`POST /api/automations/:name/trigger`) and the MCP automation tool, and
it obeys the same role rule they do (DEC-307). Two gates, both judged on the
role of the person chatting:

1. **`permissions.trigger`**, when the automation declares it, narrows who may
   ask. Undeclared, it admits anyone signed in. It never widens past gate 2: a
   trigger permission naming `member` does not let a member run an automation
   whose manual trigger still requires `admin` (`APP-AI-CHAT-TRIGGER-019`).
2. **The manual trigger's `requiredRole`** — `admin` when the trigger declares
   none — holds exactly as on the direct trigger route. An admin, or the app's
   top role, satisfies any requirement.

A caller either gate refuses gets the refusal a `permissions.trigger` denial
already gets (`404`, `APP-AI-CHAT-TRIGGER-003` / `-006`), and no run starts.
An author who wants members to run an automation from the chat declares
`requiredRole: member` on its manual trigger, which opens the direct trigger
route and the MCP tool to them in the same stroke.

The chat checks both gates, as the other two roads do. `APP-AI-CHAT-TRIGGER-013`
pins that a viewer runs no automation her trigger does not open to her, and
`-018` that an undeclared trigger permission stays open.

### API

**Trigger an automation**:

```http
POST /api/ai/chat
Content-Type: application/json

{
  "message": "Run the weekly report automation",
  "sessionId": "sess_abc123"
}
```

**Response**:

```json
{
  "reply": "The 'weekly-report' automation completed successfully in 3.2 seconds.\n\nResults:\n- Total revenue: $45,230\n- New customers: 28\n- Orders processed: 156",
  "actions": [
    {
      "type": "automation",
      "description": "Triggered the 'weekly-report' automation and completed successfully in 3.2 seconds"
    }
  ],
  "sessionId": "sess_abc123"
}
```

**Check automation result**:

```http
POST /api/ai/chat
{
  "message": "What was the result of the last inventory check?",
  "sessionId": "sess_abc123"
}
```

**Response**:

```json
{
  "reply": "The last 'inventory-check' automation ran 2 hours ago and found:\n- 12 products below reorder threshold\n- 3 products out of stock\n- Total inventory value: $234,567",
  "actions": [
    {
      "type": "query",
      "table": "_automation_runs",
      "description": "Retrieved last run of inventory-check automation"
    }
  ],
  "sessionId": "sess_abc123"
}
```

### Example Interactions

| Natural Language                                   | Action                                           |
| -------------------------------------------------- | ------------------------------------------------ |
| "Run the weekly report automation"                 | Trigger `weekly-report` automation               |
| "Send welcome email to new signups from today"     | Trigger `welcome-email` with filter parameters   |
| "What was the result of the last inventory check?" | Query last run of `inventory-check` automation   |
| "How many times did the daily-sync run this week?" | Query automation run history                     |
| "Cancel the running export-data automation"        | Cancel in-progress automation run (if supported) |
| "Run the monthly-cleanup automation for March"     | Trigger with parameters (month filter)           |

### Environment Variables

| Variable                     | Description                                   | Default |
| ---------------------------- | --------------------------------------------- | ------- |
| `AI_CHAT_AUTOMATION_TIMEOUT` | Max seconds to wait for automation completion | `60`    |

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                     | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-TRIGGER-001              | Chat triggers an automation when user says "Run the weekly report"                                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-TRIGGER-002              | Chat only triggers automations with `manual` trigger type                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-TRIGGER-003              | Chat respects automation role restrictions (user must have permission to trigger)                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-TRIGGER-004              | Chat returns automation results in the conversation after completion                                                                                                                                                                                                                          | ✅     |
| APP-AI-CHAT-TRIGGER-005              | Chat returns automation run status (completed, failed, running) in the response                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-TRIGGER-006              | Chat returns 404 when user attempts to trigger an automation they don't have permission for (S1 anti-enumeration)                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-TRIGGER-007              | Chat retrieves the last automation run result when asked "What was the result of..."                                                                                                                                                                                                          | ✅     |
| APP-AI-CHAT-TRIGGER-008              | Chat response `actions` array includes automation name, runId, status, and duration                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-TRIGGER-009              | Chat supports passing parameters to automations (e.g., date range, filter values)                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-TRIGGER-010              | Chat logs all automation triggers in activity monitoring                                                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-TRIGGER-011              | Chat returns an error message when the referenced automation does not exist                                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-TRIGGER-012              | Chat waits for automation completion and returns results (configurable via `AI_CHAT_AUTOMATION_TIMEOUT`)                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-TRIGGER-013              | An automation declaring neither a trigger permission nor a required role is refused to a viewer and runs nothing                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-TRIGGER-014              | An admin may trigger an automation whose `permissions.trigger` allowlist does not name admin (admin override)                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-TRIGGER-015              | A member asking the chat to run an automation whose manual trigger requires the admin role by default is refused as the trigger route refuses her, and nothing runs                                                                                                                           | ✅     |
| APP-AI-CHAT-TRIGGER-016              | An admin asking the chat to run an automation that declares no required role runs it                                                                                                                                                                                                          | ✅     |
| APP-AI-CHAT-TRIGGER-017              | An automation allowing members by trigger permission and by required role runs for a member and is refused to a viewer                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-TRIGGER-018              | An automation whose manual trigger requires the member role runs for a member and is refused to a viewer, with no trigger permission declared                                                                                                                                                 | ✅     |
| APP-AI-CHAT-TRIGGER-019              | A trigger permission naming members does not lower the admin role the manual trigger requires by default, so a member is refused                                                                                                                                                              | ✅     |
| APP-AI-CHAT-TRIGGER-020              | An automation run from the chat reads the files the project declares as assets, so a badge rendered from an SVG asset comes back as a PNG                                                                                                                                                     | ✅     |
| APP-AI-CHAT-AUTOMATION-ERROR-LOG-001 | Chat-triggered automation failure surfaces `status: 'failed'` on the action entry (HTTP 200, so chat degrades gracefully), persists the error on `system.automation_runs.error`, and emits a `[ai] automation flow failed` namespaced stderr log (the same convention as the webhook handler) | ✅     |

### E2E Spec File

- `specs/ai/chat/trigger-automations.spec.ts`

### Implementation References

- **API Schema**: `src/domain/models/api/ai/chat.ts`
- **Automation Resolution**: `src/presentation/api/agents/chat-automation-flow.ts`
