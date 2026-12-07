# Agent Tools

> What an agent may use when it runs on its own, and which actions it may take in a chat.

`tools` lists what an agent may use when it runs on its own. In a chat it acts as the person talking to it.

```yaml
agents:
  - name: support-agent
    role: support
    systemPrompt: You are a courteous support assistant. Resolve tickets accurately.
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update, email.send]
    approval:
      mode: selective
      required: [email.send]
```

<!-- sovrium:options AgentCapabilitiesSchema -->

## Two checks on an unattended run

A schedule or automation run makes a call only when the agent's `role` allows it **and** `tools` lists the table and the action. An agent without `tools` runs nothing.

Removing an entry is always safe to try. If the agent still works, it never needed it.

:::details When `tools` is refused

- Each list needs at least one entry, and every table named must exist.

:::

## In a chat

An agent answering a person acts as her. Its data tools reach every table she may use, whatever `role` and `tools.tables` say. `tools.actions` still decides its other actions.

:::details What changes when a person is chatting

- A visitor who is not signed in gets no record or `auth` action.
- To keep an agent's chats narrow, narrow the role of the people who use it.
- Every agent offers the record actions on her tables, listed or not. A command such as "Update invoices #12 amount to 30" writes as the chat without an agent would.
- The agent's `role` still sets its rate limit and the level an approval escalates from.
- A `select` naming a field she may not read is narrowed to the fields she may read.
- A file action reaches only the files the buckets API would serve her. Another person's chat upload is never reachable.
- `email.send`, `http.request`, `file.upload` and `file.delete` always wait for approval, whatever `approval` says. She may reject them, but only someone with admin rights may approve.
- `record.create`, `record.update` and `record.delete` ask her to confirm, unless the agent sets `approval: { mode: none }`.
- `record.update` and `record.delete` find rows as her `record.list` would. A filter on a field she may not read is refused, and hidden records are neither changed nor counted.
- An agent's email always goes from the server's sender, under the app's name. The model cannot set `from` or `bcc`.
- A run from an automation or the agent's schedule follows its `approval` alone, with the app's authority.

:::

See **Agent Permissions & Approval**.

## The actions

They use the automation engine's `type.operator` names.

| Category | Actions                                                                         |
| -------- | ------------------------------------------------------------------------------- |
| Record   | `record.read`, `record.list`, `record.create`, `record.update`, `record.delete` |
| State    | `state.get`, `state.set`, `state.increment`, `state.delete`, `state.list`       |
| HTTP     | `http.request`                                                                  |
| AI       | `ai.generate`, `ai.classify`, `ai.extract`                                      |
| Code     | `code.runTypescript`                                                            |
| Email    | `email.send`                                                                    |
| Auth     | `auth.createUser`, `auth.assignRole`, `auth.banUser`, `auth.unbanUser`          |
| File     | `file.upload`, `file.download`, `file.delete`, `file.list`, `file.getMetadata`  |
| Browser  | `browser.use`                                                                   |
| Manual   | `manual.search`, `manual.read`                                                  |

### `record.read` and `record.list`

`record.read` fetches one record by id. `record.list` returns a filtered, sorted set, and so lets the agent sweep the table. Granting one does not grant the other.

### `state.*`

A key-value store that lasts between runs, so an agent can remember what it processed last time. The values belong to the automation that runs the agent.

### `auth.*`

These change who can use your app. Grant them only to an agent with a privileged role, and require approval.

:::details When `state.*` or `code.runTypescript` is refused

- `state.*` works only when an automation runs the agent. In a chat or a scheduled run the model is told it is refused.
- An agent listing `code.runTypescript` must set `permissions.trigger: none`, so no person can reach it. Otherwise the config is refused, naming the agent and the action. To run code for people, write a `code/runTypescript` step in an automation (see **Code Actions**).

:::

### `browser.use`

Lets an agent read the web from a chat with a goal, a start address and optionally a stored session. It needs a `browser` grant naming the hosts and sessions it may use.

```yaml
tools:
  tables: [invoices]
  actions: [record.list, browser.use]
  browser:
    allowedHosts: [portal.example.com]
    sessions: [portal-reader]
```

It returns what a **Browser Agent** found. A page behind a sign-in is reached only through a session a `browser/run` stored.

:::details When `browser.use` is refused or stops

- `browser.use` without `browser`, or the reverse, is refused at startup.
- A start address outside `allowedHosts` (`host_not_allowed`) or a session outside `sessions` (`session_not_allowed`) is refused before a browser opens.
- Only `GET` and `HEAD` leave the browser. A send caused by one of the tool's actions ends the call with `submit_requires_approval`; one the page sends on its own is blocked and the call goes on.
- WebSockets are refused. On WebKit the tool does not run (`browser_backend_refused`).

:::

### `manual.search` and `manual.read`

Let an agent answer how Sovrium works from this manual. `manual.search` returns up to five articles with an excerpt. `manual.read` returns one, as `sovrium docs <address>` prints it, cut at 20,000 characters.

```yaml
agents:
  - name: help-agent
    role: member
    systemPrompt: You answer questions about how the app works, from the Sovrium manual.
    tools:
      tables: [guides]
      actions: [manual.search, manual.read]
```

They read only the manual in the binary, so an embedded agent may hold them. An unknown address answers `No article at '<address>'.`

## Tools outside Sovrium

`tools` covers what an agent does inside Sovrium. External tools, such as a web search on an MCP server, are allowed in the agent's `mcp` block.
