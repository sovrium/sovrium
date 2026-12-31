/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rules about ESLint's own directive comments (`eslint-disable*`, `eslint-enable`),
 * from `@eslint-community/eslint-plugin-eslint-comments`.
 *
 * WHAT IS ENFORCED, AND WHY EACH ONE
 * ----------------------------------
 * - `require-description` — every directive carries ` -- <reason>`. A disable is
 *   an exception to a rule somebody wrote for a reason; one without a written
 *   reason cannot be reviewed, cannot be re-judged when the rule changes, and is
 *   indistinguishable from "it was red and I wanted green". Most directives in
 *   the tree already carry one; the ones that do not are FROZEN in
 *   `eslint-suppressions.json` (the reason often sits on the line above, which
 *   is a human convention the rule cannot read). Draining one = moving the
 *   reason onto the directive after ` -- `.
 * - `no-unlimited-disable` — `/* eslint-disable *\/` with no rule list switches
 *   off EVERY rule, including the ones added after the comment was written.
 * - `no-unused-enable`, `no-aggregating-enable`, `no-duplicate-disable` — the
 *   three ways a directive pair can be malformed. Zero sites today.
 *
 * `no-unused-disable` is NOT enabled: core `reportUnusedDisableDirectives:
 * 'error'` (`eslint/base.config.ts`) already does it natively, and the plugin's
 * version works by patching the linter. `disable-enable-pair` is not enabled
 * either: a block `eslint-disable` closed by end-of-file is a legitimate shape
 * here (8 sites, all deliberate), and the rule would push them to a no-op
 * `eslint-enable` at the bottom of the file.
 *
 * WHY THE SUPPRESSIONS FILE WORKS FOR A RULE ABOUT DIRECTIVES
 * ----------------------------------------------------------
 * A directive cannot exempt itself — a `-- reason` on the directive is the fix,
 * not an escape — so the backlog cannot be baselined inline. The suppressions
 * file is applied AFTER linting, by file + rule id + count, and does not care
 * that the report sits on a comment: freezing with `--suppress-rule` and
 * re-linting is green, and one NEW undescribed directive in a frozen file fails
 * (count exceeded).
 *
 * EXEMPT: `**\/*.generated.ts`. Generators stamp a blanket
 * `/* eslint-disable *\/` on their output, deliberately — the file is data,
 * byte-checked by its own drift gate, and no rule's opinion of it is
 * actionable. The fix site would be the generator, and the output is rewritten
 * on every run.
 *
 * The plugin is attached HERE and nowhere else (a second `plugins` declaration
 * of the same key is a hard `Cannot redefine plugin` that lints zero files).
 */

import eslintComments from '@eslint-community/eslint-plugin-eslint-comments'
import type { Linter } from 'eslint'

export default [
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,tsx}'],
    ignores: ['**/*.generated.ts'],
    plugins: {
      '@eslint-community/eslint-comments': eslintComments,
    },
    rules: {
      '@eslint-community/eslint-comments/require-description': 'error',
      '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
      '@eslint-community/eslint-comments/no-unused-enable': 'error',
      '@eslint-community/eslint-comments/no-aggregating-enable': 'error',
      '@eslint-community/eslint-comments/no-duplicate-disable': 'error',
    },
  },
] satisfies Linter.Config[]
