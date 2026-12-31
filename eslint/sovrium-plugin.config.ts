/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sovriumPlugin } from './rules/plugin'
import type { Linter } from 'eslint'

/**
 * Attaches the `sovrium` custom-rule plugin to the config array — exactly once.
 *
 * Deliberately carries NO `files` key, so it applies to every linted file and
 * every scoped config downstream can enable a `sovrium/*` rule by name without
 * declaring `plugins` itself. That is not a convenience: two applicable configs
 * both declaring `plugins: { sovrium: … }` is a hard `Cannot redefine plugin`
 * error that lints zero files. See `eslint/rules/plugin.ts` for the full
 * mechanism.
 *
 * Attaching a plugin does NOT enable anything — every rule stays off until a
 * scoped config turns it on — so the unrestricted `files` scope has no effect
 * on which files are checked by which rule.
 *
 * MUST come before any config that references a `sovrium/*` rule.
 */
export default [
  {
    plugins: {
      sovrium: sovriumPlugin,
    },
  },
] satisfies Linter.Config[]
