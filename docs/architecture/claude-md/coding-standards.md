# Coding standards — detail

> The long form of the root AGENTS.md section Coding Standards.
>
> Moved verbatim out of the root `CLAUDE.md` on 2026-09-26, which keeps only the summary and the standing rules; this is the detail, read on demand. Where the two disagree, the code and the gates win over both.

## Coding Standards (Critical Rules)

### Code Formatting (`bun fmt` — `.prettierrc.json`)

The formatter is `bun fmt` ([ADR-049](../decisions/049-bun-fmt-formatter.md)). It reads `.prettierrc.json` and `.prettierignore`, which stay the only formatter config. `bun run format` rewrites the tree and `bun run format:check` is the gate. A script that writes a formatted file calls `formatText` from `scripts/lib/format.ts`; it never imports Prettier. Prettier remains a runtime dependency of the binary only, for the HTML `sovrium build` writes ([`prettier.md`](../../infrastructure/quality/prettier.md)).

### Copyright Headers (REQUIRED for all .ts/.tsx files)

- **All source files** (src/, scripts/, specs/) MUST include copyright header
- **When creating new files**: Run `bun run license` after creating files to add headers
- **For agents**: ALWAYS run `bun run license` after creating new .ts/.tsx files

### Module System

- **Always ES Modules** (NOT CommonJS)
- **Omit file extensions** in imports (extensionless)
- **Use path aliases** for components (`@/components/ui/button`)

### Functional Rules and Lint Directives (scoped by layer)

- **Domain and application** run every `functional/*` rule (`no-throw-statements`, `no-let`, `immutable-data`, `prefer-immutable-types`, `no-loop-statements`, `no-expression-statements`). Write pure transformations there; an `eslint-disable` for a functional rule in those layers needs a real reason.
- **The imperative zones run none of them**: `src/infrastructure/**`, `src/cli/**`, `src/presentation/api/**`, `src/presentation/islands/**` and `src/index.ts` (`IMPERATIVE_ZONES` in `eslint/infrastructure.config.ts`). Write the plain loop, the `let` counter, the `throw` inside a library hook — never a `reduce<Promise<…>>` standing in for a sequential `for`, never `[...acc, x]` accumulation in a loop (O(n²)); `Effect.forEach` is sequential by default and collects in order.
- **The array-mutation selectors still apply everywhere** (`push`, `splice`, `sort` … via `no-restricted-syntax`), so a mutable accumulator is spelled `Effect.forEach`/`map`/`flatMap`, not `push`.
- **Every `eslint-disable` carries `-- <reason>`** (`@eslint-community/eslint-comments/require-description`), and an unused one is a lint **error** (`reportUnusedDisableDirectives: 'error'`). Pre-existing undescribed directives are baselined in `eslint-suppressions.json` and drain.
- Full table: `docs/architecture/functional-programming.md` → Scope by Layer.

### UI Components

- **Location**: `src/presentation/render/` (SSR tree) and `src/presentation/design/` (class recipes both trees share)
- **Props, by kind of component** (reworded 2026-10-29; the old blanket rule "props extend native HTML element props" matched 0 of the 12 exported `*Props` interfaces in `render/` and `design/`, F-P8):
  - **Config-driven renderers** (`render/`, the island for a component type): the props ARE the component type's config, decoded once at dispatch against its schema (`component-types/data/<c>/schema.ts`), and typed with that decoded type — never `HTMLAttributes`, which would advertise attributes the config cannot carry. The decode-once dispatch lands (ADR-056); until then the props bag is untyped and the casts are its symptom, not the pattern.
  - **`design/` primitives** that wrap ONE HTML element (a button, an input, a badge): extend that element's native props (`ComponentProps<'button'>`) so callers keep `aria-*`, `data-*` and event handlers, and export both the component and its props interface.
- **Styling**: Plain Tailwind CSS classes

### Decoded config props

A renderer reads an option by its decoded type (`Schema.Schema.Type<typeof X>`) or narrows it with a guard, never through `x as Record<string, unknown>`, which throws the type away and reads keys by string, so an option renamed in the schema keeps rendering its old key in silence. Held by `sovrium/no-record-cast-in-render` over `src/presentation/render/**` (existing sites are in a baseline that only shrinks). A NEW renderer never adds a cast.

### Test File Naming Convention (CRITICAL - Pattern-Based)

- **Unit Tests**: `*.test.ts` (co-located in `src/` and `scripts/`)
- **E2E Tests**: `*.spec.ts` (in `specs/` directory)
- **Why pattern-based**: Bun test runner uses filename patterns (`bun test .test.ts .test.tsx`) to filter test files
- **Enforcement**: ESLint prevents wrong test runner imports (Playwright in unit tests, Bun Test in E2E tests)
- **See**: `docs/architecture/testing-strategy/06-test-file-naming-convention.md` for enforcement details

### Unit Test Scope (Testing Trophy - ADR-010)

Sovrium follows the Testing Trophy strategy: only write unit tests where they provide unique value that E2E specs cannot reach.

| Scenario                                  | Write Unit Test? | Why                                         |
| ----------------------------------------- | ---------------- | ------------------------------------------- |
| Domain schema/model validation            | **YES**          | Pure functions, edge cases E2E cannot reach |
| Scripts/tooling logic                     | **YES**          | Zero E2E coverage exists                    |
| Infrastructure utilities (pure functions) | **YES**          | Pure functions, no E2E coverage             |
| Presentation components                   | **NO**           | E2E specs cover via ARIA + visual snapshots |
| Application use-cases                     | **NO**           | E2E specs validate end-to-end               |

- **Test-file presence enforcement**: Every `src/domain` source file must have a co-located `*.test.ts` (presence invariant, not a line-coverage threshold); application/infrastructure/presentation layers disabled
- **A present test must assert behaviour — presence alone is not enough.** A file that only states the module exists satisfies the presence gate and verifies nothing, so `sovrium/no-vacuous-assertion` (with `unitTestShapes`) fails these in `src/**/*.test.ts(x)`:
  - ❌ `expect(UserSchema).toBeDefined()` / `toBeTruthy()` on an import — ✅ decode a valid and an invalid input and assert both outcomes
  - ❌ `expect(typeof parseConfig).toBe('function')` — ✅ call it and assert the result for a known input
  - ❌ `expect(EmailActionSchema).toBe(EmailSendActionSchema)` (an alias) — ✅ decode through it
  - ❌ `expect(x).toBe(x)`, or a `test(...)` with no `expect`/`assert*`/`throw` — ✅ the assertion the title promises
  - Existing offenders are baselined in `eslint-suppressions.json` and drain; a NEW one fails `bun run lint`. Contract and the shapes deliberately NOT flagged: `.claude/rules/quality-gates.md` (ESLint section)
- **No wall-clock bound under one second.** A unit test never asserts that work finished in under 1,000 ms of wall time: it asserts the deterministic outcome (a refusal before the work, a count), a `TestClock` for a sleep that must not happen, or a separation budget at 1,000 ms when only time can tell a complexity class apart. Held by `Unit Wall-Clock Bounds` (shrink-only baseline); convention: `docs/architecture/testing-strategy/22-wall-clock-assertions.md`
- **See**: `docs/architecture/decisions/010-testing-trophy-strategy.md` for full rationale

### Unit Test Mocking (CRITICAL - Avoid mock.module())

- **❌ NEVER use `mock.module()` for application modules** - Causes process-global cache contamination
- **✅ USE dependency injection pattern** - Pass mocks as function parameters
- **ONE exception**: the `@/infrastructure/database` barrel, and only through `mockDatabaseBarrel(overrides)` (`src/infrastructure/database/drizzle/mock-database-barrel.ts`), which installs `{ ...real, ...overrides }` and restores the genuine surface — snapshotted from the deep modules — in `afterAll`. A hand-rolled barrel mock leaks: Bun patches the barrel in place and writes re-exported bindings through to their source
- **Enforced** since 2026-10-06 by `sovrium/no-mock-module-for-app-modules` in `src/**/*.test.ts(x)`: `@/…`, relative, `src/…` and non-literal specifiers fail; the barrel passes by its EXACT specifier only and only inside the helper's own file (narrowed 2026-10-30), so a path beneath it, or a literal barrel mock in any test, fails too
- **Why**: `mock.module()` contaminates Bun's module cache for ALL test files (even after `mock.restore()`)
- **Impact**: 24 CI failures on Linux (tests passed locally on macOS due to file iteration differences)
- **See**: `docs/infrastructure/testing/bun-test.md#-critical-mockmodule-process-global-contamination` for full details

### Snapshot Testing (E2E Tests) — live, behind the `SOVRIUM_SNAPSHOTS=1` gate

A `toHaveScreenshot` or `toMatchAriaSnapshot` goes only in a surface's gated baselines file, whose describe calls `requireSnapshotGate()` (`specs/fixtures/snapshots.ts`); without the env those tests skip. Baselines are minted only by the Linux regenerator (`update-snapshots.yml`, dispatched by the release-manager), never on macOS, and CI asserts them once a `-linux` baseline is tracked. Everywhere else, structural checks are locator assertions.
Authoring rules and the verification commands (and why the naive grep over-counts): `.claude/rules/e2e-snapshots.md` (loads when working under `specs/` or `playwright.config.ts`). Machinery: `docs/architecture/testing-strategy/19-per-platform-snapshots.md`.

### test.step Pattern (@regression Tests)

- **Mandatory for @regression tests**: Wrap workflow scenarios in descriptive `test.step()` calls
- **Optional for @spec tests**: Recommended for complex tests (50+ lines) to enhance reporting
- **Benefits**: Better CI logs, improved debugging, self-documenting test flows, enhanced HTML reports
- **See**: `docs/architecture/testing-strategy/14-using-test-steps-for-readability.md` for comprehensive guide with architectural rationale, patterns, and adoption metrics

### Concurrent Agent Safety (CRITICAL - All Agents)

Multiple Claude Code agents may run concurrently on the same codebase with uncommitted changes. Violating these rules causes data loss for other agents.

> **Prefer the structural fix**: rule **R2** of the _Agent Routing & Worktree Isolation_ standing rule above requires a dedicated worktree for any task that writes files, which satisfies all four rules below by construction. The rules below remain binding whenever work does touch the primary checkout.

1. **NEVER use `git stash`** — Stashing captures ALL uncommitted changes in the working tree, including changes made by other concurrent agents. This silently destroys their in-progress work.
2. **Only commit files YOU changed** — When committing, explicitly `git add <file1> <file2> ...` listing only the specific files you created or modified. **NEVER use `git add -A`, `git add .`, or `git add --all`** — these stage changes from other concurrent agents.
3. **Run quality checks on specific files when possible** — When running quality/test commands, prefer targeting only the files you modified. Broad quality checks may fail due to other agents' in-progress (incomplete) work.
4. **Leave everything else untouched** — Do not modify, stage, stash, reset, checkout, or clean any files that were not part of your current task. Treat ALL pre-existing uncommitted changes as belonging to another agent. Do not run `git checkout -- .`, `git restore .`, `git clean -f`, or `git reset --hard` on unrelated files.
