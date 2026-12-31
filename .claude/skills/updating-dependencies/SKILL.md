---
name: updating-dependencies
description: Use when the maintainer asks to update, bump or refresh npm dependencies - one package, a family, or a general `bun update` - including the five whose upstream source is recorded (effect, better-auth, drizzle, hono, bun). Plans the bump, runs it in a worktree, records the new upstream tag, regenerates what a dependency change leaves stale, and lands it in non-bumping commits. User-invocable only.
argument-hint: '[<package>... | all]'
disable-model-invocation: true
---

# Updating dependencies

The per-package traps are `docs/infrastructure/dependency-bump-checklist.md`: read its section for
every package you bump (the recorded five, `typescript`, `pg`, `@types/markdown-it`, drizzle,
`@tanstack/react-table`) before running anything. This skill is the order of work and the
decisions around it.

## 1. Plan

- **Scope**: `$ARGUMENTS`, or the request. For `all`, list what would move first
  (`bun outdated`) and show the maintainer the majors before touching them: a major is its own
  change-set, never part of a sweep.
- **Held packages** stay held: the checklist names them and why (`@types/markdown-it` at
  `14.1.2`, and any package whose section says "HELD").
- **Exact pins stay exact.** The Core Stack table in `CLAUDE.md` and `docs/architecture/claude-md/core-stack.md`
  say which are exact (Effect, Better Auth, Drizzle with drizzle-kit in lockstep, TanStack Query,
  the lazy-only UI libraries).
- **Peers**: a dependency change regenerates assets other lanes also regenerate. Say in the
  plan which payloads will move, so the router can sequence the merge.

## 2. Bump, in a worktree

1. `bun update <pkg>` (or edit `package.json`, then `bun install`). Then **diff `package.json`
   whole**: `bun update` has silently turned an exact pin into a caret range (`effect` became
   `^4.0.0` once). Restore every pin it loosened.
2. **One of the recorded five** (effect, better-auth, drizzle-orm, hono, bun; `@types/bun` is tied to
   bun): `bun run vendor:fetch --update-pins` records the new version and the commit its tag names in
   `scripts/baselines/vendored-snapshots.json`, in the bump's commit. For bun it also rewrites
   `licenses/MIT-bun-runtime.txt`, Bun's own notice word for word: read its diff before committing.
   To read what changed upstream, `bun run vendor:fetch --only <name>`.
3. **Regenerate what goes stale**: the licence payloads (`bun run build:licenses`, and
   `bun run build:desktop-notices` when the desktop shell's dependencies moved), the runtime
   assets when an island dependency moved (the checklist's opening note), a dependency that ships
   no licence file needs a supplement (`docs/architecture/claude-md/how-to-change.md` §11).
4. **Docs follow the versions**: each bumped library's `docs/infrastructure/**` header and its
   `CLAUDE.md` Core Stack row (`Doc Version Header Drift` holds both).
5. **A behaviour change in a minor or patch** (Effect has changed JSON Schema emission in a
   patch) is the maintainer's ruling to keep or pin back: show the failing test and the diff, never
   update the test silently.

## 3. Check

`bun run gates:lane --base <base>` in lane mode; in solo mode `bun run quality --wait`, and
`bun run progress` when a schema or the JSON Schema output moved. A red `Vendored Snapshot Drift`,
`Third-Party License Drift`, `Generated Assets Drift` or `Doc Version Header Drift` names the step
above that was skipped.

**An advisory that seems to have no fix**: run `bun pm why <package>`, then `bun pm why` on its
parent. Two copies of the parent mean a stale range in another dependency keeps an old stack beside
the current one. Update that dependency, and the vulnerable package leaves the lockfile; then check
that the tool you updated still works.

## 4. Commit

Never `feat:` or `fix:`. One `chore(deps): bump <pkg> to <x.y.z>` commit with `package.json`,
`bun.lock` and the recorded upstream tag; the regenerated payloads under `src/` in
their own `chore(assets):` commit, so no commit mixes a product path with a toolchain one; the
doc headers in a `docs:` commit or with the bump. After a merge to `main`, the primary checkout
needs `bun install --frozen-lockfile`: say so in the report.

## Report

Each package from → to, the pins checked, the upstream tags recorded, the payloads regenerated, the gate result, the commits, and anything held back with the reason.
