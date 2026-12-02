# Agent Skills

> `sovrium skills` writes the agent skills that match your Sovrium version into your project, and refreshes them when you upgrade without touching what you changed.

Each skill is a short `SKILL.md` your AI reads when a task matches it, plus a `references/` folder for detail. They describe the version you run, not what the AI read in training.

```text
Usage: sovrium skills [--output <dir>] [--target claude|agents|all] [--check] [--force]
```

```bash
sovrium skills
```

The binary carries eleven skills:

| Skill                  | Use it for                                                                       |
| ---------------------- | -------------------------------------------------------------------------------- |
| `sovrium-app`          | Any change to the config: the edit, validate, run, look, stop loop               |
| `sovrium-data-model`   | Tables, fields, field ids, relations                                             |
| `sovrium-pages`        | Pages, components, layout                                                        |
| `sovrium-design`       | The `design` block: colours, type, spacing, dark mode, component styles          |
| `sovrium-automations`  | Triggers, actions, connections                                                   |
| `sovrium-security`     | Sign-in, access to pages, forms and files, secrets, privacy, a launch review     |
| `sovrium-performance`  | A slow or heavy app: caching, images, indexes, the eco levers                    |
| `sovrium-agents`       | The app's own AI: agents, AI chat, AI fields, providers                          |
| `sovrium-seo-geo`      | Metadata, sitemaps, languages, redirects, and how pages read to AI search        |
| `sovrium-translate`    | Translating the app's own copy into its languages, and keeping it translated     |
| `sovrium-report-issue` | Telling a configuration error from a bug, and reporting a bug or a vulnerability |

## What it writes

Each skill goes into `.claude/skills/<name>/`, with `.sovrium-skills.json` beside them and one agent file, `.claude/agents/sovrium-config-editor.md`. `--output <dir>` writes under another project root. `sovrium init` writes the same files, and never overwrites ones already there.

Commit `.sovrium-skills.json`: it records each file's SHA-256 and version, so the next run knows which files you changed. Each `SKILL.md` names its version as `metadata.product-version`. A build from unreleased source writes `<version>-dev+<commit>` and says so.

## The config editor agent

`.claude/agents/sovrium-config-editor.md` is a Claude Code subagent for changing your config and proving the change in the running app. It adds the order of work around the skills:

- which skill to load for which request, with `sovrium-app` loaded from the start;
- `sovrium dev` to run the app while editing, and how to read its output and status file;
- the config MCP, for a client with no shell;
- the app's `decisions:` register: read before planning, superseded rather than contradicted;
- what "done" means: validated, reloaded, looked at in the browser and checked through the API;
- an opt-in "design first" pass that prototypes pages on a Claude Design canvas, waits for your approval, then imports them.

It sets `model: inherit`. To use a smaller model, change the line to `model: haiku`; later runs then keep your file as an edit. It is for Claude Code only: `--target agents` skips it and the config MCP cannot write it. Sovrium runs no model and holds no AI key.

## Refreshing after an upgrade

Run `sovrium skills` again. Files you did not change are replaced, and skills no longer shipped are removed. A second run changes nothing.

A file you edited is yours: it is kept, named on every run, and the rest is refreshed. To take Sovrium's version, run `sovrium skills --force`. It replaces only files Sovrium wrote; files you added stay.

:::details When `skills` refuses

- **A skill directory or agent file with a Sovrium name that Sovrium never wrote**, even with `--force`. Nothing proves it is Sovrium's to replace. Rename or remove it.
- **A symbolic link** as a skill folder, a file inside one, or `.sovrium-skills.json`. It exits 1 naming the link and writes nothing, even with `--force`. Replace the link with a real file or folder. `sovrium init` skips such a skill and writes the others.
- **A skills folder that leads outside the project.** Pointing `.claude/skills` at `.agents/skills` inside the project works.

Skills and agent files with other names are never read or touched.

:::

## Checking in CI

```bash
sovrium skills --check
```

`--check` writes nothing. It exits 1 and lists each file that is missing or left over from an older version. A file you edited is listed but does not fail the check.

## Other agents: `--target agents`

Claude Code and Cursor read `.claude/skills/`. Codex, GitHub Copilot, Gemini CLI and OpenCode read `.agents/skills/`.

```bash
sovrium skills --target agents   # .agents/skills/
sovrium skills --target all      # both directories
```

Each directory keeps its own `.sovrium-skills.json`. `claude` is the default.

## As MCP prompts

Through `sovrium mcp`, a client such as Claude Desktop gets the skills as MCP prompts. Picking one adds its `SKILL.md`, without `references/`. **Your Config over MCP** covers connecting a client.

Each skill lists the published sources it drew on, with date and licence, in `references/sources.md`.
