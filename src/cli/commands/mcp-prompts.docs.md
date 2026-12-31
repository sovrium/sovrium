# Skills as MCP Prompts

> `sovrium mcp` offers each Sovrium agent skill, and the project's own brief, as MCP prompts the person can pick in their AI client.

Use when the person asks: "give Claude Desktop the Sovrium skills", "make my AI read my project brief", "why is my CLAUDE.md not offered?", "which prompts does Sovrium offer?".

## Operation

Run `sovrium mcp` as in **Your Config over MCP**; the prompts come with it. A client with a shell gets the full skills from `sovrium skills` instead (see **Agent Skills**):

```bash
sovrium mcp --project ~/apps/crm
```

## Config

The project brief is a file at the project root, not a config key:

```text
~/apps/crm/
  app.yaml
  AGENTS.md    # offered as the prompt project-brief
```

## Constraints

- The prompts are `sovrium-app`, `sovrium-data-model`, `sovrium-pages`, `sovrium-design`, `sovrium-automations`, `sovrium-security`, `sovrium-performance`, `sovrium-agents`, `sovrium-seo-geo`, `sovrium-translate` and `sovrium-report-issue`. Picking one adds its `SKILL.md`, without frontmatter or `references/`. This suits Claude Desktop.
- A `PROMPT.md`, `AGENTS.md` or `CLAUDE.md` at the project root is offered as one prompt, `project-brief`, in that order. Beside an `AGENTS.md`, a `CLAUDE.md` is the pointer that imports it and is not served. It is re-read on every request.
- With none of those files, `project-brief` is not offered.
- A file over 256 KiB, or not valid UTF-8, is left out whole and named on stderr.
- The config editor agent file is not a prompt.
- Prompts read no config and write nothing, so they work in a folder with no config.
- A deployed app's MCP endpoint serves no prompts.

## Prove it live

Send `{"jsonrpc":"2.0","id":2,"method":"prompts/list"}` after `initialize`: the answer lists the eleven skill prompts, plus `project-brief` when the root holds one of the three files.
