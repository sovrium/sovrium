/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fence between the engine and the desktop shell, engine side: `src/` never
 * imports from `desktop/` (ADR-092 A2). No allowance and no baseline: the tree
 * holds no such import, tests included.
 *
 * Its own file because the glob cuts across every layer, as `vendor.config.ts`
 * does. The shell's side is `desktop/vite-plugin-engine-source.ts`.
 *
 * NO `plugins` KEY: see `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: ['src/**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    rules: { 'sovrium/no-desktop-import': 'error' },
  },
] satisfies Linter.Config[]
