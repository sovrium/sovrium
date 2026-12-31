/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from 'bun:test'
import { generateArbitraryVarSafelist } from './arbitrary-var-safelist'

test('finds the runtime-template-literal arbitrary classes used in islands', () => {
  const safelist = generateArbitraryVarSafelist()
  // A floor under the count of arbitrary-variable classes: radius, shadow and
  // the Sovrium roles with no shadcn twin. If a maintainer adds new `v('X',
  // T.Y)` patterns in *-default-classes.ts the number grows — bump this floor.
  // If it DROPS, the regex broke or a default-classes file moved; do not
  // silently weaken this assertion.
  expect(safelist.length).toBeGreaterThanOrEqual(25)
})

test('emits resolved literal classes for the roles shadcn does not declare', () => {
  const safelist = new Set(generateArbitraryVarSafelist())
  // Spaces inside oklch fallbacks must be escaped to underscores per
  // withVarFallback's Tailwind-arbitrary-value contract.
  expect(safelist.has('text-[var(--sv-error-fg,#a12b1a)]')).toBe(true)
  expect(safelist.has('text-[var(--sv-fg-disabled,oklch(0.71_0_0))]')).toBe(true)
})

test('carries no reader of a --sv-* name that has a shadcn twin', () => {
  // A role with a shadcn twin (listed in
  // `scripts/baselines/superseded-tokens.json`) is read through its shadcn
  // utility (`bg-primary`, `ring-ring`, `border-border` …), never through
  // `v()`.
  const aliases =
    /--sv-(bg|fg|bg-raised|bg-overlay|primary|primary-fg|bg-subtle|fg-muted|error-solid|border|focus-ring|chart-[1-5]),/
  expect(generateArbitraryVarSafelist().filter((c) => aliases.test(c))).toEqual([])
})

test('preserves variant prefixes (hover:, active:, …)', () => {
  const safelist = new Set(generateArbitraryVarSafelist())
  expect(safelist.has('hover:text-[var(--sv-primary-hover,oklch(0.272_0_0))]')).toBe(true)
  expect(safelist.has('hover:bg-[var(--sv-error-bg,#fdf5f3)]')).toBe(true)
  expect(safelist.has('hover:border-[var(--sv-error-border,#f0c8bd)]')).toBe(true)
})

test('covers radii and shadows, not just colors', () => {
  const safelist = new Set(generateArbitraryVarSafelist())
  // Shape and depth read `--radius-*` / `--shadow-*` — the names the compiler
  // actually emits from `design.radius` and `design.elevation` — while colour
  // stays on the `--sv-*` tenant channel. BOTH namespaces have to survive
  // extraction: a class the extractor misses gets no CSS rule at all, so the
  // element paints nothing rather than merely losing its override.
  expect(safelist.has('rounded-[var(--radius-md,0.5rem)]')).toBe(true)
  // Multi-stop shadow fallback — spaces become underscores. `shadow-md` is read
  // by the overlay and table-overlay recipes; the others paint the plain
  // `shadow-sm` utility (ADR-045).
  expect([...safelist].some((c) => c.startsWith('shadow-[var(--shadow-md,'))).toBe(true)
  // No motion here: the shadcn anatomy animates with plain `transition-*`
  // utilities, so no duration or easing variable is read through a fallback.
  expect([...safelist].some((c) => c.includes('--sv-duration-'))).toBe(false)
  expect([...safelist].some((c) => c.includes('--sv-ease-'))).toBe(false)
})

test('output is deterministic + sorted (stable @source inline ordering)', () => {
  const a = generateArbitraryVarSafelist()
  const b = generateArbitraryVarSafelist()
  expect(a).toEqual(b)
  expect([...a]).toEqual([...a].slice().sort())
})
