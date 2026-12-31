# `.claude/`: how the agents of this repository are set up

This folder configures [Claude Code](https://code.claude.com/docs) for Sovrium. The instructions that
hold for every tool are in [`AGENTS.md`](../AGENTS.md) at the root. To contribute, start with
[`CONTRIBUTING.md`](../CONTRIBUTING.md).

| Here | What it is | When it loads |
| --- | --- | --- |
| [`../CLAUDE.md`](../CLAUDE.md) | Imports `AGENTS.md`, then adds what only Claude Code needs: who owns which files, worktrees, the maintainer's lines | Every session, every subagent |
| [`rules/`](rules/) | One area each. With `paths:` in its header, a rule covers those files only | At start without `paths:`, otherwise when a matching file is opened |
| [`agents/`](agents/) | One file per role: what it owns, how it works, what it hands over | The description always, the prompt when that agent runs |
| [`skills/`](skills/) | Procedures, listed in [`SKILLS.md`](SKILLS.md). `/contribute` and `/open-pr` are typed by a person | When invoked |
| [`settings.json`](settings.json) | Permissions, and the hooks of [`scripts/hooks/`](../scripts/hooks/) | At start |
| [`docs-index.md`](docs-index.md) | The list of the repository's documents | When asked |
| [`DOCS-SYNC.md`](DOCS-SYNC.md) | How the product's manual follows its code | When cited |

## Another tool than Claude Code

Nothing here is needed. `AGENTS.md` is read by most tools, and `GEMINI.md`,
`.github/copilot-instructions.md` and `.cursor/rules/` point to it. The rules and the procedures are
also plain pages: [`docs/contributing/rules/`](../docs/contributing/rules/README.md) and
[`docs/contributing/playbooks/`](../docs/contributing/playbooks/README.md). What a hook refuses, and the
command that checks the same thing: [`docs/contributing/guards.md`](../docs/contributing/guards.md).

## Changing something here

**One source per instruction.** `AGENTS.md`, `rules/` and `skills/` are written by hand. The pages under
`docs/contributing/rules/` and `docs/contributing/playbooks/`, and the pointers, are generated:

```bash
bun run build:agent-instructions
```

`Agent Instructions Drift` fails when a copy does not match its source, `Agent Files` when an agent names
a skill that does not exist, and `Instruction Budget` when a file grows past its ceiling. Where a new
instruction goes is decided by
[`harness-context.md`](../docs/architecture/patterns/harness-context.md). A change here is a pull request
of its own (`CONTRIBUTING.md`, rung 4).
