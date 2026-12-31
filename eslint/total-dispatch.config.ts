/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

// No `tsconfigRootDir`, matching functional.config.ts (see its note: an
// absolute directory in the config defeats the CI ESLint cache).

/**
 * Guardrails against NON-TOTAL DISPATCH.
 *
 * Prevents one category that produced six defects — a mapping over a type the compiler was never
 * asked to check exhaustively, where the silent default arm was wrong. Full
 * write-up, evidence, and the `as const satisfies Record<K, V>` house idiom:
 * `docs/architecture/patterns/total-dispatch-and-error-classification.md`.
 *
 * Two mechanical guards live here. A third — "if/else chain over a discriminated
 * union with a silent fall-through" — is deliberately NOT implemented; see the
 * pattern doc's "What is not mechanically enforced" section for why detecting it
 * would need dataflow analysis and would be too noisy to ship.
 */
export default [
  // ──────────────────────────────────────────────────────────────────────────
  // 1. Error classification must not read prose (syntactic, no type info)
  // ──────────────────────────────────────────────────────────────────────────
  // Scoped to `src/presentation/**` because that is where a misclassification
  // becomes an HTTP status that a caller and a monitoring system both believe.
  {
    files: ['src/presentation/**/*.{ts,tsx}'],
    rules: {
      'sovrium/no-error-classification-by-prose': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // 1b. RATCHET EXEMPTION — remove when the error taxonomy is split
  // ──────────────────────────────────────────────────────────────────────────
  // These two files hold FIVE known prose classifications. They are exempted
  // rather than "fixed", because fixing them in isolation makes production
  // WORSE, not better:
  //
  //   api/routes/tables/utils.ts:92    errorString.includes('SessionContextError')
  //   api/routes/tables/utils.ts:134   error.name === 'ForbiddenError'
  //   api/routes/tables/utils.ts:152   errorMessage.includes('not found')
  //   api/routes/tables/utils.ts:165   errorMessage.includes('is not deleted')
  //   api/routes/tables/error-handlers.ts:48  errorMessage === 'Record is not deleted'
  //
  // `SessionContextError` is OVERLOADED: application code constructs it to mean
  // "absent" or "forbidden", while `wrapDatabaseError` constructs it to wrap a
  // driver failure. Deleting the prose fallback today converts the semantic half
  // into 500s while ~41 infrastructure-wrap sites are still untyped. The branches
  // are safe BY CONSTRUCTION only because `isDriverOriginatedFailure` short-circuits
  // above them — see the long comment on `handleBatchRestoreError`.
  //
  // The `utils.ts` fallback is additionally UNSPECCED: breaking the matched string
  // leaves the suite green (17/17 on `update-record.spec.ts`, including four
  // S1 -> 404 tests), because those denials are caught by earlier guards and never
  // reach that branch. So this rule, not a test, is what holds the line here.
  //
  // REMOVAL CONDITION: when the `SessionContextError` -> `DatabaseError` +
  // `NotFoundError` split merges (it gives
  // these branches the `_tag`s they should be matching), delete this block and
  // let the rule run.
  //
  // This is a fixed two-file allowlist, NOT a weakening: every other file in
  // `src/presentation/**` — and every new file — is still an error.
  {
    files: [
      // `utils` is a banned directory name, hence `error-helpers.ts`.
      'src/presentation/api/tables/error-helpers.ts',
      'src/presentation/api/tables/error-handlers.ts',
    ],
    rules: {
      'sovrium/no-error-classification-by-prose': 'off',
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // 1c. Driver-error classification belongs to ONE module (syntactic)
  // ──────────────────────────────────────────────────────────────────────────
  // What it prevents, seen once:
  // `crud-write.ts` hand-rolled its own catch ladder over `error.detail` /
  // `error.constraint` and never consulted `classifyDriverFailure`, so it
  // recognised foreign keys and silently dropped CHECK, NOT NULL and uniqueness
  // — a rejected write answered with a generic `DatabaseError` naming only the
  // table. This rule is what stops the NEXT
  // write path re-deriving the same ladder.
  //
  // Scoped to ALL of `src/**` rather than the write paths alone, because the
  // vocabulary it bans has no legitimate use anywhere else either, and because
  // scoping to today's write paths would leave tomorrow's uncovered — which is
  // precisely how a second ladder survives.
  //
  // Test files are exempt on purpose: constructing a fake `PostgresError` /
  // `SQLiteError` fixture is how the classifier itself is tested, and a rule
  // that forbade it would be silenced rather than obeyed.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    rules: {
      'sovrium/no-hand-rolled-driver-classification': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // 1d. ALLOWLIST — the classifier's own home, plus two sites
  // ──────────────────────────────────────────────────────────────────────────
  // Listed individually, with what each one does and why.
  //
  //   domain/errors/driver-failure.ts
  //       THE classifier. It is definitionally the one place that reads the
  //       driver's vocabulary; every other file reaches these facts through the
  //       typed `DriverFailure` it returns. Permanent.
  //
  //   application/use-cases/seed/seed-write-failure.ts
  //       Delegates the CLASSIFICATION decision to `findConstraintViolation`, but
  //       re-implements the cause-chain walk and the driver-node test to extract
  //       the driver's own SENTENCE for the operator. Its header argues the
  //       disclosure case for that (the reader is the operator seeding their own
  //       file, not an untrusted client) and it is sound. The duplication exists
  //       only because `collectCauseChain` and the per-dialect `isDriverError`
  //       test are not exported from `driver-failure.ts`. A new dialect's
  //       markers go in both files.
  //
  //   infrastructure/audit-log/drizzle-store.ts  (`isMissingTableError`)
  //       Reads `error.cause.errno === '42P01'` to skip the benign "audit_log does not
  //       exist yet" boot case. NOT routable through the classifier as it stands:
  //       `42P01` is an operator-class code, and `classifyDriverFailure` answers
  //       `{ origin: 'operator' }` for it without saying WHICH operator fault — so
  //       converting would lose the distinction the function exists to make.
  {
    files: [
      'src/domain/errors/driver-failure.ts',
      'src/application/use-cases/seed/seed-write-failure.ts',
      'src/infrastructure/audit-log/drizzle-store.ts',
    ],
    rules: {
      'sovrium/no-hand-rolled-driver-classification': 'off',
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // 2. Total dispatch over unions (type-aware)
  // ──────────────────────────────────────────────────────────────────────────
  // `switch-exhaustiveness-check` with `considerDefaultExhaustiveForUnions: false`
  // is exactly the guard this category needs: a `switch` over a union must
  // ENUMERATE its members even when a `default` clause is present. A `default`
  // that silently absorbs unlisted members IS the defect — it is what let ~20 of
  // 49 field types fall through to a text box, and what let an unhandled
  // `ValidationError` kind ship as 404.
  //
  // COST: this reuses the SAME bounded program as functional.config.ts
  // (`tsconfig.eslint-typed.json`) over the same file surface, so it adds no new
  // TypeScript program materialization. The `files`/`ignores` globs and the
  // `project` path MUST stay in lockstep with functional.config.ts — a file
  // matched here but absent from that program is reported as "not found by the
  // project". See that config's header for the OOM history behind the pinning.
  {
    files: ['src/**/*.{ts,tsx}', '*.config.ts'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.eslint-typed.json',
      },
    },
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        {
          // A `default` does NOT excuse an unenumerated union member. This is the
          // whole point of the rule for this category.
          considerDefaultExhaustiveForUnions: false,
          // Non-union discriminants (plain string/number) legitimately need a
          // default and are not what this guard is about.
          requireDefaultForNonUnion: false,
          allowDefaultCaseForExhaustiveSwitch: true,
        },
      ],
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // 2b. RATCHET EXEMPTION — six non-total switches
  // ──────────────────────────────────────────────────────────────────────────
  // Each one's `default` arm is acceptable, but a new union member reaches it
  // without anybody deciding. They are listed individually, with what is
  // unmatched.
  //
  //   application/use-cases/automations/action-handlers/file/extract.ts:137
  //       unmatched: "unknown"
  //   domain/models/app/forms/forms-validation.ts:452
  //       unmatched: undefined  (discriminant is `T | undefined`)
  //   presentation/api/server/bootstrap-routes.ts
  //       unmatched: "AuthDatabaseError" | "BootstrapTokenDatabaseError"
  //       -> an error-_tag switch whose default answers two DB error kinds with
  //          a generic 500.
  //   infrastructure/storage/apply-image-transform.ts:174   unmatched: undefined
  //   presentation/islands/crud-form-island/submit-pipeline.ts:118
  //       unmatched: "automation"
  //   presentation/islands/kanban/footer-formatters.tsx:50  unmatched: undefined
  //
  // To drain a row, enumerate the missing member or narrow the discriminant.
  //
  // Every OTHER switch in `src/` — and every new one — is checked.
  {
    files: [
      'src/application/use-cases/automations/action-handlers/file/extract.ts',
      'src/domain/models/app/forms/forms-validation.ts',
      'src/presentation/api/server/bootstrap-routes.ts',
      'src/infrastructure/storage/apply-image-transform.ts',
      'src/presentation/islands/crud-form-island/submit-pipeline.ts',
      'src/presentation/islands/kanban/footer-formatters.tsx',
    ],
    rules: {
      '@typescript-eslint/switch-exhaustiveness-check': 'off',
    },
  },
] satisfies Linter.Config[]
