# Skills registry

Every skill under `.claude/skills/`, one row each. These are this repository's internal skills;
the Agent Skills Sovrium **ships** to users live in `src/skills/` (ADR-035 A2) and are product,
not listed here.

- **Where a skill comes from, and when not to make one**: the placement tree and the skill
  conventions in [`docs/architecture/patterns/harness-context.md`](../docs/architecture/patterns/harness-context.md)
  §2 and §4. A procedure whose steps are mechanical is a script, and a skill that only says "run
  this" is not created.
- **The registry is held mechanically.** The `Instruction Budget` gate
  (`scripts/drift/check-instruction-budget.ts`) fails when a skill directory has no row, when a
  row names no directory, and when the **Invocation** cell disagrees with the frontmatter:
  `user only` is `disable-model-invocation: true`, `model only` is `user-invocable: false`,
  `model and user` is neither. A new skill adds its row in the same commit.
- **Shape and prose.** `repo-toolchain-architect` owns the shape of every skill (naming,
  frontmatter, size, invocation mode, supporting files) and this file; the **Prose owner** column
  says who writes each skill's content, the owner of the surface it operates on.

## Registry

| Skill | Purpose | Trigger | Invocation | Prose owner |
| --- | --- | --- | --- | --- |
| `adding-a-drift-check` | Design a new drift check: enforcing, baseline or report-only; floors on what it walked, canaries, census line; the traps that made earlier checks vacuous | adding or tightening a check under `scripts/drift/` | model and user | `repo-toolchain-architect` |
| `adding-a-tool-template` | The router's programme for a new template, named for a job and measured on its category of tools, and the re-audit of its coverage record: phases, owners, parallel lanes, exit checks, the go or no-go | a job to add as a template; a studied tool's release or a record older than 180 days; `/adding-a-tool-template <job slug> [reaudit]` | model and user | `product-specs-architect` |
| `app-preview` | Boot the operator console or a demo template locally and look at it: ports per worktree, sign-in, demo data, restarts | run, start or preview an app; `/app-preview [admin \| <slug>]` | model and user | `product-surface-pilot` |
| `auditing-src-refactors` | Audit and refactor GREEN code under `src/`: safety baseline, severity ladder, checklists, audit report | a post-implementation cleanup, a duplication, layer, Effect or security audit | model and user | `codebase-refactor-auditor` |
| `briefing-a-lane` | A complete, paste-ready lane brief: worktree line, `GATE MODE: lane`, bans, peers, commit rules, report format | a router about to delegate to a parallel lane | model and user | `repo-toolchain-architect` |
| `building-template-apps` | Build, polish or verify a demo template: the overlay to edit, the regeneration chain, the category study | template work under `src/templates/` | model and user | `product-surface-pilot` |
| `classifying-a-commit` | The commit's type, engine-area scope, product/toolchain split and stranger-readable description, checked with the changelog dry run | before a commit whose type, scope or split is unclear | model and user | `repo-toolchain-architect` |
| `contribute` | From an accepted issue to an approved plan in a worktree: doctor, the Agent brief only, the rung, the owning agent, plan mode | starting a contribution; `/contribute <issue>` | model and user | `product-specs-architect` (shape: `repo-toolchain-architect`) |
| `diagnosing-e2e-failures` | Reproduce, classify and attribute a red or flaky E2E spec before changing anything | a red spec, a red `@regression`, a flake | model and user | `spec-implementer` |
| `docs` | Show the documentation index (`.claude/docs-index.md`) and how to open a file from it; replaced the `/docs` command | `/docs` | user only | `repo-toolchain-architect` |
| `filing-an-issue` | File an issue with the maintainer's rights, or add a later fact to one (a contributor uses the GitHub form): the go, security fork, public or not, dedupe hits, axes, Agent brief, scrub, the `issues:file` dry run | about to file; "seen again at vX.Y.Z" | model and user | `repo-toolchain-architect` |
| `fixing-progress-warnings` | Clear `bun run progress --strict` by creating what is missing, never by editing the validator | `progress --strict` red, `SPEC-WARNINGS.md` entries | model and user | `product-specs-architect` |
| `framework-docs` | The official `llms.txt` reference for the core frameworks | an API question about Bun, Effect, Hono, Better Auth, Drizzle, React, TanStack, Base UI | model and user | `repo-toolchain-architect` |
| `impeccable` | Vendored design reader (critique, audit, detect); refreshed only by its recipe, never hand-edited | `/impeccable <verb>`, within `product-surface-pilot`'s standing policy | model and user | upstream (vendored); refresh: `repo-toolchain-architect` |
| `integrate-lanes` | The router's end-of-programme merge over `bun run integrate:lanes`: one merge at a time, ONE quality run, the sweeps | merging parallel lanes back | model and user | `repo-toolchain-architect` |
| `open-pr` | A contributor's branch becomes a pull request: lane gates, sign-offs, body from the template, the question, the push to their fork | `/open-pr`, typed by the person | user only | `product-specs-architect` (shape: `repo-toolchain-architect`) |
| `processing-video-reviews` | Turn a recorded `reviews/<date>/review.md` into verified, routed work | handed a review findings table | model and user | `product-surface-pilot` |
| `reading-ci-logs` | Find a CI run by sha, read its failing logs, return the excerpt and a verdict (code, flake, host fault); runs forked | a red, stuck or unknown CI run | model and user | `repo-toolchain-architect` |
| `recovering-a-release` | A release that went wrong after the `release:` push, and the post-publish verification | a red release run, a stranded tag, `release.yml` red | model and user | `release-manager` |
| `regenerating-snapshots` | Mint or accept E2E snapshot baselines: dispatch the Linux regenerator on a pushed branch, read its run, review every changed baseline | the maintainer asks for baselines; `/regenerating-snapshots <branch> [spec]` | user only | `repo-toolchain-architect` |
| `regression-test-generator` | Generate, check or update a spec file's ONE `@regression` test from its `@spec` tests, never inventing a case | "generate the regression", a missing or outdated `test.step()`, folding a GREEN sibling back in; not new `@spec` tests (`writing-e2e-specs`) nor progress warnings (`fixing-progress-warnings`) | model and user | `product-specs-architect` |
| `reviewing-agent-configs` | Review or rewrite a `.claude/agents/*.md` against the checklist | an agent change, or a rule or skill change agents cite | model and user | `agent-maintainer` |
| `reviewing-outside-pull-requests` | A pull request from a fork, read as a diff from `main`'s checkout: intake, may CI run it, the review, the drafted verdict, the true merge of the approved commit | triaging, reviewing or landing a pull request from a fork | model and user | `repo-toolchain-architect` |
| `shadcn-design` | shadcn/ui as the design system (ADR-045): pointers to ui.shadcn.com and the customisation keys | generating, mocking or reviewing a surface | model and user | `repo-toolchain-architect` |
| `updating-dependencies` | Bump npm dependencies in a worktree: pins kept exact, upstream tags recorded, stale payloads regenerated, non-bumping commits | the maintainer asks for a bump; `/updating-dependencies <pkg>... \| all` | user only | `repo-toolchain-architect` |
| `worktree` | Standing rule R2 in practice over `bun run worktree`: new, adopt, predict-clobber, remove | about to write files; committing in a worktree; cleanup | model and user | `repo-toolchain-architect` |
| `writing-e2e-specs` | Write or extend an E2E `@spec` test: home file, GIVEN-WHEN-THEN, RED reason, hand-off | a new criterion, a pinned defect, a thin console or template spec | model and user | `product-specs-architect` |
| `writing-sovrium-docs` | Manual prose for an AI reader: intent line, operation, minimal config, flat constraints, live proof, size targets | writing or reviewing a `*.docs.md`, a `src/docs/**` article, a use case or an annotation | model and user | `product-specs-architect` (shape: `repo-toolchain-architect`) |

## Who invokes what

The authoritative map is `.claude/agents/agent-maintainer.md` ("Skill Usage Map"). Two notes that
prevent recurring confusion:

- `regression-test-generator` has exactly one invoker, `product-specs-architect`. `spec-implementer`
  describes it in its hand-off but never calls it; a descriptive mention is not an invocation.
- A `user only` skill cannot be preloaded with an agent's `skills:` (F9), and no agent starts it:
  the maintainer types it.
