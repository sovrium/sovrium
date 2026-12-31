/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The RETIRED author vocabulary `Part Vocabulary` (`scripts/drift/check-part-vocabulary.ts`)
 * refuses in the repository's authored trees. Data only.
 *
 * shadcn's spellings are canonical for every string an author writes into
 * `design.components`, a `classes` block or a `className`. The
 * schema refuses a retired component literal or option at decode time; it
 * cannot refuse a utility STRING, which is why this list exists. Each row is a
 * spelling that left the vocabulary, with what replaced it:
 *
 *   - `component` — a component literal (`type: <token>`);
 *   - `part`      — a `design.components` part key (`<token>:`);
 *   - `variant`   — a variant or size value (`: <token>`);
 *   - `utility`   — a role utility (`text-foreground-muted`), matched as a
 *                   whole class token.
 *
 * The rows are role utilities the engine does not register. The component
 * literals and option values are refused by the schema at decode time and are
 * not repeated here. It refuses a spelling in the repository; it cannot refuse
 * one outside.
 */

export type RetiredKind = 'component' | 'part' | 'variant' | 'utility'

export interface RetiredSpelling {
  readonly kind: RetiredKind
  readonly token: string
  readonly replacement: string
}

/** A role utility the engine no longer builds, and the shadcn spelling that replaced it. */
const utility = (token: string, replacement: string): RetiredSpelling => ({
  kind: 'utility',
  token,
  replacement,
})

export const RETIRED_VOCABULARY: readonly RetiredSpelling[] = [
  utility('text-foreground-muted', 'text-muted-foreground'),
  utility('bg-background-raised', 'bg-card'),
  utility('bg-background-subtle', 'bg-muted'),
  utility('bg-background-overlay', 'bg-popover'),
  utility('text-background-overlay', 'text-popover'),
  utility('ring-focus-ring', 'ring-ring'),
  utility('border-focus-ring', 'border-ring'),
  utility('text-primary-fg', 'text-primary-foreground'),
  utility('bg-error-solid', 'bg-destructive'),
]

const escape = (token: string): string => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The pattern a retired spelling is found by, per kind. Pure. */
export const retiredPattern = (row: RetiredSpelling): RegExp => {
  const t = escape(row.token)
  switch (row.kind) {
    case 'component':
      // `type:` in TS/YAML, `"type":` in JSON — the console's pages are JSON.
      return new RegExp(`\\btype['"]?\\s*:\\s*['"\`]?${t}['"\`]?(?![\\w-])`)
    case 'part':
      return new RegExp(`(?<![\\w-])['"]?${t}['"]?\\s*:`)
    case 'variant':
      // A whole VALUE: closed by the matching quote, then a separator or the
      // end of the line — so `className: 'md:text-…'` is not a `md` variant.
      return new RegExp(`:\\s*(['"\`]?)${t}\\1\\s*(?:[,}\\]#]|$)`)
    case 'utility':
      return new RegExp(`(?<![\\w-])(?:[\\w-]+:)*${t}(?![\\w-])`)
  }
}
