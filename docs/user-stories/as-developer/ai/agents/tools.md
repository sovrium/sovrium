# Agent Tool Scoping

> **Feature Area**: AI Agents - Tool Scoping
> **Schema**: `src/domain/models/app/agents/tools.ts`

## US-AI-AGENTS-TOOLS: Configure Agent Capabilities (Tool Allowlist)

**As a** developer,
**I want to** explicitly define which tables and actions each agent can use when it runs with nobody asking, and which non-data actions it may take in a chat,
**so that** an unattended agent operates within a strict boundary, and an agent in a chat does exactly what the person chatting may do with the app's data (DEC-1741).

### In a chat, and with nobody asking

| Key             | In a chat (a person is asking)                                                                         | With nobody asking (automation, schedule) |
| --------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `role`          | Not read: the agent acts as the person chatting                                                        | The identity the run acts as              |
| `tools.tables`  | Not read: the data tools reach every table the person may, under her rules (optional key)              | The tables the agent may touch            |
| `record.*`      | Not read: every agent offers the chat's data tools on the person's tables                              | The record actions the agent may take     |
| other `actions` | Decide which non-data actions the agent may take (email, http, ai, file, browser, manual, state, auth) | The same                                  |

### Configuration

```yaml
agents:
  - name: support-agent
    role: member
    systemPrompt: 'You are a customer support agent.'
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update, record.create]

  - name: report-generator
    role: viewer
    systemPrompt: 'You generate weekly reports from sales data.'
    tools:
      tables: [orders, products, customers]
      actions: [record.read] # read-only agent

  - name: notification-bot
    role: member
    systemPrompt: 'You send notifications based on record changes.'
    tools:
      tables: [notifications, users]
      actions: [record.read, record.create, email.send]

  - name: cleanup-agent
    role: admin
    systemPrompt: 'You archive old records past their retention period.'
    tools:
      tables: [audit_log, archived_records]
      actions: [record.read, record.update, record.delete]
```

### Capabilities Schema

| Field     | Type     | Required | Description                                                 |
| --------- | -------- | -------- | ----------------------------------------------------------- |
| `tables`  | string[] | No       | Table names an unattended run may touch; not read in a chat |
| `actions` | string[] | Yes      | Action types the agent can perform                          |
| `browser` | object   | No       | Hosts, sessions for `browser.use`                           |

### Supported Actions

| Action          | Description                                           |
| --------------- | ----------------------------------------------------- |
| `record.read`   | Read ONE record from an allowed table, by primary key |
| `record.list`   | Read a SET of records: filter, sort, limit/offset     |
| `record.create` | Create records in allowed tables                      |
| `record.update` | Update records in allowed tables                      |
| `record.delete` | Delete records from allowed tables                    |
| `email.send`    | Send emails via configured SMTP                       |
| `browser.use`   | Drive a browser to a goal, within `tools.browser`     |
| `manual.search` | Search the Sovrium manual this binary carries         |
| `manual.read`   | Read one article of the manual, by its address        |

`browser.use` and `browser` come together: one without the other fails validation when the app starts. The browser tool reaches only the hosts and stored sessions `browser` lists, never lets anything with a method other than `GET` or `HEAD` leave its browser — a form posting data, a script's `fetch` or XHR POST, a beacon — and takes no secrets — see [the browser agent](../../automations/actions/browser/agent.md).

### Double-Gate Security Model (with nobody asking)

```
Agent: support-agent (role: member)
Capabilities: tables: [tickets], actions: [record.read, record.update]

Attempt: Read from "tickets" table
  Gate 1 (RBAC): Does "member" role have read access to "tickets"?  --> YES
  Gate 2 (Allowlist): Is "tickets" in capabilities.tables?          --> YES
  Result: ALLOWED

Attempt: Read from "customers" table (not in allowlist)
  Gate 1 (RBAC): Does "member" role have read access to "customers"?  --> YES
  Gate 2 (Allowlist): Is "customers" in capabilities.tables?           --> NO
  Result: DENIED (404 response, same as unauthorized human user)

Attempt: Delete from "tickets" table (action not in allowlist)
  Gate 1 (RBAC): Does "member" role have delete access to "tickets"?  --> YES
  Gate 2 (Allowlist): Is "record.delete" in capabilities.actions?      --> NO
  Result: DENIED
```

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                         | Status |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-TOOLS-001 | An agent run by an automation with `tables: [tickets]` can access `tickets` but NOT `customers`                                                                                                                                   | ✅     |
| APP-AI-AGENT-TOOLS-002 | An agent run by an automation with `actions: [record.read]` can read but NOT create, update, or delete                                                                                                                            | ✅     |
| APP-AI-AGENT-TOOLS-003 | `capabilities.tables` must reference tables defined in `tables` schema                                                                                                                                                            | ✅     |
| APP-AI-AGENT-TOOLS-004 | `capabilities.tables` referencing a non-existent table causes validation error                                                                                                                                                    | ✅     |
| APP-AI-AGENT-TOOLS-005 | `capabilities.actions` must only contain known action types                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-TOOLS-006 | Unknown action type in `capabilities.actions` causes validation error                                                                                                                                                             | ✅     |
| APP-AI-AGENT-TOOLS-007 | Denied actions return 404 (not 403) to prevent information leakage                                                                                                                                                                | ✅     |
| APP-AI-AGENT-TOOLS-008 | An agent run by an automation without `capabilities` has NO access to any table or action (secure by default)                                                                                                                     | ✅     |
| APP-AI-AGENT-TOOLS-009 | RBAC gate is checked BEFORE allowlist gate (role permission failure = 404)                                                                                                                                                        | ✅     |
| APP-AI-AGENT-TOOLS-010 | An agent granted `email.send` boots without SMTP configured (email is degraded at runtime, never a refused configuration)                                                                                                         | ✅     |
| APP-AI-AGENT-TOOLS-011 | Agent capabilities are included in the system prompt context so the LLM knows its constraints                                                                                                                                     | ✅     |
| APP-AI-AGENT-TOOLS-012 | Agent tool calls outside capabilities are intercepted before reaching the LLM provider                                                                                                                                            | ✅     |
| APP-AI-AGENT-TOOLS-013 | An agent-bound `/api/ai/chat` turn EXECUTES a tool call (result fed back, non-empty reply)                                                                                                                                        | ✅     |
| APP-AI-AGENT-TOOLS-014 | Agent with `actions: [record.list]` can perform a condition-based read of a set of records                                                                                                                                        | ✅     |
| APP-AI-AGENT-TOOLS-015 | An agent run by an automation with `actions: [record.read]` only is DENIED `record.list` (404); the grant is distinct                                                                                                             | ✅     |
| APP-AI-AGENT-TOOLS-016 | An agent run by an automation that calls record.create writes the row, and the model receives the created record                                                                                                                  | ✅     |
| APP-AI-AGENT-TOOLS-017 | An agent run by an automation that calls http.request sends the request, and the model receives the response                                                                                                                      | ✅     |
| APP-AI-AGENT-TOOLS-018 | An agent run by an automation that calls email.send delivers the email                                                                                                                                                            | ✅     |
| APP-AI-AGENT-TOOLS-019 | An agent people can reach that lists `code.runTypescript` is refused at configuration, with a message naming the agent and the action and pointing to automations                                                                 | ✅     |
| APP-AI-AGENT-TOOLS-020 | An agent whose trigger is `none` may list `code.runTypescript`: no person reaches it on the chat, an admin included, while an automation's `ai/agent` step still runs it                                                          | ✅     |
| APP-AI-AGENT-TOOLS-021 | An agent granted `manual.search` finds the manual articles that answer a question, and the model receives each article address with its title                                                                                     | ✅     |
| APP-AI-AGENT-TOOLS-023 | An agent whose `tools.tables` lists only `tickets`, answering a member in a chat about `invoices`, reads the invoices she may read, as the records API lists them                                                                 | ✅     |
| APP-AI-AGENT-TOOLS-024 | A tool call names its table as text: a call of an agent run by an automation giving its table as a list is refused that table, and nothing is read                                                                                | ✅     |
| APP-AI-AGENT-TOOLS-022 | An agent granted `manual.read` reads one manual article by its address, and an address the manual does not have is answered as such without failing the turn                                                                      | ✅     |
| APP-AI-AGENT-TOOLS-025 | Code an agent writes reaches the actions and the tables the agent holds and no other, in every family of actions, a named action of the app included; a code step the author wrote reaches them all                               | ✅     |
| APP-AI-AGENT-TOOLS-026 | The code an agent writes has the same reach whatever started the agent: a webhook, a person, a form, a clock, another automation or its own schedule                                                                              | ✅     |
| APP-AI-AGENT-TOOLS-027 | An action that waits for a person is refused to the code an agent writes, and nothing is held; when the script itself waits, the administrator reads all of it, however long, and approving runs it within the reach of the agent | ✅     |
| APP-AI-AGENT-TOOLS-028 | The code an agent writes sees what the agent handed it, no variable of the app and nothing of the server; a code step the author wrote reads the variables it declares                                                            | ✅     |
| APP-AI-AGENT-TOOLS-029 | A text the code an agent writes passes to a named code action arrives as the text it is, whatever it contains, and the agent is told what that action returns and nothing else                                                    | ✅     |

### A Tool Call Does What It Names

An allowlisted tool call is carried out, whichever surface runs the agent — a chat turn, an automation's `ai:agent` step or a schedule — and the model is handed the real result: the record it created, the response the API gave, the error that stopped it. Criteria 016 to 018 assert the effect itself: a row in the table, a request received by the API, a message in the mailbox.

### Running Code Is for Agents No Person Can Reach (`-019`, `-020`)

`code.runTypescript` runs code the model writes, on the server. A person chatting with an agent chooses what the model is asked, so an agent people can reach may not hold it. An agent may list `code.runTypescript` only when its `permissions.trigger` is `none`: no person may chat with it or call it, admins included (admins alone decide the calls it holds for approval), and it runs only from the `ai/agent` steps of automations and from its own `schedule`. Any other agent that lists it refuses the configuration, naming the agent and the action, and pointing to the alternative: run the code in an automation's `code/runTypescript` step, whose code the developer writes, or set `permissions.trigger: none`.

### The Code Does Nothing the Agent May Not Do (`-025` to `-028`)

Code an agent wrote can do nothing the agent itself may not do, and nothing that would wait for a person if the agent asked for it (DEC-2094). Each action it calls through `context.actions` is judged as if the agent had called it: the action in `tools.actions`, the table in `tools.tables`, the agent's role, its limits. A named action (`context.actions.ref`) is judged by the action it runs. A refused call is an error the code may catch, which names the action.

An action the agent's `approval` holds is refused to the code: a script cannot wait in the middle of a line, so the agent asks for the action itself. When `approval` holds `code.runTypescript`, whoever decides reads the whole script and its `inputData`. Approving runs the script, and the calls in it are still judged one by one.

The code has `inputData`, those actions and `context.log`. It has no variable of the app, no network, no files and no process: a model reads what its code returns. An app that needs more lists the action in the agent's `tools`, or puts the work in a `code/runTypescript` step the author writes.

### A Help Agent Reads the Manual (`-021`, `-022`)

`manual.search` and `manual.read` give an agent the manual the binary carries, the one `sovrium docs` prints, so an app can put a help agent in front of its editors: "how do I put a form on a page?" is answered from the article that explains it, with its address. `manual.search` takes `{ query }` and answers at most 5 articles, each with its address, its title and a short excerpt; `manual.read` takes `{ address }` and answers the article's text, at most 20,000 characters, or the sentence "No article at '<address>'." for an address the manual does not have, which the model reads like any result. Neither reads the app's data, the network or the disk outside the embedded manual, and the manual is in English. The agent still lists its `tables`, as every agent does.

### Read Is Two Capabilities, Not One

`record.read` and `record.list` are separate grants because they expose
different amounts of data:

| Action        | Shape                        | Selects rows by                        |
| ------------- | ---------------------------- | -------------------------------------- |
| `record.read` | Exactly one record           | Primary key (`id`) only                |
| `record.list` | Zero or more records (a set) | `filter` / `sort` / `limit` / `offset` |

An agent granted only `record.read` can look up a record it already has the id
for, but cannot sweep the table. Granting `record.list` is the strictly larger
permission and is therefore a deliberate, separate entry in
`capabilities.actions` — never implied by `record.read`.

Both map to the table-level `read` permission for the RBAC gate, so a role
denied `read` on a table is denied both.

### Implementation References

- **Schema**: `src/domain/models/app/agents/tools.ts`
