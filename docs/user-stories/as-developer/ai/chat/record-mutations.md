# Record Mutations via Chat

> **Feature Area**: AI - Chat - Record Mutations
> **API Schema**: `src/domain/models/api/ai/chat.ts`

## US-AI-CHAT-RECORD-MUTATIONS: Create, Update, and Delete Records via Chat

**As a** developer,
**I want to** enable users to create, update, and delete records through natural language in the chat interface,
**so that** users can manipulate data conversationally without navigating forms or learning API syntax.

### How It Works

When `AI_PROVIDER` is configured, the chat API **natively** supports record mutations. Users describe the mutation they want in natural language. The AI interprets the intent, resolves it against the auto-detected table schemas and user permissions, and executes the operation. Destructive operations (delete, bulk update) require explicit confirmation before execution. No YAML configuration is needed -- the platform auto-detects all tables and fields.

### API

**Create a record**:

```http
POST /api/ai/chat
Content-Type: application/json

{
  "message": "Create a new contact: John Doe, john@example.com, phone 555-0123",
  "sessionId": "sess_abc123"
}
```

**Response**:

```json
{
  "reply": "Created a new contact:\n- Name: John Doe\n- Email: john@example.com\n- Phone: 555-0123\n\nRecord ID: 47",
  "actions": [
    {
      "type": "create",
      "table": "contacts",
      "recordId": 47,
      "description": "Created contact record"
    }
  ],
  "sessionId": "sess_abc123"
}
```

**Destructive operation (requires confirmation)**:

```http
POST /api/ai/chat
{
  "message": "Delete all draft orders older than 30 days",
  "sessionId": "sess_abc123"
}
```

**Response (confirmation required)**:

```json
{
  "reply": "I found 23 draft orders older than 30 days. This will permanently delete these records.\n\nDo you want to proceed? Reply 'yes' to confirm or 'no' to cancel.",
  "actions": [],
  "pendingConfirmation": {
    "action": "delete",
    "table": "orders",
    "affectedCount": 23,
    "description": "Delete 23 draft orders where status = 'draft' AND created_at < 30 days ago",
    "confirmationToken": "tok_bulk_delete_orders_23"
  },
  "sessionId": "sess_abc123"
}
```

### Example Mutations

| Natural Language                                   | Operation                                            |
| -------------------------------------------------- | ---------------------------------------------------- |
| "Mark ticket #42 as resolved"                      | UPDATE tickets SET status = 'resolved' WHERE id = 42 |
| "Create a new contact: John Doe, john@example.com" | INSERT INTO contacts (name, email) VALUES (...)      |
| "Delete all draft orders older than 30 days"       | DELETE FROM orders WHERE status = 'draft' AND ...    |
| "Change the priority of ticket #15 to high"        | UPDATE tickets SET priority = 'high' WHERE id = 15   |
| "Add a note to order #789: Shipped via FedEx"      | UPDATE orders SET notes = ... WHERE id = 789         |
| "Set all overdue invoices to status 'late'"        | UPDATE invoices SET status = 'late' WHERE ...        |

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                          | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-MUTATE-001 | Chat creates a record when user says "Create a new contact: John Doe, john@example.com"                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-MUTATE-002 | Chat updates a record when user says "Mark ticket #42 as resolved"                                                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-MUTATE-003 | Chat requires confirmation before deleting records                                                                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-MUTATE-004 | Chat executes delete after user confirms with "yes"                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-MUTATE-005 | Chat cancels pending delete when user responds with "no"                                                                                                                                                                                                                                           | ✅     |
| APP-AI-CHAT-MUTATE-006 | Chat requires confirmation before bulk updates (affecting 2+ records)                                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-MUTATE-007 | Chat respects table-level RBAC (user cannot mutate tables they lack write access to)                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-008 | Chat respects field-level RBAC (user cannot modify fields they lack write access to)                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-009 | Chat validates field values against schema constraints (required, type, format)                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-MUTATE-010 | Chat returns the created/updated record details in the response                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-MUTATE-011 | Chat logs all mutations in activity monitoring with user attribution                                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-012 | Chat response `actions` array includes mutation type, table, and affected record IDs                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-013 | Returns **404, not 403**, when a user attempts a mutation on a table outside their write permissions (S1 anti-enumeration)                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-MUTATE-014 | Chat includes affected record count in confirmation prompt for bulk operations                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-MUTATE-015 | Chat supports field value extraction from natural language (e.g., "phone 555-0123" maps to phone field)                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-MUTATE-016 | An AI-driven update honours an inherited update restriction, exactly as the records API does                                                                                                                                                                                                       | ✅     |
| APP-AI-CHAT-MUTATE-017 | An AI-driven delete honours an inherited delete restriction and offers no confirmation                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-MUTATE-018 | An AI-driven update honours a `group:` update grant, exactly as the records API does                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-019 | An AI-driven update refuses a caller outside the granted group                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-MUTATE-020 | A stashed confirmation commits on the group membership captured when it was issued                                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-MUTATE-021 | A stashed confirmation expires and cannot be committed after `AI_CONFIRMATION_TTL_MS`                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-MUTATE-022 | An AI-driven update admits a caller granted the write only through an assignment role on a table with a row-level rule, exactly as the records API does                                                                                                                                            | ✅     |
| APP-AI-CHAT-MUTATE-023 | An AI-driven update of a row the read rule hides from its caller writes nothing, even where the write rule admits it, as the records API refuses the same update                                                                                                                                   | ✅     |
| APP-AI-CHAT-MUTATE-024 | The confirmation of an AI-driven bulk update counts only the rows the read rule shows its caller                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-MUTATE-025 | The confirmation of an AI-driven delete counts only the matching rows the read rule shows its caller                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-MUTATE-026 | A confirmed AI-driven delete removes only the matching rows the read rule shows its caller                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-MUTATE-027 | A confirmed AI-driven bulk update changes only the rows the read rule shows its caller                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-MUTATE-028 | An AI-driven update of a row in the trash writes nothing, as the records API answers it missing                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-MUTATE-029 | An agent-bound chat turn writes a table that only the caller's group may update, as the records API lets her, and writes no table that only the agent's role may update                                                                                                                            | ✅     |
| APP-AI-CHAT-MUTATE-030 | A member who asks an admin-role agent to update a table only admins may update leaves the row unchanged, and is told the request was refused                                                                                                                                                       | ✅     |
| APP-AI-CHAT-MUTATE-031 | A member's record.list through an admin-role agent returns nothing of a table she cannot read                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-MUTATE-032 | A record an agent creates in a chat names the person chatting as its author, not the agent                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-MUTATE-033 | A held call an admin approves still runs as the person who asked, and names her, not the approver, as its author                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-MUTATE-034 | A create, update or delete naming a table the caller may not read answers exactly as one naming a table the app does not have                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-MUTATE-035 | A create, update or delete naming a table whose list admits the caller no row answers exactly as one naming a table the app does not have                                                                                                                                                          | ✅     |
| APP-AI-CHAT-MUTATE-036 | A confirmation token presented by someone other than the person it was issued to commits nothing, and still commits for its owner                                                                                                                                                                  | ✅     |
| APP-AI-CHAT-MUTATE-037 | A record an agent creates in a chat with no approval declared waits for the confirmation of the person chatting, and is written once she confirms                                                                                                                                                  | ✅     |
| APP-AI-CHAT-MUTATE-038 | A record an agent updates in a chat with no approval declared keeps its value until the person chatting confirms the update                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-MUTATE-039 | A record an agent deletes in a chat with no approval declared stays until the person chatting confirms the delete                                                                                                                                                                                  | ✅     |
| APP-AI-CHAT-MUTATE-040 | An agent declaring approval mode `none` writes in a chat at once, and an agent's read in a chat is never held                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-MUTATE-041 | A buffered chat reply names each record write the agent held, with its approval id, tool, table, operation and expiry, and an empty list when the turn held none                                                                                                                                   | ✅     |
| APP-AI-CHAT-MUTATE-042 | Confirming a held create on the agent approvals API with the id the buffered reply named writes the record once, however many times it is confirmed                                                                                                                                                | ✅     |
| APP-AI-CHAT-MUTATE-043 | A held update and a held delete are named with their operation in the buffered reply, and rejecting them leaves the records as they were                                                                                                                                                           | ✅     |
| APP-AI-CHAT-MUTATE-044 | An update whose only value names a field the person chatting may neither read nor write is answered exactly as one naming no field of the table (`200`, nothing written, the field never named), a create maps no value to such a field, and a field she reads but may not write keeps its refusal | ✅     |
| APP-AI-CHAT-MUTATE-045 | An agent-bound chat turn updates a record whose row-level write rule admits only the person chatting, whatever the agent's role, and leaves untouched one the rule admits only to someone else                                                                                                     | ✅     |
| APP-AI-CHAT-MUTATE-046 | An AI-driven create of a record outside the table's create rule writes nothing and answers exactly as the records API answers the same create                                                                                                                                                      | ✅     |
| APP-AI-CHAT-MUTATE-047 | An AI-driven create whose value another record already holds writes nothing, and the reply says no record was created and names the field                                                                                                                                                          | ✅     |
| APP-AI-CHAT-MUTATE-048 | An AI-driven update whose value another record already holds leaves the record as it was, and the reply says it was not updated and names the field, never that it was not found                                                                                                                   | ✅     |
| APP-AI-CHAT-MUTATE-049 | An AI-driven create whose value is held only by a record the person may not read writes nothing and answers exactly as the records API answers the same create, naming no field                                                                                                                    | ✅     |
| APP-AI-CHAT-MUTATE-050 | A change confirmed in the chat is logged under the address the person has when she confirms it, on both databases                                                                                                                                                                                  | ✅     |

### An Agent in a Chat Acts Within the Permissions of the Person Chatting (APP-AI-CHAT-MUTATE-030 … -033)

An agent's role neither widens nor narrows a chat (DEC-1741). When a person chats with an agent, every action of the turn runs as her, with her full access: a record action passes the same table gates the records API applies to her roles, and her row rules; an `auth.*` action needs her to hold an admin-equivalent role; a signed-out visitor's turn makes no record or `auth.*` action at all. A record the turn writes names her as its author. A call held for approval keeps the person it was asked for: once an admin approves it, it still runs as her, never as the approver or the agent. A call refused this way writes nothing, and the person chatting is told the request was refused.

### The Assistant Resolves Inherited Permissions as the Records API Does (APP-AI-CHAT-MUTATE-016 / -017)

A table may take its permissions from another one with `permissions.inherit`. An
update or a delete asked for in the chat resolves that inheritance exactly as the
records API does, through the same gates, so the two doors onto one operation
give the same answer: `404` for a caller the inherited rule leaves out, and
nothing written.

-017 asserts on the **absence of a confirmation token** rather than on a row
count: a caller who may not delete at all is not handed something that deletes on
the next request.

### Groups Count in the Chat as They Do on the Records API (APP-AI-CHAT-MUTATE-018 … -021)

Governed by **DEC-096**. Every gate of the chat judges the caller's role **and**
her group memberships, for a table's `group:` grants and for a field's. A
confirmation keeps the memberships captured when its token was issued, so a
replay commits on what was true then.

Membership is captured, like the tables: the stored intent and the
`affectedCount` quoted to the person are both bound to the moment the token was
issued, so everything the decision rests on is frozen together (DEC-096).

The token has a **short lifetime**, set by `AI_CONFIRMATION_TTL_MS`: an unconsumed token
expires, after 300 seconds by default
(`src/domain/models/process-env/ai/ai-confirmation-ttl.ts`). It is an operator env
var, not an `AppSchema` field: an operational safety bound is not an
application-behaviour choice. `-021` pins the expiry.

`-020` is the spec that makes the choice falsifiable. Capture and re-resolution
are observationally identical unless membership changes between the two
requests, so it removes the user from the granting group after the token is
issued — with a records-API control proving the removal took — and asserts the
commit still lands.

### A bulk write is sized and committed over the caller's rows only (`-024` … `-028`)

The rule: **an AI-driven write is sized over, and reaches, only the live rows its caller may read**, the same rows the records API would let her write.

- The confirmation of a bulk update and of a filtered delete counts those rows alone (`-024`, `-025`).
- Once confirmed, the write changes or removes those rows alone (`-026`, `-027`).
- An update by id does not reach a row in the trash, which the records API answers `404` (`-028`).

### An agent writes what its caller may write (`-029`, `-045`)

The assistant judges a write against one identity: a role plus the caller's group memberships and assignment roles. In a chat an agent acts with the person's full access (DEC-1741): **a write made by an agent in chat is admitted exactly when the person chatting with it would be admitted on the records API.** The agent's `role` applies only to runs with nobody asking.

So a table only the caller's group may update is written, and a table only the agent's role may update is not, since the caller may not (`-029`). `-045` is the row-level case: a record whose write rule admits only the person chatting is written.

### A write naming a table its caller does not list answers as an unknown table (`-034`, `-035`)

The assistant reads a create, an update or a delete out of a chat message against the tables of the app. A table the caller may not read, or one whose list admits her no row because she may read none of its fields, is answered exactly as a table the app does not have: same status, same body, for each of the three commands. So the chat never tells her which tables exist. A table she lists but may not write keeps its refusal (control).

### A write command names only the fields its person may use (`-044`)

The rule (DEC-1337): a command is read against the fields its person may read or write only. A field she may neither read nor write is as absent as a name the table does not hold: an update whose only value names it gets the `200` reply for a command naming no field, nothing is written, and no reply names it; a create maps no value to it. A field she may read but not write keeps its `404`.

### The chat refuses exactly what the records API refuses (`-046` … `-049`)

The rule (DEC-1747): an AI-driven write is judged by the records API's own write gate for the person chatting, and refused wherever the records API would refuse her the same write. Only the wording changes: the chat answers in a sentence.

- A refusal of her **right** to make the write (the table's grant, a field's write audience, the table's create rule, a row rule) answers the records API's `404`, same body, and writes nothing.
- A refusal of the **values** (a missing required value, a malformed address, a value another record she may read already holds, a business rule) answers `200`: nothing is written, and the reply says so and names the field.
- Where the records API answers `404` for a value (one held only by a record she may not read), the chat answers that same `404` and names no field.
- A row an update by id cannot reach (hidden, in the trash, missing) keeps its reply, "No record #N found": she cannot tell the three apart, as on the records API. That reply is never given for a row that exists and was refused for its values.

For one member, the records API against the chat:

| Case                                                 | Records API                                 | Chat                                                                                     |
| ---------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Table grant refused (create, update, delete)         | `404`                                       | `404`, same body                                                                         |
| A field she reads but may not write                  | `404`, no field named                       | `404`, same body                                                                         |
| A field she may neither read nor write               | answered as a field the table does not hold | not read from the message (`-044`)                                                       |
| A computed field or an engine column                 | `400`                                       | not reachable: no value is read for it                                                   |
| A create outside the table's create rule             | `404`                                       | `404`, nothing written (`-046`)                                                          |
| A row rule, a hidden, trashed or missing row         | `404`                                       | `200`, "No record #N found"; confirmations count only her rows                           |
| A value another record she may read holds            | `409`                                       | `200`, nothing written, the field named (`-047`, `-048`)                                 |
| A value held only by a record she may not read       | `404`                                       | `404`, same body, no field named (`-049`)                                                |
| A missing required value, a malformed email          | `400` / `422`                               | `200`, "Validation failed: …"                                                            |
| A business rule                                      | refused with the rule's message             | `200`, the rule's message                                                                |
| A create in a table she may create into but not read | `201`                                       | answered as a table the app does not have (`-034`): the chat names only tables she lists |
| Confirmation                                         | none                                        | every delete, an update reaching 2+ rows                                                 |

### A confirmation belongs to its owner (`-036`)

A delete or bulk update the assistant proposes is held under a token until it is confirmed. The rule: a token commits only for the person it was issued to; presented by anyone else it commits nothing, reports no write, and stays usable by its owner until it expires. Held tokens are bounded in number and swept, so unconfirmed proposals cannot pile up in memory.

### An agent's writes in a chat wait for the person's confirmation (`-037` … `-040`)

In a chat, an agent's `record.create`, `record.update` and `record.delete` wait for the confirmation of the person chatting unless the agent declares `approval: { mode: 'none' }` explicitly; an absent `approval`, or one without `mode`, means confirmation. The held call reaches the stream as `tool_result` with `outcome: pending-approval` and an `approvalId`, the turn ends with `stopReason: awaiting_input`, and she confirms with `POST /api/ai/chat/approvals/{approvalId}` and `{ "decision": "approve" }`, whose answer is the rest of the turn. Record reads are never held. An agent run by an automation or its schedule is held only for what its `approval` names.

### A buffered reply names the writes it held (`-041` … `-043`)

`POST /api/ai/chat` answers in one piece, so it cannot pause for a decision the way the stream does. Its reply carries `pendingApprovals`: one entry per record write the agent held in that turn, in the order it proposed them, each `{ id, tool, table, operation, expiresAt }` (`operation` is `create`, `update` or `delete`; `expiresAt` is ISO 8601). A turn that held nothing answers `"pendingApprovals": []`. The person confirms or refuses a held write on the agent approvals API, `POST /api/agents/{agent}/approvals/{id}/approve` or `/reject`, with the usual rules on who decides; an approved write runs once, a second confirmation answers `409` and writes nothing. The stream pauses the turn instead (`-037`).

```json
{
  "reply": "I have prepared your taxi expense. It is waiting for your approval.",
  "actions": [],
  "sessionId": "sess_abc123",
  "pendingApprovals": [
    {
      "id": "6f1c2a9e-4b7d-4f0e-9a51-2d8c3e7b1f40",
      "tool": "record.create",
      "table": "expenses",
      "operation": "create",
      "expiresAt": "2026-11-09T11:00:00.000Z"
    }
  ]
}
```

### E2E Spec File

- `specs/ai/chat/record-mutations.spec.ts`

> **Webhooks and record automations (DEC-396).** A record the assistant creates, updates or deletes goes through the same write road as the records API and fires the table's webhooks and record automations once per record; the assistant's own authorization (this story's criteria) still decides what it may write. The criteria live with the webhooks: [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../../tables/table-webhooks.md).

### Implementation References

- **API Schema**: `src/domain/models/api/ai/chat.ts`
- **Mutation Execution**: `src/application/use-cases/agents/chat-mutation.ts`
- **Confirmation Flow**: `src/presentation/api/agents/chat-mutation-flow.ts`
