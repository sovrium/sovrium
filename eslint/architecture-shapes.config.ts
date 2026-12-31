/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shapes to refuse in `src/` (the architecture audit's rules, ADR-072): seven
 * `sovrium/*` rules, each the gate of one row of the table in
 * `docs/architecture/layout.md` § Shapes to refuse.
 *
 * - `sovrium/no-email-regex` — an address is checked or found through the
 *   kernel (`docs/architecture/patterns/kernel-parsers.md`). Zero baseline:
 *   the allowances below are by FILE, each with its reason.
 * - `sovrium/no-domain-clock` — the domain never reads the clock
 *   (`docs/architecture/patterns/domain-clock.md`). ZERO baseline: no
 *   suppression may be added.
 * - `sovrium/no-record-cast-in-render` — a renderer reads its decoded config
 *   by type (`docs/architecture/claude-md/coding-standards.md`). Frozen: the
 *   baseline only shrinks.
 * - `sovrium/no-inline-dialect-branch` — a repository or a `table-queries/`
 *   builder asks `DialectSqlStrategy`
 *   (`docs/architecture/patterns/database-access-strategy.md`). ZERO baseline
 *   on `repositories/`: no suppression may be added there. FROZEN on
 *   `table-queries/`: drain only.
 * - `sovrium/no-ambient-env` — application, domain, route and renderer code
 *   reads the environment through `ProcessEnv` / `ServerEnv` or a parameter
 *   (`docs/architecture/claude-md/how-to-change.md` §8). ZERO baseline: no
 *   suppression may be added. Request code that holds only the Hono context
 *   reads `requestEnv(c)`.
 * - `sovrium/no-repository-in-route` — a route calls one use-case and never puts a
 *   repository tag to work (`docs/architecture/patterns/use-case-conventions.md` § Thin
 *   routes). ZERO baseline: no suppression may be added.
 * - `sovrium/prefer-kernel-parse` — untrusted JSON and URLs are parsed by the
 *   kernel, never a hand-rolled `try { JSON.parse }` / `try { new URL }`
 *   (`docs/architecture/patterns/kernel-parsers.md`). FROZEN: the baseline
 *   only shrinks; the allowances are the parser modules themselves, by FILE.
 *
 * A frozen rule's existing sites are in `eslint-suppressions.json` (generated
 * with `eslint . --suppress-rule`, never by hand), which only shrinks: a new
 * site fails, and `bun run lint:prune-suppressions` banks a drained one.
 * Tests are out of scope: a unit test may build any shape it asserts on.
 *
 * The island read-`fetch` rule is another row of that table; it lives beside its sibling
 * `planned-query-only` in `eslint/write-refresh.config.ts`.
 *
 * NO `plugins` KEY — see `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

const TESTS = ['**/*.test.ts', '**/*.test.tsx']

export default [
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      ...TESTS,
      // The kernel itself: the one validator pattern (`EMAIL_PATTERN`, length-capped by
      // `isValidEmail`) and the display-name grammar `isSingleMailbox` reads.
      'src/domain/kernel/sanitize/email-validation.ts',
      // The kernel's one bounded finder (`findEmailAddresses`) and its domain-dot test.
      'src/domain/kernel/sanitize/email-redaction.ts',
      // `EMAIL_SHAPE`: an anchored `mailto:` hint kept local so the data-table island
      // does not pull the kernel module into its eager payload (router ruling, Island
      // Payload Budget). It decides only whether a cell draws a link, never validity.
      'src/presentation/islands/data-table/cells/typed-value-cells.tsx',
      // `USER_PATTERN` (a seed file's `@user:<address>` reference).
      'src/domain/models/seed/references.ts',
    ],
    rules: { 'sovrium/no-email-regex': 'error' },
  },
  {
    files: ['src/domain/**/*.ts', 'src/domain/**/*.tsx'],
    // The one module whose job is to read the clock (`serverNow(env)`).
    ignores: [...TESTS, 'src/domain/models/process-env/dev-clock.ts'],
    rules: { 'sovrium/no-domain-clock': 'error' },
  },
  {
    files: ['src/presentation/render/**/*.ts', 'src/presentation/render/**/*.tsx'],
    ignores: TESTS,
    rules: { 'sovrium/no-record-cast-in-render': 'error' },
  },
  {
    // `repositories/` holds a ZERO baseline; `table-queries/` (the SQL builders behind the
    // table read and write paths) joined FROZEN at the E5 close, its sites in the suppressions.
    files: [
      'src/infrastructure/database/repositories/**/*.ts',
      'src/infrastructure/database/table-queries/**/*.ts',
    ],
    ignores: TESTS,
    rules: { 'sovrium/no-inline-dialect-branch': 'error' },
  },
  {
    files: [
      'src/application/**/*.ts',
      'src/domain/**/*.ts',
      'src/presentation/api/**/*.ts',
      'src/presentation/render/**/*.ts',
      'src/presentation/render/**/*.tsx',
    ],
    ignores: [
      ...TESTS,
      // The two env services ARE the seam: `ProcessEnv`'s `defaultValue` is the live
      // environment, and `ServerEnv` decodes it on every read. Everything else yields them.
      'src/application/ports/services/process-env.ts',
      'src/application/ports/services/server-env.ts',
    ],
    rules: { 'sovrium/no-ambient-env': 'error' },
  },
  {
    files: ['src/presentation/api/**/*.ts'],
    ignores: TESTS,
    rules: { 'sovrium/no-repository-in-route': 'error' },
  },
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: [
      ...TESTS,
      // The kernel parsers themselves: the one `try { JSON.parse }` and the one
      // `try { new URL }` every other site calls (kernel-parsers.md § Enforcement).
      // A NAMED list, never a topic glob: the rest of `kernel/url/` is held like
      // any other file, its sites frozen in `eslint-suppressions.json`.
      'src/domain/kernel/format/json-text.ts',
      'src/domain/kernel/url/parse-url.ts',
    ],
    rules: { 'sovrium/prefer-kernel-parse': 'error' },
  },
] satisfies Linter.Config[]
