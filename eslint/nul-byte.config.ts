/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Raw NUL byte ban.
 *
 * A NUL byte (U+0000) in a source file makes `rg` and `grep` classify that file
 * as BINARY and stop reporting matches in it — so a search over the repository
 * returns a confidently wrong answer instead of an error, and the byte itself
 * is invisible in editors and diffs. Five tracked sources carried one before
 * the tree was swept. `sovrium/no-raw-nul-byte` keeps them out.
 *
 * WHY ITS OWN CONFIG FILE, AND WHY THE GLOB IS THIS WIDE
 * -----------------------------------------------------
 * Same reasoning as `eslint/vendor.config.ts`, which this mirrors: the ban is a
 * property of the REPOSITORY rather than of a layer. A NUL is equally wrong in
 * `src/domain`, in a script, in a config and in a spec, so there is no scoped
 * config that owns it, and threading it through the layer configs would leave
 * whole roots uncovered.
 *
 * Global ignores in `eslint/base.config.ts` (`vendor/**`, `desktop/**`,
 * `src/templates/**`, `docs/**`, …) still apply, so this lints the same file set
 * everything else does.
 *
 * NO EXEMPTION LIST, and none is needed: the tree
 * holds no deliberate NUL, and the rule's own test builds the byte at runtime.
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
      'sovrium/no-raw-nul-byte': 'error',
    },
  },
] satisfies Linter.Config[]
