# CLAUDE.md — long form

The root instructions are loaded into every session, so since 2026-09-26 they hold only the
summary and the standing rules. Since 2026-12-23 they are two files: `AGENTS.md`, which every AI
coding tool reads, and `CLAUDE.md`, which imports it and adds what only Claude Code needs (agent
routing, worktree isolation, the maintainer's lines). Where a page here says "the root
`CLAUDE.md`", read both. The detail each section used to carry lives here, moved verbatim, and is
read on demand:

| File                                                             | Long form of                                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [project-context.md](project-context.md)                         | Project Context, Quick Reference, Core Stack (vision, monetization, `tsc` trap, vendored source)    |
| [core-stack.md](core-stack.md)                                   | Core Stack: each library's purpose, pins and lazy loading; the two TypeScripts; upstream read paths |
| [quality-pipeline.md](quality-pipeline.md)                       | Smart Testing Strategy — every Tier-1 gate and skip flag                                            |
| [agent-routing-and-worktrees.md](agent-routing-and-worktrees.md) | Standing rules R1/R2 — full ownership table, worktree hazards, guard status                         |
| [coding-standards.md](coding-standards.md)                       | Coding Standards                                                                                    |
| [commits-and-releases.md](commits-and-releases.md)               | Commit Messages and the public changelog                                                            |
| [architecture-notes.md](architecture-notes.md)                   | Architecture Principles, `schema.ts` composers                                                      |
| [standing-rules.md](standing-rules.md)                           | Ecoconception R1–R3, Security S1–S5, Effect E1–E6                                                   |
| [published-docs-sync.md](published-docs-sync.md)                 | Published Docs Sync D1–D3                                                                           |
| [how-to-change.md](how-to-change.md)                             | Contributor entry: per common change, the files, the gate and the owner                             |

## Keeping the root file small

- **No bare `@path` in `CLAUDE.md` or `AGENTS.md`, but the one import.** `CLAUDE.md` holds one
  line, `@AGENTS.md`; the `Instruction Budget` gate fails without it and on any other. Claude Code imports any `@path/to/file` written outside a
  code span, recursively, at startup. Backtick the path or use a markdown link.
- **Detail goes here, not there.** A new gate, a history note or a measured figure belongs in the
  matching file above (or in `docs/architecture/quality-gates.md` for a gate contract); the root file
  gets at most one line and a pointer.
- The `**Tier 1 flags**` paragraph in `quality-pipeline.md` is read by
  `scripts/quality/check-drift.test.ts`, which fails if a registry skip flag is missing from it.

## Where the root file's pointers went

The root file holds only the lines that bind on every turn
([`patterns/harness-context.md`](../patterns/harness-context.md) §2). Its former "Detailed
Documentation" list, kept here:

- **Index**: `.claude/docs-index.md` (or the `/docs` slash command).
- **How to change X** (field type, component, action, route, CLI verb, library entry, docs
  fragment, env var, drift check, template, gate, issue label, audit-log action, owner):
  [how-to-change.md](how-to-change.md).
- **Stack docs**: the Docs column of [core-stack.md](core-stack.md); `docs/infrastructure/` by category (`testing/`,
  `quality/`, and `ai`, `storage`, `automations`, `realtime`, `webhooks`, `search`, `email`,
  `auth`).
- **Architecture patterns**: `docs/architecture/patterns/`; testing strategy:
  `docs/architecture/testing-strategy/`; laws: `docs/architecture/laws/README.md`.
- **User stories**: `docs/user-stories/`. **Framework API references (`llms.txt`)**: the
  `framework-docs` skill.
- **Issues** (what is a public issue, the security fork, filing, picking up a `status:ready` issue; taxonomy
  in `.github/labels.yml`, ADR-048): `.claude/rules/issues.md`.
- **CI**: runs, jobs and logs are read through the API by whichever agent needs them, never over
  SSH: skill `reading-ci-logs`. A host, runner-machine or DNS matter is reported to the maintainer.
