/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `index.ts` re-exports and does nothing else.
 *
 * `sovrium/no-declarations-in-barrel` holds that law across the two trees the
 * layout law governs. Full rationale, and what each refused shape costs, is in
 * the rule: `eslint/rules/no-declarations-in-barrel.ts`. The law itself is
 * `.claude/rules/layout.md` § "Barrels and manifests".
 *
 * WHY ITS OWN CONFIG FILE
 * -----------------------
 * Every `sovrium/*` rule is enabled from the scoped config that owns its `files`
 * glob, and NO config owns `index.*`. The glob cuts ACROSS every layer — a barrel
 * in `src/domain`, one in `src/presentation` and one in `scripts/lib` are all the
 * same defect — so threading the pattern through six layer configs would mean six
 * copies of one rule, and a seventh tree nobody remembers to add.
 * `vendor.config.ts` is the precedent, for exactly the same reason.
 *
 * WHY THE GLOB IS TWO TREES AND NOT `**`
 * --------------------------------------
 * `src/templates/` and `docs/` are globally ignored by
 * `eslint/base.config.ts`, so they would be unaffected either way — but
 * `specs/` is NOT, and a spec's `index.ts` is a fixture helper rather than a
 * barrel in a placement law that says nothing about `specs/`. Naming the two
 * governed roots keeps the rule's scope equal to the law's scope, which is what
 * makes a future "why is this file exempt?" answerable.
 *
 * THE TWO EXEMPTIONS
 * ------------------
 * `src/index.ts` (the Live composition root) and `src/cli/index.ts` (the argv
 * entry point) are composition roots that happen to be SPELLED `index.ts` — the
 * module system chose the name, not this law. They are exempted BY PATH inside
 * the rule, derived from the `PINNED` list in `eslint/layout-policy.ts` rather
 * than repeated here, so a pin that moves cannot leave a stale `ignores` entry
 * behind. An `ignores` key here would be that stale copy.
 *
 * NO `plugins` KEY. The `sovrium` plugin is attached exactly once, by
 * `eslint/sovrium-plugin.config.ts`. A second declaration is a hard
 * `Cannot redefine plugin "sovrium"` that lints ZERO files — see
 * `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

export default [
  {
    // The `scripts/` half of this glob matches nothing: the tree holds no
    // barrel. Kept armed rather than deleted: this is a DENY rule, so an empty
    // set costs nothing and catches the first scripts barrel someone writes.
    // The rule that must never be left matching zero files is an ALLOW rule,
    // which permits an unreachable set while reading as a deliberate narrow
    // permission — see `Boundary Pattern Liveness`.
    files: ['src/**/index.{ts,tsx}', 'scripts/**/index.ts'],
    rules: {
      'sovrium/no-declarations-in-barrel': 'error',
    },
  },
] satisfies Linter.Config[]
