/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-double-assertion` — bans `x as unknown as T` in production code.
 *
 * Scope: `src/**` minus tests and generated files. Tests are exempt because a
 * fixture deliberately forging an ill-typed value (`{} as unknown as Session`)
 * IS the legitimate use of the double assertion: it exists to feed a function a
 * value its types say cannot exist. `scripts/**` is out of scope: the
 * rule is about production casts.
 *
 * Existing sites are FROZEN in `eslint-suppressions.json`
 * (`eslint . --suppress-rule sovrium/no-double-assertion`), so a NEW double
 * assertion fails while the backlog drains; shrink the baseline with
 * `bun run lint:prune-suppressions` after each drain.
 *
 * NO `plugins` KEY — the `sovrium` plugin is attached once by
 * `eslint/sovrium-plugin.config.ts`, which must come first.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.generated.ts', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-double-assertion': 'error',
    },
  },
] satisfies Linter.Config[]
