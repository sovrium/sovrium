/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server half of the page data plan (DEC-1670, ADR-067 D3,
 * `.claude/rules/data-loading.md` L2): `sovrium/no-loopback-read-in-render`
 * over the code that draws a page.
 *
 * - The render tree (`src/presentation/render/`).
 * - The page-render funnels: every file under `src/presentation/api/pages/`,
 *   and the mounted app's render options and routes
 *   (`src/presentation/api/admin/mounted-*.ts`).
 * - `src/application/use-cases/pages/`, the plan's runner.
 *
 * NOT `src/presentation/api/tables/`: the batch route (`POST /api/reads`)
 * answers its entries in process by design (DEC-1650).
 *
 * ENFORCING, with no suppression. `Data Plan Coverage`
 * (`scripts/drift/check-data-plan-coverage.ts`) fails on a suppression of this rule, on a
 * severity other than `error` in this file, and on a loopback reader's module, so the list
 * cannot be refilled through `eslint --suppress-all`. Tests are out of scope: a unit test
 * may build a fake reader freely.
 *
 * NO `plugins` KEY — see `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: [
      'src/presentation/render/**/*.{ts,tsx}',
      'src/presentation/api/pages/**/*.ts',
      'src/presentation/api/admin/mounted-*.ts',
      'src/application/use-cases/pages/**/*.ts',
    ],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: { 'sovrium/no-loopback-read-in-render': 'error' },
  },
] satisfies Linter.Config[]
