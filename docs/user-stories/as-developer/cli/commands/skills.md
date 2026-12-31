# `sovrium skills` — Agent Skills Written from the Binary

> **Feature Area**: CLI - Agent skills
> **Command**: `sovrium skills [--output <dir>] [--target claude|agents|all] [--check] [--force]`
> **Source**: `src/cli/commands/skills.ts`
> **E2E Specs**: `specs/cli/commands/skills.spec.ts`
> **Decision**: DEC-166 in [decisions.md](../../../decisions.md) (DEC-941 for what a refresh does with an edited file)
> **Companion Stories**: [mcp.md](./mcp.md) (`US-CLI-COMMANDS-MCP`, 014–019 — the same skills as MCP prompts) · [template-claude-bundle.md](../template-claude-bundle.md) (`US-CLI-TEMPLATE-CLAUDE-BUNDLE` — what a template checks in)

---

## US-CLI-COMMANDS-SKILLS: `sovrium skills` Writes the Binary's Agent Skills into a Project

**As a** person editing a Sovrium config with my own AI (Claude Code, Cursor, Codex, Claude Desktop),
**I want to** have the agent skills that match my Sovrium version written into my project, and refreshed when I upgrade,
**so that** my AI works the way Sovrium expects — validate, run, look at the result, stop — without me copying guidance by hand or it drifting from the binary I run.

### What the verb writes

The binary carries its agent skills: one directory per skill, each holding a `SKILL.md` (the
router the agent reads first) and a `references/` folder one level deep (the detail it reads on
demand). Some reference files are **generated** from the binary's own schema annotations — field
types, components, automation triggers and actions, SEO options, CLI verbs — so they cannot
describe a different version. `sovrium skills` writes both kinds. It never writes the `evals/`
folder a skill is tested with: that is how the skill is checked, not what an agent reads.

| `--target`      | Writes to                                                                               | Read by                                      |
| --------------- | --------------------------------------------------------------------------------------- | -------------------------------------------- |
| `claude`        | `./.claude/skills/<name>/` + the agent file `./.claude/agents/sovrium-config-editor.md` | Claude Code (Cursor reads the skills too)    |
| `agents`        | `./.agents/skills/<name>/` (no agent file)                                              | Cursor, Codex, Copilot, Gemini CLI, OpenCode |
| `all` (default) | both, the agent file once, under `.claude/`                                             | every client above                           |

The binary ships eleven skills. `sovrium-app` is the core loop every other skill runs underneath;
`sovrium-data-model`, `sovrium-pages`, `sovrium-design`, `sovrium-automations`,
`sovrium-security`, `sovrium-performance`, `sovrium-seo-geo` and `sovrium-agents` each answer one
question about an app; `sovrium-report-issue` tells a configuration error from a Sovrium defect
and files the defect; `sovrium-translate` translates the app's own copy into another language. A specialist skill's prose is checked for the defaults and refusals it
must teach (`CLI-COMMANDS-SKILLS-034..037`), read from its `SKILL.md` body and hand-written
references, never from its frontmatter description or a generated catalogue.

`--output <dir>` moves the project root the target directories are resolved against, exactly as
`sovrium types --output <dir>` does.

### The ownership manifest

Beside the skills it writes, the verb keeps `<target-dir>/.sovrium-skills.json`:

```json
{
  "format": "sovrium-skills",
  "schemaVersion": 1,
  "engine": "0.29.0",
  "target": "claude",
  "files": [{ "path": "sovrium-app/SKILL.md", "sha256": "…" }],
  "agents": [{ "path": "sovrium-config-editor.md", "sha256": "…" }]
}
```

`agents` is additive: it appears in the `claude` target's manifest only, `schemaVersion` stays
`1`, and an older binary that does not know the key ignores it.

One sha256 **per file** is the point. It lets the verb tell a file it wrote that is now stale (safe
to replace) from a file the person edited (kept, and replaced only with `--force` — DEC-941), which one digest over the
whole set could not. It is the same rule as `expectedSha` on the config write tools: never
overwrite what you did not last write. The manifest is meant to be committed, so a teammate's
`sovrium skills --check` sees the same ownership.

Every `SKILL.md` also carries its engine version in its frontmatter, as
`metadata.product-version`, so a skill read outside the project still says which binary it
describes.

### The config editor agent

Beside the skills, the `claude` target writes one Claude Code subagent file,
`.claude/agents/sovrium-config-editor.md`. It is not a second copy of the guidance: it is a second
**projection** of the same embedded source the skills come from, so it has the same version, the
same ownership and the same refresh rules. Its frontmatter names the agent, describes when to use
it, sets `model: inherit` (it runs on the session's model; the body explains how to run it on a
smaller, faster model such as Haiku without pinning one) and preloads `sovrium-app` through
`skills:`. Its body carries the whole editing loop around `sovrium dev`: which skill to load for
which request, how to read the session block and the status file, the config MCP for clients with
no shell, what "done" means, and the app's decision register under `decisions:` — read before
planning, superseded rather than contradicted, and added to with `proposed` records the person
accepts.

It differs from a skill in three ways, each asserted below:

- it is Claude Code's file, so `--target agents` writes none and `--target all` writes it once,
  under `.claude/` (`CLI-COMMANDS-SKILLS-039`);
- it is recorded under the manifest's top-level `agents` array, not `files`
  (`CLI-COMMANDS-SKILLS-038`);
- it is never an MCP prompt, and the config MCP may never write it (`CLI-COMMANDS-MCP-020`,
  `CLI-MCP-WRITE-019`).

Otherwise it follows the skill rules exactly (`CLI-COMMANDS-SKILLS-040`, `-044`): an edited agent
file is kept and named while everything else refreshes, and replaced only with `--force` — which
is how a person who switched it to `model: haiku` keeps that choice across upgrades — a same-named file the manifest never recorded is the person's and is
refused even with `--force`, `--check` reports it missing or stale, and an agent file the binary
dropped is removed when unedited. `sovrium init` writes it add-only (`-042`). A project that holds a per-template `app-editor.md` gets a one-line notice (`-015`).

### Refusals

- An **edited** file (its sha no longer matches the manifest) is **kept, not refused** (DEC-941):
  the run refreshes every other file it recorded, names each kept file and `--force`, and exits 0.
  The manifest keeps Sovrium's digest for it, so every later run names it again. `--check` lists a
  kept file as edited without failing on it alone, so `sovrium skills` followed by `--check` passes.
  `--force` overwrites only files the manifest lists.
- A **same-name skill the manifest does not own** — the person's own `sovrium-app` — is refused
  even with `--force`. Ownership is proven by the manifest, never assumed from a name.
- **Other skills** in the same directory are never read, written or removed.
- A skill the binary **dropped** is removed only if unedited; an edited one is kept and reported.

### Symlinks

The verb writes, overwrites and deletes files inside a project a person or a cloned repository
controls, so a symlink planted in `.claude/skills/` must not redirect those operations anywhere
else. The rule covers the skill files, the manifest, the removal of a retired skill, and `init`'s add-only writer.

So the rule is a refusal, not a resolution: the verb checks every path it would touch at or below
`<target>/<skill>/`, and the manifest path, **without following links**, before it writes
anything to any target. One link anywhere refuses the whole run (`CLI-COMMANDS-SKILLS-029`), and
`--force` does not lift it (`-030`) — `--force` settles who owns a file's bytes, not where the
file is. `init` never refuses a scaffold over it; it skips that skill and says so (`-031`).

**The skills root itself.** A `.claude/skills` directory that is a symlink is a common, legitimate
setup (one skills folder shared by `.claude/` and `.agents/`). It is allowed when the link resolves inside the project and refused otherwise (`-032`). When the link points at the project's own `.agents/skills`, the default
target's two folders are one: the skills are written there once, under one record, and the run
says so (`-047`).

### Where else the skills come from

`sovrium init` writes them at scaffold time, add-only, for the bare scaffold, `--template <slug>`,
a remote `owner/repo` template and `--from-url`. `sovrium mcp` serves the same `SKILL.md` bodies
read-only as MCP **prompts** over stdio, for clients with no shell and no project skill directory
(Claude Desktop) — see `CLI-COMMANDS-MCP-014..019`. A prompt carries the `SKILL.md` body only; its
`references/` are not served over prompts, so each body must stand on its own.

### What stands in the reference, not the body

The no-shell half of `-020` lives in `sovrium-app`'s developer reference, not its body: the body is what a tool-only client is served, so it keeps such a client on its tools (DEC-1905 point 6).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                            | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-COMMANDS-SKILLS-001          | `sovrium skills` writes every embedded skill into `.claude/skills/<name>/` (its `SKILL.md` and every `references/*.md`, never an `evals/` file) plus the `.sovrium-skills.json` manifest                                                                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-SKILLS-002          | Every written `SKILL.md` opens with frontmatter whose `name` equals its directory (at most 64 lowercase characters and hyphens), whose `description` is 1 to 1024 characters, and whose `metadata.product-version` equals `sovrium --version`                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-SKILLS-003          | The manifest carries `format: sovrium-skills`, `schemaVersion: 1`, the engine and the target, and lists every written file with a sha256 that matches its bytes on disk                                                                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-SKILLS-004          | `--output <dir>` writes the skills and the manifest under `<dir>` and nothing under the current directory                                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-005          | A second run with nothing changed is a no-op: exit 0, and no file or manifest byte changes                                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-SKILLS-006          | After an engine change, the files the person did not edit are replaced, and the frontmatter stamp and the manifest engine move to the running version                                                                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-SKILLS-007          | A refresh keeps a file the person edited byte for byte and names it with `--force`, refreshes every other recorded file (a missing reference comes back, a stale skill is replaced), exits 0, and leaves Sovrium's digest in the manifest so the next run names the file again                                                                                                                                                       | ✅     |
| CLI-COMMANDS-SKILLS-008          | `--force` overwrites an edited file the manifest lists, and leaves a file the manifest does not list untouched                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-SKILLS-009          | A same-name skill directory the manifest does not own is refused even with `--force`, and its files are left as they were                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-010          | With no manifest, files already byte-equal to the embedded skills are adopted into a new manifest rather than refused                                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-SKILLS-011          | A skill of another name in the same directory is never read, rewritten or removed                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-SKILLS-012          | `--check` writes nothing and exits 1 listing each missing and stale file (an edited one is listed beside them), and exits 0 once the skills are current                                                                                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-SKILLS-013          | `--target agents` writes `.agents/skills/`, `--target all` writes both directories each with its own manifest, and an unknown target exits 1 naming the accepted values                                                                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-SKILLS-014          | A skill the binary no longer ships is removed when unedited, and kept and reported when edited                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-SKILLS-015          | A project that still holds `.claude/agents/app-editor.md` is told in one line that the skills supersede it, and the file is never deleted                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-016          | `sovrium init`, bare and with `--template <slug>`, writes the skills and the manifest add-only: an existing `.claude/skills/<name>/` is kept as it was                                                                                                                                                                                                                                                                               | ✅     |
| CLI-COMMANDS-SKILLS-017          | `sovrium init --from-url` and a remote `owner/repo` template write the skills the same way                                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-SKILLS-018          | `sovrium skills --help` prints the usage and exits 0 without writing, and `sovrium --help` lists `skills`                                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-019          | The compiled binary writes skills, a manifest and an agent file byte-identical to the from-source run, from a clean directory, and the agent file is byte-identical to its embedded source                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-SKILLS-020          | `sovrium-app` names `sovrium docs` as the manual in a terminal, tells a client to call only the tools it was given and never sends it to the published llms.txt index; its developer reference names that index only for a client that cannot run commands, after `sovrium docs`, and says how to read the source of the installed version without installing or running anything from it                                            | ✅     |
| CLI-COMMANDS-SKILLS-021          | `sovrium-app` gives a verification loop naming `sovrium validate`, `sovrium start --watch`, a browser MCP (Playwright MCP or Claude in Chrome) for visual and behavioural checks, an API check against `/api/openapi.json`, and a bounded number of passes                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-SKILLS-022          | `sovrium-data-model` says an omitted field `id` is assigned by position, and tells the agent to give a new field an explicit `id` no field of its table ever had, a removed one included                                                                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-SKILLS-023          | `sovrium-app` names `sovrium mcp` with `--project` on one line                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-SKILLS-024          | `sovrium-app` gives the MCP write loop in order: `_config_read_file`, `_config_write_file` with `expectedSha`, `_config_validate`, and a second write to correct                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-SKILLS-025          | `sovrium-app` says config writing is off until `MCP_CONFIG_WRITE=1`, and never calls the MCP surface read-only without that qualifier                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-SKILLS-026          | Every `sovrium docs <address>` cited in any written skill exits 0 on the same binary                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-SKILLS-027          | Every generated reference file is byte-equal to a fresh `bun run build:skill-references` run                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-SKILLS-028          | Every `references/<file>` linked from a `SKILL.md` exists and sits one level below that `SKILL.md`                                                                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-SKILLS-029          | A symlink at or below `<target>/<skill>/`, or at the manifest path, to a file or a directory, dangling or not, refuses the run before anything is written or deleted in any target: exit 1, and the message names the link                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-SKILLS-030          | `--force` does not override the symlink refusal: the link's target is left untouched and nothing is written                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-SKILLS-031          | `sovrium init` skips a skill whose directory name is a symlink and reports it, instead of throwing, and still writes the other skills                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-SKILLS-032          | A `.claude/skills` root that is a symlink resolving inside the project is written through; one resolving outside the project is refused before anything is written                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-SKILLS-033          | `sovrium skills` writes a `sovrium-report-issue` skill whose `SKILL.md` rules out a configuration error with `sovrium validate` and `sovrium docs`, reports a bug through `sovrium report`, sends a vulnerability to the private advisory form with `sovrium report --security`, and asks for the likely cause in words and for the fix to be confirmed on the release that has it                                                   | ✅     |
| CLI-COMMANDS-SKILLS-034          | `sovrium-design` names `sovrium design-system` and `design.components` in its prose, and none of its files writes a `theme:` key                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-SKILLS-035          | `sovrium-security` names `AI_CHAT_RATE_LIMIT`, `requireEmailVerification`, `allowSignUp`, `BASE_URL`, `SOVRIUM_DEV_MODE`, the `404` an unauthorised read answers, and the `Needs verification` confidence its report triages findings to                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-SKILLS-036          | `sovrium-performance` names the `ECO_` environment levers and, on one line, the `400` an `AVIF` transform request answers, and none of its files quotes a kilobyte figure                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-037          | `sovrium-agents` names the `agents` key, `AI_PROVIDER`, the `ai-chat` component and `permissions.trigger`, never names `aiAccess` except as a removed key, says an AI client reaches what its user may reach, says table knowledge needs PostgreSQL, proves an agent with ten realistic questions, writes no top-level `ai:` key, and mentions `MCP_CONFIG_WRITE` only to hand it to `sovrium-app`, never under a heading of its own | ✅     |
| CLI-COMMANDS-SKILLS-038          | `sovrium skills` writes `.claude/agents/sovrium-config-editor.md` with `name: sovrium-config-editor`, a description opening "Use when", `model: inherit` and `skills:` opening with `sovrium-app`, a body naming `decisions:`, records it in the manifest's top-level `agents` array with a matching sha256 while `schemaVersion` stays 1, and prints no `app-editor.md` notice                                                      | ✅     |
| CLI-COMMANDS-SKILLS-039          | `--target agents` writes no agent file anywhere and lists none in its manifest, and `--target all` writes exactly one, under `.claude/agents/`                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-SKILLS-040          | The agent file refreshes like a skill file: `--force` restores an edited one; a same-named file the manifest never recorded is refused even with `--force`; `--check` exits 1 naming it when missing or stale; a dropped, unedited agent file is removed                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-SKILLS-041          | The agent file's body names `sovrium dev`, `status.json`, `MCP_CONFIG_WRITE=1`, `_config_status`, `model: inherit`, `.agents/skills`, `decisions:`, its opt-in `Design-first mode` (turned on by a request to design first) and every shipped skill; every `sovrium docs <address>` it cites exits 0; it carries no internal reference, private host or pinned model id                                                              | ✅     |
| CLI-COMMANDS-SKILLS-042          | `sovrium init` keeps an existing `.claude/agents/sovrium-config-editor.md` byte for byte, and skips a `.claude/agents` that is a symlink with a notice, writing nothing through it                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-SKILLS-043          | `sovrium-pages` carries the design-first canvas loop under a heading naming "Design first", and its prose names the clickable export `--prototype=app`, the import dry run `--dry-run --json` and `--new-pages`                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-SKILLS-044          | An agent file switched to `model: haiku` is kept and named by a refresh that restores a missing skill reference and exits 0; `--check` fails before the refresh on the missing reference and passes after it, naming the agent file as edited both times                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-SKILLS-045          | `sovrium-app`'s `SKILL.md` body teaches the edit operations first: it names the six operations and `where_is` before a guessed name, the four answers with `waitsFor`, never showing YAML to the person, and one question at a time; it names no whole-file write tool                                                                                                                                                               | ✅     |
| CLI-COMMANDS-SKILLS-046          | With no `--target`, the verb writes every skill to both `.claude/skills/` and `.agents/skills/`, byte for byte the same and each with its own record, the agent file once under `.claude/agents/`; `--check` with no `--target` reads both and names the `.agents/skills` copy when a file there is missing; `--target claude` still writes `.claude/skills/` alone                                                                  | ✅     |
| CLI-COMMANDS-SKILLS-047          | When `.claude/skills` is a link to the project's own `.agents/skills`, `sovrium skills` and `sovrium init` write the skills there once, keep one `.sovrium-skills.json` whose digests match the files, and print one line naming both folders; a later `--check` passes                                                                                                                                                              | ✅     |
| CLI-COMMANDS-SKILLS-048          | `--check` given a value, `--check=true` or `--check=false`, still only reports what is missing or stale, and writes no file                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-SKILLS-REGRESSION   | Writing, refreshing, refusing, checking and targeting skills, from source                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SKILLS-REGRESSION-2 | The written skills say what the old agent file said, cite only live addresses and carry current references                                                                                                                                                                                                                                                                                                                           | [ ]    |
| CLI-COMMANDS-SKILLS-REGRESSION-3 | No run of `sovrium skills` or `sovrium init` writes, overwrites or deletes anything through a symlink                                                                                                                                                                                                                                                                                                                                | [ ]    |

### Implementation References

```text
src/cli/commands/skills.ts                              command handler, modelled on types.ts
src/cli/index.ts, src/cli/runtime/command-help.ts       persistentCommands, HELP_TEXT, COMMAND_HELP
src/cli/runtime/dispatch.ts                             --check boolean; --target in KNOWN_VALUE_FLAGS + FLAG_VALUE_OPTIONS
src/cli/commands/init.ts, init/remote-template.ts       scaffold wiring (add-only)
src/skills/<name>/SKILL.md, references/*.md             skill sources
src/skills/sovrium-config-editor.agent.md               the config editor agent file source
src/infrastructure/assets/embedded-skills.generated.ts  embedded payload
src/infrastructure/assets/embedded-skills.ts            loader
scripts/build/generate-skill-references.ts              generated references (bun run build:skill-references)
specs/cli/commands/skills.spec.ts                       E2E spec
```
