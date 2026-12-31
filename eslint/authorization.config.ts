/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

/**
 * ONE permission evaluator, enforced.
 *
 * Sovrium's permission ladder (`'all'` / `'authenticated'` / role array, plus
 * the `'admin'` override) has ONE implementation, `evaluatePermission`. It
 * also answers the question the ladder does not itself answer: what an
 * UNDECLARED permission means. A hand-rolled copy of the ladder is a lint
 * error, so every call site gives the same answer.
 *
 * SCOPE — `src/**`, at `error`, and it means it. There is no per-file ratchet
 * block here (unlike `total-dispatch.config.ts`): no site in the tree is
 * exempt. If a future call site genuinely cannot use the evaluator, that is a
 * signal the evaluator's API is wrong: fix the API. Do not widen this
 * allowlist.
 */
export default [
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'sovrium/no-inline-permission-ladder': 'error',
    },
  },

  // ──────────────────────────────────────────────────────────────────────────
  // The canonical evaluator — the one place the literals may be written
  // ──────────────────────────────────────────────────────────────────────────
  // `permission-evaluation.ts` DEFINES the ladder; comparing against the rung
  // literals is its entire job. Its co-located test is exempted for the same
  // reason: a test that cannot name the rung it is pinning is not a test of the
  // rung. Both entries are exact file paths, not globs — the exemption cannot
  // drift onto a neighbouring module.
  {
    files: [
      'src/domain/models/app/auth/permission-evaluation.ts',
      'src/domain/models/app/auth/permission-evaluation.test.ts',
    ],
    rules: {
      'sovrium/no-inline-permission-ladder': 'off',
    },
  },
] satisfies Linter.Config[]
