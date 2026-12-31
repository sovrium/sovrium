# Writing E2E specs

> Generated from [`.claude/skills/writing-e2e-specs/SKILL.md`](../../../.claude/skills/writing-e2e-specs/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: You write or extend an E2E test under `specs/`: a new criterion, or a pinned defect.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

How to turn an acceptance criterion into a `@spec` test that `spec-implementer` can make GREEN
without guessing. The binding lines live in the `product-specs-architect` prompt; this playbook
restates them as checks at the step where they apply. Detail, one level down:

| File                                                                         | Read it when                                                                  |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`references/templates.md`](../../../.claude/skills/writing-e2e-specs/references/templates.md)                         | writing a test or a new file: the shapes, the fixture table, the hand-off     |
| [`references/home-file-and-server-mode.md`](../../../.claude/skills/writing-e2e-specs/references/home-file-and-server-mode.md) | choosing the file, the server mode, a reboot step, the boot budget            |
| [`references/research.md`](../../../.claude/skills/writing-e2e-specs/references/research.md)                          | the criterion is new and needs the competitive research that feeds it         |
| [`references/gotchas.md`](../../../.claude/skills/writing-e2e-specs/references/gotchas.md)                             | before the first RED-proof run of a session; symptom → fix, binds nothing     |
| [`references/gotchas-page.md`](../../../.claude/skills/writing-e2e-specs/references/gotchas-page.md)                   | the spec drives a page: locators, waits, visibility, hydration, pending states |
| [`references/gotchas-data.md`](../../../.claude/skills/writing-e2e-specs/references/gotchas-data.md)                   | the spec seeds rows, switches engine, or uses automations, AI, mail or time    |

## Before the first line

Each of these is a stop, not a note. If one fails, fix it first or hand it to its owner.

1. **The criterion exists.** The user story's acceptance-criterion table carries the spec id
   (`APP-*`, `API-*`, `CLI-*`, `ADMIN-*`). No story, no spec: write the story row first.
2. **The id is free.** Take a new number from `bun run ids:next <FAMILY>` (or `--from <file>`),
   never from "my file's highest, plus one": `main` and peer branches claim numbers you cannot see.
3. **The schema exists and compiles** (schema before specs). Every key the test config uses is in
   `AppSchema` today. Never `@ts-expect-error` a config. Missing key: stop, design the schema,
   typecheck, then resume. A RED spec that only needs today's schema needs no schema change.
4. **For an app spec, the config validates** (`bun run src/cli/index.ts validate <config>`). A
   feature the app needs that AppSchema lacks takes the platform-gap path (platform user story +
   DEC here, app spec `.fixme()`); never fake the config.
5. **A data criterion** (a read, a write, a refresh, navigation): read `docs/contributing/rules/data-loading.md`
   first, and state the outcome the reader sees, never the transport that carried it.
6. **A reported defect still reproduces** on the code you are speccing against. A report against a
   pinned binary or a past capture may already be fixed: probe it before spending a spec on it.

## The procedure

### 1. Find the home file

A new scenario **extends the spec file that already exercises its surface**. In order:

1. `rg -l "<SPEC-ID prefix>" specs` — the file holding the id's siblings is home.
2. Else `rg -l "<schema key, route or CLI verb>" specs/<dir>` in the domain the code lives in.
3. Else the file the story's criterion table already cites.

Note the home file's **regression boot count now** (every `start*` boot and restart inside its
`@regression` body); the hand-off reports before → after.

A **new file** needs one of four named criteria: a gate demands it (`Spec Mirror`, `Variant
Coverage`), no home exists anywhere, a different tier (`@packaging`, or a snapshot that belongs in
a gated baselines file), or a whole-file server mode. A different role, auth mode, env toggle,
seed, empty store, restart, user story, or "the file is long" is **never** a criterion: it is a
reboot step. The table, the server-mode matrix and the boot rules are in
[`references/home-file-and-server-mode.md`](../../../.claude/skills/writing-e2e-specs/references/home-file-and-server-mode.md).

### 2. Read the criterion, then answer five questions

Write nothing until each has an answer:

- Which acceptance criterion does this test validate, by id?
- What real user behaviour does the WHEN describe?
- Would a QA engineer write this test to check the feature works?
- Is the data what a real user would enter (no `[]`, no `'foo'`, no `TODO`)?
- If it fails, does the failure tell `spec-implementer` exactly what to build?

**A new rule can contradict GREEN specs.** Before a RED spec that adds a rule or changes what a key
does, search `specs/` for that key and route (shared fixtures, refusals, pinned outputs) and update
each spec it contradicts, regression step included, in the same change: the implementer may not.

### 3. Write ONE test

Write tests **one by one**. No loop over a list, no script, no template stamped N times: write
one, re-read it against its criterion, then start the next.

Every `@spec` test:

- **Title** `'<SPEC-ID>: should <behaviour>'`, tag `{ tag: '@spec' }`, and `test.fixme(` while
  it is RED. In a regression, keep each `test.step('<ID>: …'` title on the `test.step(` line: a
  title `bun fmt` wraps onto the next line covers nothing (see gotchas).
- **Comments** `// GIVEN:`, `// WHEN:`, `// THEN:`, each on its own line. A combined
  `// WHEN / THEN:` does not count as a THEN.
- **Fixtures destructured** in the test signature (`async ({ page, startServerWithSchema }) =>`).
  A helper takes them as an object you build from the destructured names, never `(fixtures)`.
- **Authentication through the fixtures**: `signUp`, `signIn`, `createAuthenticatedUser`,
  `createAuthenticatedAdmin`/`Member`/`Viewer`/`Owner`. Never a raw `request.post('/api/auth/…')`,
  never users declared in the schema. Table in [`references/templates.md`](../../../.claude/skills/writing-e2e-specs/references/templates.md).
- **Realistic data** that drives the behaviour under test, enough of it that the assertion can
  discriminate (two rows when the criterion is about ordering, a hidden field beside a visible one).
- **Behavioural assertions**: what the user or the API caller observes, not that a `form` exists.
  A factored assertion helper is named `expect*`, or the caller reads as a test with no assertion.
- **Every absence has a positive control**: before `not.toContain`, `toHaveCount(0)` or "no mail",
  prove the stimulus happened and the channel works. An absence that passes on a 404 proves nothing.
- **Unauthorised access answers 404**, never 403 (anti-enumeration). A security criterion states
  what can never happen; it never reproduces an exploit of a released version (that takes the
  security fork first).
- **No snapshot** (`toHaveScreenshot`, `toMatchAriaSnapshot`) in a functional spec. Structural
  "did it render" uses a role or `data-testid` locator. Baselines live only in a surface's gated
  baselines file (`.claude/rules/e2e-snapshots.md`).

### 4. Cover the criterion, not just its happy path

Per feature: happy path, validation, edge cases, error handling, constraints, cross-feature
integration, and security where the feature touches a route, auth, user data or HTML rendering
(`docs/architecture/patterns/pre-launch-security-checklist.md`). One test per criterion; a
criterion needing two configs is still one test with two boots, or one test plus a reboot step.

**App specs are thinner.** A spec for the console (`specs/admin/console/`), a template
(`specs/templates/<slug>/`) or an app in its own repository proves the config's *meaning* (the
permission wiring, the right role, the combination's behaviour), one test per business rule. It
never re-asserts a platform primitive (a field round trip, vanilla RBAC 404, generic CRUD) and is
never the only coverage of a platform capability: that capability's own specs live in the platform
tree and go GREEN first.

### 5. Prove the RED reason

A `.fixme()` spec runs nothing, so nothing proves it fails for the reason you meant.

1. `E2E_RUN_FIXME=1 bun test:e2e -- <file> --grep <ID>` runs the `test.fixme` as if it were live
  . Never copy a spec file to run it. This run is the
   proof of the RED: the code gate of step 7 runs no E2E spec.
2. The flag reaches only a spec whose `test` comes from `@/specs/fixtures`. For one importing it
   from `@playwright/test`, write the test live, run it, then mark it `test.fixme`.
3. Read **which line** failed and **why**. A config refused at boot, a locator that never
   resolved, or a wrong fixture is a driving error, not RED: fix the spec.
4. A criterion that **passes** is already GREEN (common after a schema widening): write it as
   `test(`, fold its step into the regression in this commit, and hand off only the truly RED ids.
5. Write the failing line and the date beside the test, and delete `test-results/` before committing.

For a guard, prove the guard is load-bearing: break it in `src/` with a precise Edit, watch the
assertion turn red, revert with an Edit (never `git checkout`), `git status` clean.

### 6. The file's ONE regression

A spec file has exactly one `@regression` call site.

- **The regression is GREEN and you added a RED @spec**: leave the regression alone. The @spec stays
  `test.fixme`; `spec-implementer` adds its step when it turns it GREEN (fold-on-GREEN). No
  `red-rollup` split unless the user asks for one.
- **A new file, or a regression still `test.fixme`**: follow [regression-test-generator](regression-test-generator.md) on the file.
- Then the `--check` mode of [regression-test-generator](regression-test-generator.md) on the file. Past 9 boots: stop, reorder and share boots before
  committing, and say what you decided in the hand-off.

### 7. Checks

The code gate runs **once, when every spec of the change is written and committed**, never between
two specs; until then, run only the spec you are on. After a red, fix it and re-run only what was red.

- **Lane** (`GATE MODE: lane`): `bun run gates:lane`, once, at the end of the lane, in the
  background. A drift check reported UNKNOWN is not green: re-run it alone once, at the end.
- **Solo**: `bun run quality --skip-e2e --wait`, once, at the end of the change.
- **Both**, before each commit: `bun run progress --strict` exits 0 (errors and warnings;
  suggestions never gate). If it fails, follow [fixing-progress-warnings](fixing-progress-warnings.md).
- `bun run license` after creating a `.ts` file.

### 8. Hand off

The template is in [`references/templates.md`](../../../.claude/skills/writing-e2e-specs/references/templates.md): the file (EXTENDED, or NEW
with its criterion), the server mode, the RED ids, the boots before → after, the stories, the
schema paths (verified to exist), and the Manual Delta Draft when the change is user-facing (text in
the brief, landed by `spec-implementer` inside its GREEN commit; load [writing-sovrium-docs](writing-sovrium-docs.md) first).

## Commits

`test(<area>): extend <file> spec with <behaviour>` (or `add <file> spec — <criterion>` for a new
file). Stage by name. A schema change is its own `chore(<area>):` commit before the spec; never mix
`src/` and `docs/` in one commit.
