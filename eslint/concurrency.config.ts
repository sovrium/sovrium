/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * Concurrency-width enforcement.
 *
 * Every fan-out that runs inside an Effect must state its ceiling. The hazard is
 * WIDTH against the shared database connection pool, not query count:
 * `DEFAULT_DATABASE_POOL_MAX` is 10, so a fan-out of 10 takes every connection
 * and starves each co-firing request, unrelated endpoints included.
 *
 * `Promise.all` cannot express a ceiling; `Effect.all(..., { concurrency: n })`
 * requires one. So the rule is a steering rule, not a ban on concurrency.
 *
 * SCOPE: the two layers whose fan-out this rule's DETECTOR can actually see —
 * which is NOT the same set as "the layers that own pooled database work".
 *
 * `src/presentation/**` is excluded for its RESOURCE. Presentation API routes
 * are composition roots that run Effect programs against the live pool, and the
 * detector follows them (the hop is transitive, and `runnerModules` resolves a
 * runner reached through an imported binding). But the unbounded fan-outs left
 * there are `StorageService` calls (`record-attachment-cleanup.ts`,
 * `record-update-handler.ts`, `buckets/signed-urls.ts`,
 * `forms/file-upload-handler.ts`). This rule's message says that each element
 * "runs its own Effect against the shared connection pool" and that
 * `DEFAULT_DATABASE_POOL_MAX is 10`: false at those sites, and its
 * prescription, cap at 2, is wrong advice for a 100-file signed-URL batch.
 * Widening the glob would buy suppressions whose written reason is "the rule is
 * mistaken about the resource" (ADR-019).
 *
 * Making the detector tell the two apart needs to know which Layer a program is
 * provided — `StorageServiceLive` vs `DatabaseLive` — which is a hand-kept name
 * list (the artifact that rots) and undecidable anyway once the Layer is a
 * variable, a composition, or a re-export. A storage-width rule may well be
 * worth having; it is a DIFFERENT rule, with a different saturation number and
 * a failure of its own, and it does not belong here.
 *
 * PAGE READS are held elsewhere: `Page Read Width Census`
 * (`scripts/drift/check-page-read-width-census.ts`) holds every read of the page
 * reader in the request's one width, at the leaf, where this detector cannot see a
 * width. The argument above concerns the storage fan-outs only.
 *
 * `*.test.ts` is excluded because a test's fan-out runs against a fixture, not
 * production capacity.
 *
 * THE AUTHORITATIVE RATIONALE IS THE PATTERN DOC, NOT THIS COMMENT:
 * `docs/architecture/patterns/bounded-database-fan-out.md` — its "Why
 * presentation is excluded, and what that costs" section holds the
 * measurements, plus the decision criteria for choosing a width and the reason
 * an `Effect.timeout` is NOT a substitute. Keep the long form THERE. A second
 * copy here would drift from it.
 */
export default [
  {
    files: ['src/infrastructure/database/**/*.ts', 'src/application/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.spec.ts'],
    rules: {
      // `boundaries` closes the repository blind spot: everything under
      // `infrastructure/database/repositories/**` reaches Effect through the
      // repository-scoped `wrap` helper (`sql/db-effect.ts`: `makeDbWrap` →
      // `dbEffect` → `Effect.tryPromise`), NOT through a literal `Effect.*` call, so
      // a syntactic match on `Effect.*` alone cannot see it. Those sites are the
      // same hazard — a `wrap(async () => Promise.all(...))` holds pool connections
      // the same way.
      //
      // The admin-search index rebuild, the GDPR catalog probe and the AI embedding
      // insert each state a width (`SHARED_POOL_FANOUT_CONCURRENCY`).
      //
      // `runners` arms the Effect -> Promise mode and `runnerModules` arms the
      // imported-specifier shape. Presence of each key is what enables it, so naming
      // them here (rather than leaving the keys off) keeps both LIVE and
      // regression-guarded on this glob instead of shipping as dead code that only
      // wakes up if someone later widens the files list.
      //
      // `runnerModules` holds MODULE PREFIXES, never function names. A binding
      // imported from one — statically or via `await import` — is treated as a
      // runner because of where it comes from, so the option keeps working as
      // the use-case surface grows. `@/application/use-cases/` is the area whose
      // exports call `Effect.runPromise` on the caller's behalf; adding a prefix
      // here is a claim about a whole tree, so measure before adding one.
      'sovrium/no-unbounded-promise-fanout': [
        'error',
        {
          boundaries: ['wrap', 'dbEffect'],
          runners: [
            'runTableProgram',
            'runUserAccessProgram',
            'runEffect',
            'runRequestEffect',
            'runEffectInTx',
            'runProgramAsToolResult',
            'runRequest',
          ],
          runnerModules: ['@/application/use-cases/'],
        },
      ],
    },
  },
] satisfies Linter.Config[]
