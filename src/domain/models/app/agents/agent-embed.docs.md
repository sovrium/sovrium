# Agent on Another Website

> Put an agent as a chat widget on another website: one script tag, anonymous visitors, read-only tools and the sites allowed to frame it.

Use when the person asks: "put a chat bubble on my bakery's website", "answer visitors' questions about opening hours on our site", "embed the assistant on our WordPress site".

## Operation

No operation ships for this yet: edit the config below, and the operator lists the allowed sites in `SOVRIUM_AGENT_EMBED_ORIGINS` (**Env Vars: AI**).

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: opening_hours
    fields: [{ id: 1, name: day, type: single-line-text }]
    permissions: { read: all } # the widget reads as an anonymous visitor
agents:
  - name: bakery-help
    role: member
    systemPrompt: You answer visitors of the bakery about its opening hours and its bread.
    tools: { tables: [opening_hours], actions: [record.read, record.list] }
    embed:
      { enabled: true, title: Ask the bakery, greeting: 'Hello! Ask me about our opening hours.' }
```

The other site adds one script, which draws a button that opens the widget:

```html
<script
  src="https://<your app>/agents/embed.js"
  data-sovrium-agent="bakery-help"
></script>
```

## Constraints

- Whoever writes in the widget is anonymous, even when signed in to your app. **Anything in the agent's prompt, instructions and knowledge can be read by any visitor**: put nothing there you would not publish. Tell visitors on your site that what they type goes to your AI provider.
- `tools.actions` may only read: `record.read`, `record.list`, `manual.search` and `manual.read`.
- Each table in `tools.tables` needs `permissions.read: all`. The tools read as an anonymous visitor, so they reach every table with `read: all`, listed or not.
- It may hold no `tools.browser`, `mcp` or `skills`.
- Until both `embed` and `SOVRIUM_AGENT_EMBED_ORIGINS` are set, no site may frame it. `SOVRIUM_FRAME_ANCESTORS` does not apply.
- No `embed`, `enabled: false`, or no AI provider: the page and its turns answer `404`. A turn sent from another page than the widget's answers `404`; a body that is not JSON, `415`.
- Each turn counts against `AI_ANON_RATE_LIMIT` per `AI_ANON_RATE_WINDOW` for the visitor's address, and against the agent's `maxTokensPerDay`. Past either, it is refused. Set `maxTokens` low on a small budget.
- The widget sends at most 20 earlier turns, trimmed to 20,000 characters. Nothing naming a visitor is stored.

## Prove it live

Open the other site: the button opens the widget, which answers the opening hours. `GET /api/agents/bakery-help/usage` shows what the agent spent.
