---
name: docs
description: Use when the user asks for the documentation index - every documentation file of the repository by category (vision, schema, infrastructure, architecture, workflows) with its path. Shows `.claude/docs-index.md` and how to open a file from it. User-invocable only.
disable-model-invocation: true
---

# Documentation index

Show the user `.claude/docs-index.md` (Read it from the primary checkout, or from the worktree
the session works in), grouped as the file groups it: product vision and roadmap, schema
architecture, infrastructure (runtime, frameworks, UI, utilities, quality, testing, CI/CD),
architecture, development workflows. Keep each entry's path and one-line purpose; add two or
three examples of which file answers a common question.

Close with how to use it: open a file with the Read tool when the task needs it. Never suggest
pasting a bare `@docs/...` path into `CLAUDE.md` or a rule: there it imports the whole file into
every session (`docs/architecture/patterns/harness-context.md` F5).
