# Agents Overview

> An autonomous actor that operates as a virtual user: bound to a role, working from an explicit allowlist, and auditable like a person.

An agent is a virtual user with a role, a prompt and an allowlist of tables and actions. It needs authentication and an AI provider configured.

```yaml
agents:
  - name: support-agent
    role: support # give each agent its own role
    systemPrompt: You are a courteous support assistant. Resolve tickets accurately.
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update, email.send]
    approval:
      mode: selective
      required: [email.send]
    limits:
      maxActionsPerMinute: 20
      maxTokensPerDay: 100000
```

## An agent is a user

Sovrium stores each agent as a user of type `agent`. Run by a schedule or an automation, it has exactly the table and field permissions of its role. In a chat it has those of the person talking to it. Its actions appear in the activity log under its name.

Give each agent a role of its own. Reusing `member` hands the agent every right you later grant members.

:::details What an agent user can and cannot do

- No sign-in endpoint accepts an agent: no password, magic link or code.
- Agent users are left out of the user list unless you ask for them.
- The user row is created on first start, updated when the role changes and soft-deleted when the agent leaves the config.

:::

## Identity

`systemPrompt` says who the agent is. Each entry of `instructions` is one rule, which models follow more reliably than a paragraph.

```yaml
agents:
  - name: data-analyst
    role: analyst
    systemPrompt: You are an expert data analyst. Be precise and cite the records you used.
    instructions:
      - Never expose customer personal data in summaries.
      - Prefer aggregates over row-level dumps.
    temperature: 0.2 # this agent only; the model is always AI_MODEL
    tools:
      tables: [orders, customers]
      actions: [record.read, record.list] # list returns a filtered set; read takes one id
    schedule:
      cron: '0 7 * * *'
      timezone: UTC
      taskPrompt: Produce the daily orders summary.
```

This agent reads two tables, writes nothing and wakes once a day.

:::details When an agent definition is refused or does not answer

- `name` must be kebab-case. `system` is reserved for the built-in agent.
- `role` must be a declared role.
- An agent naming `model` is refused at load. Every agent uses the operator's `AI_MODEL`.
- `enabled: false` skips scheduled runs. The chat and the execute route answer `403` with `Agent '<name>' is disabled and cannot execute actions.`, and an automation's agent step fails with `agent_disabled`.

:::

<!-- sovrium:options AgentDefinitionSchema -->

## The blocks that compose onto it

| Block         | Carries                                           |
| ------------- | ------------------------------------------------- |
| `tools`       | The tables and actions allowlist                  |
| `permissions` | Who may invoke the agent                          |
| `approval`    | Which actions wait for a human                    |
| `schedule`    | When it wakes on its own                          |
| `limits`      | Action, token and concurrency caps                |
| `memory`      | Conversation history and persistent learned facts |
| `knowledge`   | The tables and documents it retrieves from        |
| `mcp`         | External tools it may invoke                      |
| `skills`      | Skill directories it may use                      |

## Skills

A skill is a directory holding a `SKILL.md` in the Agent Skills format: a frontmatter with a kebab-case `name` and a `description`, then a Markdown body. `skills` lists the directories an agent may use, relative to the config file.

```yaml
agents:
  - name: quote-agent
    role: member
    systemPrompt: You prepare and review quotes.
    skills:
      - skills/quote-review
      - skills/refund-policy
```

The agent sees each skill's name and description. When a task needs one, it reads the body with its `load_skill` tool, then any file the body points to.

:::details When a skill is refused

- A path starting with `/`, holding `..`, or leading out of the project through a symbolic link.
- A directory with no `SKILL.md`, a frontmatter without `name` or `description`, a `SKILL.md` over 128 KB, or two skills of one agent with the same name. These stop the boot, naming each file; `sovrium validate` reports them too.
- At run time, `load_skill` refuses a skill the agent does not list, a path outside the skill's directory, a missing file or one over 256 KB. The agent reads the refusal and still answers.

:::

## How an agent is reached

From an `ai-chat` component, from `POST /api/agents/{name}/chat`, on its schedule, from an automation's agent action, or as a widget on another website. Every caller, and every route that reads an agent back, must pass the agent's `permissions`. Its own schedule is not a caller.

## An agent never shows you more than you may read

In a chat an agent acts as the person talking to it. Its tools read and write only what she may, as her, whatever the agent's `role`. A viewer-role agent answering an admin reaches what the admin reaches.

:::details How the agent's reach follows each caller

- Rows must pass her row-level read rules. Trashed rows are never read.
- Only fields she may read are offered. Filtering or sorting on another field is refused, with the same message whatever the value.
- The model's prompt names only the tables and fields she may read, and `{{userRole}}` is her role.
- A record action runs only where the records API lets her act: her row and field rules apply, and the record names her as author. A call held for approval still runs as her.
- An `auth` action needs a caller with admin rights. A refused action is reported to the model.
- A visitor signed in to nothing, on an agent whose `permissions` admit `all`, reads only tables with `read: all` and live rows her row rules admit, and takes no record or `auth` action.
- A schedule or automation run has no caller. It uses the agent's `role`, narrowed to `tools`, and `{{userRole}}` is that role.
- Conversations belong to their account and are deleted with it. `GET /api/admin/agents/<name>/conversations` names each person as `userId` and `userName`, never the email, and accepts `?userId=`, a date window and `?q=`.

:::

## An agent on another website

Declare `embed` on an agent and list the allowed sites in `SOVRIUM_AGENT_EMBED_ORIGINS` (see **Env Vars: AI**).

```yaml
agents:
  - name: bakery-help
    role: member
    systemPrompt: You answer visitors of the bakery about its opening hours and its bread.
    tools:
      tables: [opening_hours]
      actions: [record.read, record.list]
    embed:
      enabled: true
      title: Ask the bakery
      greeting: Hello! Ask me about our opening hours.
```

The other site adds one script, which draws a button that opens the widget:

```html
<script
  src="https://<your app>/agents/embed.js"
  data-sovrium-agent="bakery-help"
></script>
```

Whoever writes in the widget is anonymous, even when signed in to your app. **Anything in the agent's prompt, instructions and knowledge can be read by any visitor**: put nothing there you would not publish. Tell visitors on your site that what they type goes to your AI provider.

:::details When an embedded agent is refused or answers `404`

- Its `tools.actions` may only read: `record.read`, `record.list`, `manual.search` and `manual.read`.
- Each table in `tools.tables` needs `permissions.read: all`. The tools read as an anonymous visitor, so they reach every table with `read: all`, listed or not.
- It may hold no `tools.browser`, `mcp` or `skills`.
- Until both `embed` and `SOVRIUM_AGENT_EMBED_ORIGINS` are set, no site may frame it. `SOVRIUM_FRAME_ANCESTORS` does not apply.
- No `embed`, `enabled: false`, or no AI provider: the page and its turns answer `404`.
- A turn sent from another page than the widget's answers `404`; a body that is not JSON, `415`.
- Each turn counts against `AI_ANON_RATE_LIMIT` per `AI_ANON_RATE_WINDOW` for the visitor's address, and against the agent's `maxTokensPerDay`. Past either, it is refused. Set `maxTokens` low on a small budget.
- The widget sends at most 20 earlier turns, trimmed to 20,000 characters. Nothing naming a visitor is stored; `GET /api/agents/{name}/usage` shows what the agent spent.

:::

## The built-in System Agent

Every app with an AI provider has an agent named `system`, declared nowhere. It knows the app's name, description and tables. It only reads, as the signed-in person, and never changes records or config.

Reach it at `POST /api/agents/system/chat`, or with an `ai-chat` whose `agent` is `system`. The operator console's Welcome page uses it. To give an assistant write access, declare your own agent.
