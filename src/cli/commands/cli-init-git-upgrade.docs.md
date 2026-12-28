# Versioning and Upgrading a Project

> Start a new project under git with `sovrium init --git`, and move an older project to the current layout of `AGENTS.md`, skills and `.mcp.json` by hand.

Use when the person asks: "keep a history of my app with git", "start the project with a first commit", "my old project has no AGENTS.md", "my AI tool does not see Sovrium in my old project".

## Operation

No operation ships for this: the person's AI runs:

```console
$ sovrium init ./my-app --template airtable-alternative --git
$ git -C ./my-app log --format='%an <%ae>%n%s' -1
Sovrium <local@sovrium>
Initial commit from sovrium init
```

`--git` runs `git init` and lands one commit as `Sovrium <local@sovrium>`, so it works where git has no identity configured. The scaffolded `.gitignore` keeps the data directory and `.env` out.

## Constraints

- Without git, the scaffold still succeeds and prints `git is not installed, so --git was skipped — the project itself was created.` then `Install git and run 'git init' in the project directory to version it.`
- `--git` runs no hook of the new project, whatever your own git settings say; they apply again from your next git command.
- In a folder that already is a git repository, `--git` makes no commit and says so: commit the new files yourself.
- A `git` in the new project's folder is never started.
- `sovrium init` never rewrites an existing project, and `--force` would replace its config: move an older project by hand, below.

## Upgrading an older project

1. Rename `CLAUDE.md` to `AGENTS.md`, and keep only what your AI needs on every turn.
2. Create a `CLAUDE.md` whose first line is `@AGENTS.md`.
3. Run `sovrium skills` to write the skills to `.claude/skills/` and `.agents/skills/`.
4. If the project has no `.mcp.json`, create one:

```json
{ "mcpServers": { "sovrium": { "command": "sovrium", "args": ["mcp", "--project", "."] } } }
```

## Prove it live

`git -C ./my-app log` shows one commit, `Initial commit from sovrium init`; in an upgraded project, the AI tool lists the `sovrium` MCP server.
