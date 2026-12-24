# The Config Editor Agent

> `sovrium skills` also writes a Claude Code subagent that changes your config and proves the change in the running app, and `sovrium mcp` serves the skills as MCP prompts.

Use when the person asks: "use a cheaper model for config edits", "what does the sovrium-config-editor agent do?", "use the Sovrium skills in Claude Desktop".

## Operation

No operation ships for this: the person's AI runs `sovrium skills` (see **Agent Skills**), which writes `.claude/agents/sovrium-config-editor.md`. To use a smaller model, change one line of its front matter:

```yaml
model: haiku # written as: model: inherit
```

Later runs then keep your file as an edit.

## What the agent adds

The order of work around the skills:

- which skill to load for which request, with `sovrium-app` loaded from the start;
- `sovrium dev` to run the app while editing, and how to read its output and status file;
- the config MCP, for a client with no shell;
- the app's `decisions:` register: read before planning, superseded rather than contradicted;
- what "done" means: validated, reloaded, looked at in the browser and checked through the API;
- an opt-in "design first" pass that prototypes pages on a Claude Design canvas, waits for your approval, then imports them.

## As MCP prompts

Through `sovrium mcp`, a client such as Claude Desktop gets the skills as MCP prompts. Picking one adds its `SKILL.md`, without `references/`. **Your Config over MCP** covers connecting a client.

## Constraints

- It is for Claude Code only: `--target agents` skips it and the config MCP cannot write it.
- Sovrium runs no model and holds no AI key.

## Prove it live

`sovrium skills --target claude` writes `.claude/agents/sovrium-config-editor.md` with `model: inherit` in its front matter.
