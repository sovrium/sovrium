# Agent Skills

> `sovrium skills` writes the agent skills that match your Sovrium version into your project, and refreshes them when you upgrade without touching what you changed.

Use when the person asks: "teach my AI how Sovrium works", "update the AI's instructions after the upgrade", "check the skills are current in CI".

Each skill is a short `SKILL.md` your AI reads when a task matches it, plus a `references/` folder for detail. They describe the version you run, not what the AI read in training.

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium skills                   # both folders (default: --target all)
sovrium skills --target claude   # .claude/skills/ only
sovrium skills --target agents   # .agents/skills/ only
sovrium skills --check           # in CI: writes nothing
```

`Usage: sovrium skills [--output <dir>] [--target claude|agents|all] [--check] [--force]`

The binary carries eleven skills: `sovrium-app` (any change to the config: the edit, validate, run, look, stop loop), `sovrium-data-model` (tables, fields, field ids, relations), `sovrium-pages` (pages, components, layout), `sovrium-design` (the `design` block: colours, type, spacing, dark mode, component styles), `sovrium-automations` (triggers, actions, connections), `sovrium-security` (sign-in, access to pages, forms and files, secrets, privacy, a launch review), `sovrium-performance` (a slow or heavy app: caching, images, indexes, the eco levers), `sovrium-agents` (the app's own AI: agents, AI chat, AI fields, providers), `sovrium-seo-geo` (metadata, sitemaps, languages, redirects, and how pages read to AI search), `sovrium-translate` (translating the app's own copy into its languages, and keeping it translated), `sovrium-report-issue` (telling a configuration error from a bug, and reporting a bug or a vulnerability).

## What it writes

- Claude Code reads `.claude/skills/`; Codex, Cursor, GitHub Copilot, Gemini CLI and OpenCode read `.agents/skills/`. With no `--target`, both are written, each with its own `.sovrium-skills.json`, and `--check` reads both. When `.claude/skills` links to `.agents/skills`, the skills are written once.
- One agent file, `.claude/agents/sovrium-config-editor.md` (see **The Config Editor Agent**). `--output <dir>` writes under another project root. `sovrium init` writes the same files, and never overwrites ones already there.
- Commit `.sovrium-skills.json`: it records each file's SHA-256 and version, so the next run knows which files you changed. Each `SKILL.md` names its version as `metadata.product-version`. A build from unreleased source writes `<version>-dev+<commit>` and says so.
- Each skill lists the published sources it drew on, with date and licence, in `references/sources.md`.

## Refreshing after an upgrade

- Run `sovrium skills` again. Files you did not change are replaced, and skills no longer shipped are removed. A second run changes nothing.
- A file you edited is yours: it is kept, named on every run, and the rest is refreshed. To take Sovrium's version, run `sovrium skills --force`. It replaces only files Sovrium wrote; files you added stay.
- `--check` exits 1 and lists each file that is missing or left over from an older version. A file you edited is listed but does not fail the check.

## Constraints

- A skill directory or agent file with a Sovrium name that Sovrium never wrote: refused, even with `--force`. Nothing proves it is Sovrium's to replace. Rename or remove it.
- A symbolic link as a skill folder, a file inside one, or `.sovrium-skills.json`: exit 1 naming the link, nothing written, even with `--force`. Replace the link with a real file or folder. `sovrium init` skips such a skill and writes the others.
- A skills folder that leads outside the project: refused. Pointing `.claude/skills` at `.agents/skills` inside the project works.
- Skills and agent files with other names are never read or touched.

## Prove it live

After `sovrium skills`, `sovrium skills --check` exits 0, and a second run changes nothing.
