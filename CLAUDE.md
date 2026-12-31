# CLAUDE.md - Sovrium in Claude Code

@AGENTS.md

> The line above loads `AGENTS.md` into every session and subagent: the rules every tool shares are there, and this file holds only what Claude Code alone needs. **No other `@`-prefixed path outside backticks** (the `Instruction Budget` gate fails on one). The folder explained: `.claude/README.md`.

- **Rules and skills are the source** of what `AGENTS.md` names: `.claude/rules/<x>.md` loads by its `paths:`, a playbook is the skill of the same name (invoke it). Edit those, then `bun run build:agent-instructions`; never the copies in `docs/contributing/`.
- **Hooks** stamp the copyright header on a `.ts`/`.tsx` you `Write` and refuse what `docs/contributing/guards.md` lists.

## Maintainer only

- `bun run quality` (Tier 1, change-scoped Smart E2E), `bun run check:all` (with `progress`). Inventory and skip flags: `docs/architecture/claude-md/quality-pipeline.md`.
- Lanes, merge-once, the machine lock and how to wait: `.claude/rules/parallel-gates.md`, loaded with this file.
- Release: a `release: publish` commit (CI bumps and tags); preview with `bun run analyze-commits --dry-run`. Nothing is published to npm.
- Issues: `.claude/rules/issues.md`, skill `filing-an-issue` (a vulnerability is no private issue either). CI logs (the API, never SSH to a host): skill `reading-ci-logs`.

## Agent Routing & Worktree Isolation

- **R1 (routing) binds planning, always.** Deciding *what to do* to a surface is its owner's job, whether or not the plan is written down. The main session is a **router, not a worker**: identify the owner, delegate, report. A task spanning two owners: the **loop owner delegates**.
- **R2 (worktree) triggers on the first WRITE.** Any file write (a plan file counts) happens in a dedicated worktree on its own branch, never the primary checkout. Read-only investigation is exempt from both.

| Surface | Owner |
|---|---|
| `docs/user-stories/`, `specs/` (not the E2E harness), schema files under `src/domain/models/app/`, `src/domain/models/api/` | `product-specs-architect` |
| The in-binary manual's CONTENT: schema `description`/`defaultNote`/`howTo`, `*.docs.md`, `src/docs/<area>/`, manifest `stories:`/`documents:`; shipped skills prose (`src/skills/**/SKILL.md`, `references/`, `evals/`) | `product-specs-architect` |
| Console UI/UX/copy (`src/admin/` config) and design polish of `src/presentation/islands/admin/**` | `product-surface-pilot` (loop owner) |
| `src/templates/**` (edit the overlay under `scripts/build/template-sources/overlays/`; generated files are not hand-edited) | `product-surface-pilot` (loop owner) |
| RED→GREEN implementation in `src/` | `spec-implementer` |
| Refactor, architecture compliance, security audit of `src/` | `codebase-refactor-auditor` |
| `eslint/`, CI, build/tooling, the E2E harness (`specs/fixtures/**`, `specs/fixtures.ts`, `specs/global-*.ts`, `playwright.config.ts`), `docs/architecture/`, `docs/contributing/{rules,playbooks}/`, `AGENTS.md`, `CLAUDE.md`, docs machinery and gates, `src/skills/` shape | `repo-toolchain-architect` |
| Issue triage (no repo files) | `issue-triager` |
| The release process and cut; root `README.md` | `release-manager` (loop owner; delegates fixes) |
| Root `DESIGN.md` outside its narrative slots, `.impeccable/`, the vendored impeccable skill; `figma-plugin/` (its UI copy: `product-surface-pilot`) | `repo-toolchain-architect` |
| `desktop/` Rust, packaging, signing (UX and copy: `product-surface-pilot`, loop owner; builder verb: `spec-implementer`) | `repo-toolchain-architect` |
| The `sovrium:narrative` slots of `DESIGN.md` | `product-surface-pilot` |
| Root `PRODUCT.md`, and every product claim (positioning, free and paid, README, changelog) | `product-specs-architect` |
| A business app, the website included | its own repository and agent |
| Templates' generated `DESIGN.md`/`PRODUCT.md`/`.impeccable/` | template `product-surface-pilot`, gate `repo-toolchain-architect` |
| `.claude/agents/*.md` | `agent-maintainer` |
| Harness context ([`harness-context.md`](docs/architecture/patterns/harness-context.md)): where an instruction lives, budgets, skill shape, rules loading, hooks, settings | `repo-toolchain-architect` |
| `.claude/skills/<name>/` prose | the owner of the surface it operates on |

Hosts, runners, DNS: report to the maintainer, never a sibling agent. Models: project agents take no override unless asked; built-in agents get `model: "opus"`, `effort: "high"`; never `fork` bulk work in a Fable session. Full table and models: `docs/architecture/claude-md/agent-routing-and-worktrees.md`.

**R2 in this repository.** `bun run worktree new <type>/<slug>` (skill `worktree`) creates `../sovrium-<slug>`; a harness-created `.claude/worktrees/agent-<id>` IS your worktree. Primary checkout: the first line of `git worktree list`.

- **Baseline**: worktrees branch from origin. Copy in a file that is dirty in the primary checkout before editing it, say so in the report, and before committing run `bun run worktree predict-clobber`: it flags a peer's uncommitted line, never `main`'s commits.
- **Absolute paths** into the primary checkout write to **main**; `Bash` cwd resets between calls. Use explicit worktree paths and run `git status` in the worktree after the first edits.
- **Staging**: `git add -A` only when you own the whole worktree; delegated sub-steps land in the SAME worktree.
- **Finish clean**: commit everything; leave the branch for a **local** merge; never push, open a PR or release (a contributor: only `/open-pr`, to their fork). **Cleanup** (`git worktree remove`, `git worktree prune`) is the creator's, once merged or abandoned.
- **Ports**: a gitignored `.env.local` with distinct ports per worktree; never a machine-wide `pkill`.
- **Enforcement**: hooks deny a `Write`/`Edit`/`Bash` write into the primary checkout from an agent working in a worktree (its cwd, or one it wrote or `cd`'d into); R1 is unenforced.
