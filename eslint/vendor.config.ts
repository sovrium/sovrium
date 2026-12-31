/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `vendor/` import ban.
 *
 * `vendor/` is where `bun run vendor:fetch` puts upstream source (Effect, Better
 * Auth, Drizzle, Hono, Bun), a gitignored READ-ONLY REFERENCE for coding agents — see
 * [ADR-031](../docs/architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md).
 * Reading those trees is the point; importing from them is a silent fork of the
 * dependency, and breaks every checkout that never fetched them. `sovrium/no-vendor-import` enforces the difference.
 *
 * WHY ITS OWN CONFIG FILE, AND WHY THE GLOB IS THIS WIDE
 * -----------------------------------------------------
 * The ban is a property of the REPOSITORY, not of a layer: an import into
 * `vendor/` is equally wrong from `src/domain`, from a script, and from a spec.
 * Every other `sovrium/*` rule is enabled from the scoped config that owns its
 * `files` glob, but no such scope exists here, and threading one pattern
 * through six layer configs would leave `src/presentation/**` and `scripts/**`
 * uncovered — exactly the two roots with no `no-restricted-imports` block
 * today.
 *
 * Global ignores in `eslint/base.config.ts` (`vendor/**`, `desktop/**`,
 * `src/templates/**`, `docs/**`, …) still apply, so this lints the same file set
 * everything else does; it does not reach into the vendored trees themselves.
 *
 * NO `plugins` KEY. The `sovrium` plugin is attached exactly once, by
 * `eslint/sovrium-plugin.config.ts`. A second declaration is a hard
 * `Cannot redefine plugin "sovrium"` that lints ZERO files — see
 * `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    rules: {
      'sovrium/no-vendor-import': 'error',
    },
  },
] satisfies Linter.Config[]
