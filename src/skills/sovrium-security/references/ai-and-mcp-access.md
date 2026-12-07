# The app's AI and MCP server: the launch items

This file holds only what a launch review checks. How to design an agent, its tools, its knowledge and its chat is `sovrium-agents`.

Manual: `sovrium docs agents/agent-approvals`, `sovrium docs agents/agent-tools`, `sovrium docs ai/ai-chat`, `sovrium docs configuration/env-vars-ai`, `sovrium docs mcp/mcp-security`, `sovrium docs mcp/mcp-server`.

## An agent acts as the person in a chat, and lends its role everywhere else

Every agent is a user of its own, with its own `role`.

- **In a chat**, the agent acts as the person: it reads and writes what she may, as her, whatever its `role` and `tools.tables` say. A visitor signed in to nothing gets only what the records API serves anonymously, and no record or auth action. `tools.actions` still decides its other actions, and the `role` still sets its rate limit and who may decide its held calls.
- **Wherever no person is behind the run** (its own schedule, an automation's agent step started by a record event, a webhook or a cron), it acts with its own role, narrowed to its `tools`. Whoever can set that road in motion borrows the agent's reach for the length of the run.
- `permissions.trigger` decides who may set it in motion, and who may read it back (its prompts and allowlist are exactly what a prompt injection needs). Omitted, any signed-in caller may; `all` opens it to anonymous visitors. A refused caller gets `404`.

Launch items:

```
- [ ] No agent runs with role: admin unless every caller its trigger admits could already do what the agent does
- [ ] Each agent has a role of its own, not member (whatever members gain later, it gains too)
- [ ] permissions.trigger is written, not left to its default, on every agent people can reach
- [ ] auth.createUser, auth.assignRole, auth.banUser, email.send and http.request are behind approval, or absent; code.runTypescript appears only on an agent with permissions.trigger: none (refused otherwise). In a chat, email.send, http.request, file.upload and file.delete always wait for someone else's approval
- [ ] limits are set on every agent that a schedule or an automation runs
```

## Chat cost and abuse

- `AI_CHAT_RATE_LIMIT` defaults to 60 messages a minute per signed-in user when `AI_PROVIDER` names a hosted provider, and to no cap on a local Ollama model. Set it to the number your users need, and `AI_CHAT_RATE_WINDOW` if 60 seconds does not suit; `0` lifts it.
- An app without `auth` is covered by `AI_ANON_RATE_LIMIT` (per client address) whether or not the first one is set.
- On an app with `auth`, an anonymous visitor reaches an agent only when its `permissions.trigger` is `all`; otherwise the chat answers `404` to her, whatever the page's `access` says. The page's `access` decides whether the panel is drawn; the trigger decides whether the agent answers. Check both.
- `AI_CHAT_MAX_MESSAGE_LENGTH` defaults to 10,000 characters on a hosted provider and to no cap on Ollama; `AI_CHAT_TIMEOUT` is unset by default. Set them where the chat is open to many people.
- An agent's `limits.maxTokensPerDay` bounds the bill of one agent; it resets at midnight UTC.

## The app's MCP server

Off until the operator sets `MCP_ENABLED`, and refused at boot without an `auth` block. Then:

- A caller is a real user: an API key on `x-api-key` or an OAuth token on `Authorization: Bearer`. Her AI client does exactly what she may do, over MCP as over the REST API: every table her role reaches is offered as tools, and every manual automation whose trigger `requiredRole` she holds (admins when unset), narrowed by its `permissions.trigger`. There is no per-table opt-in: turning the server on offers every user's AI client her whole reach, so review the roles before you do.
- The person narrows her own connection: a read-only API key, or **read only** on the consent screen, reads and lists and starts no automation.
- An action template is never a tool; an AI client reaches one only through a manual automation that calls it, under that automation's trigger role.
- Admins also get read-only tools over the internal auth and system tables. `MCP_EXPOSE_INTERNALS=false` removes them when outside clients are meant for business data only.
- Per-credential limits default to a minute and a day budget (`MCP_RATE_LIMIT_PER_MINUTE`, `MCP_RATE_LIMIT_PER_DAY`); every call is audited unless `MCP_AUDIT_ENABLED` is turned off, which is a bad default to change.
- Every manual automation is marked destructive to the client, so a careful client asks its user before starting one. No config value changes the hints.

## Not the app's AI: the config MCP

`sovrium mcp` serves the configuration files to an AI client on the author's own machine, over a pipe, with no server and no credential. It is not exposed by the running app and holds no records. Its safety rules are `sovrium-app`, `references/config-mcp.md`.

## Dev mode

`SOVRIUM_DEV_MODE` shows the dev admin's credentials on the sign-in page, which an AI agent driving a browser uses to sign in during development. It is a development switch: off before launch (see `posture.md`).
