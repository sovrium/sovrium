/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'
import functionalPlugin from 'eslint-plugin-functional'
import { EFFECT_OWNED_TYPE_PATTERNS } from './effect-owned-types'

// NO `tsconfigRootDir`. typescript-eslint infers it: the directory of the
// `eslint.config.ts` on the call stack, else `process.cwd()` — the repository
// root either way, since lint runs from the root. Naming it writes the
// ABSOLUTE checkout directory into every typed file's config, and ESLint
// hashes the whole config into each cache entry's `hashOfConfig`: every CI job
// gets a fresh random workspace, so those entries would miss on every restore.
// The relative `project` below resolves against the inferred root.

// Type workaround for flat config compatibility
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const functional = functionalPlugin as any

export default [
  // Functional Programming - eslint-plugin-functional
  // Curated rules that complement existing manual FP rules
  {
    // Scope to the surface where the FP rules are ACTUALLY enforced. Downstream
    // configs disable every functional rule for tests/specs (testing.config.ts)
    // and scripts (scripts.config.ts), so matching those here only attached the
    // type-aware `parserOptions.project` to files the rules never run on — which
    // forced the typed-lint TypeScript program to span specs/ + scripts/ for zero
    // coverage benefit, and was a large slice of the cold-lint memory peak.
    //
    // By matching only the FP-active files (src production code and root config
    // files), the program is built over a
    // much smaller surface. tsconfig.eslint-typed.json's `include` MUST stay in
    // lockstep with this glob — every file matched here has to be in that program
    // or typescript-eslint reports "not found by the project".
    files: ['src/**/*.{ts,tsx}', '*.config.ts'],
    // src test files are still matched by src/** above, but testing.config.ts
    // disables all functional rules for them; keep them OUT of this typed block
    // so they don't drag the program scope back up.
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    plugins: {
      functional,
    },
    languageOptions: {
      parserOptions: {
        // Pin the type-aware-lint program to a SINGLE bounded project instead of
        // `projectService: true`. projectService re-discovers a program per linted
        // file from the nearest tsconfig; on a cold whole-repo `eslint .` that
        // materialized a whole-repo type graph and OOM-crashed the linter (~13 GB).
        // The dedicated tsconfig.eslint-typed.json has an explicit `include` scoped
        // to exactly the FP-active surface above, so the program stays bounded and
        // its include covers the root config files so
        // none are reported as "not found by the project". See that file's header.
        project: './tsconfig.eslint-typed.json',
      },
    },
    rules: {
      // Immutability - Enforce readonly types
      'functional/prefer-immutable-types': [
        'error',
        {
          enforcement: 'ReadonlyShallow',
          ignoreInferredTypes: true,
          ignoreClasses: true,
          // Do not judge types we do not own — v4's `Effect` interface itself
          // reads as "Mutable" to this rule. Full rationale, the two levers that
          // do NOT work, and the fixture that proves the rule still fires:
          // `eslint/effect-owned-types.ts`.
          ignoreTypePattern: EFFECT_OWNED_TYPE_PATTERNS,
        },
      ],

      // No let - Stricter than prefer-const (catches re-assignments)
      'functional/no-let': ['error', { allowInForLoopInit: true }],

      // Immutable data - Catches mutations not covered by manual rules
      'functional/immutable-data': [
        'error',
        {
          ignoreClasses: true,
          ignoreImmediateMutation: false,
          // `ref.current = value` IS the React ref API — a ref is a mutable box by
          // contract, and there is no immutable way to spell writing to it.
          // `*.current` matches exactly one segment before `.current` and none
          // after: `ref.current = x` is exempt, `ref.current.value = x` (mutating
          // the referent) and `a.b.current = x` are NOT. Never widen it to
          // `**.current` — `**` also admits trailing segments, which would exempt
          // every chain that merely passes through a `current` key.
          ignoreAccessorPattern: ['*.current'],
        },
      ],

      // No throw statements - Align with Effect.ts error handling
      'functional/no-throw-statements': 'error',

      // Prefer map/filter/reduce over loops
      'functional/no-loop-statements': 'warn',

      // No expression statements (allows function calls for side effects)
      'functional/no-expression-statements': [
        'warn',
        {
          ignoreVoid: true,
          ignoreCodePattern: [
            'console\\.log',
            'console\\.error',
            'console\\.warn',
            'console\\.info',
            '.*\\.forEach',
          ],
        },
      ],
    },
  },
] satisfies Linter.Config[]
