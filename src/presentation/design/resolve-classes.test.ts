/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { variantFromButtonClassName } from '@/presentation/render/registry/interactive-prestyle-builders'
import { resolveClasses } from './resolve-classes'

describe('resolveClasses', () => {
  describe('layer 2 — author beats the recipe', () => {
    test("an author's p-8 beats the recipe's p-4", () => {
      // String concatenation would leave BOTH classes in the list and let CSS
      // source order pick the winner.
      expect(resolveClasses('p-4', 'p-8')).toBe('p-8')
    })

    test('non-conflicting recipe classes survive an author override', () => {
      expect(resolveClasses('inline-flex items-center p-4 bg-primary', 'p-8')).toBe(
        'inline-flex items-center bg-primary p-8'
      )
    })

    test('an absent author className leaves the recipe untouched', () => {
      expect(resolveClasses('inline-flex p-4')).toBe('inline-flex p-4')
      expect(resolveClasses('inline-flex p-4', undefined)).toBe('inline-flex p-4')
      expect(resolveClasses('inline-flex p-4', '')).toBe('inline-flex p-4')
    })

    test('an empty recipe returns the author classes alone', () => {
      expect(resolveClasses('', 'font-mono text-md')).toBe('font-mono text-md')
    })
  })

  describe('legacy .btn-* tokens survive the merge', () => {
    // `variantFromButtonClassName` reads the component-layer token back OUT of
    // the merged className to keep the prestyled channel in agreement with the
    // `.btn-destructive` rule. tailwind-merge must therefore pass an unknown
    // (non-Tailwind) token through untouched — if it ever swallowed one, a
    // `className: 'btn btn-destructive'` button would silently paint the
    // default primary tone over the destructive rule.
    test('an unknown .btn-primary token is preserved verbatim', () => {
      const merged = resolveClasses('inline-flex bg-primary', 'btn btn-primary')
      expect(merged).toContain('btn-primary')
      expect(merged).toContain('btn')
    })

    test('variantFromButtonClassName still parses the merged string', () => {
      expect(variantFromButtonClassName(resolveClasses('inline-flex', 'btn btn-primary'))).toBe(
        'default'
      )
      expect(
        variantFromButtonClassName(resolveClasses('inline-flex p-4', 'btn btn-destructive p-8'))
      ).toBe('destructive')
      expect(variantFromButtonClassName(resolveClasses('inline-flex', 'btn btn-outline'))).toBe(
        'outline'
      )
    })

    test('the legacy token survives even when the author also overrides a real utility', () => {
      const merged = resolveClasses('inline-flex p-4 bg-primary', 'btn btn-ghost p-8')
      expect(merged).toContain('btn-ghost')
      expect(merged).toContain('p-8')
      expect(merged).not.toContain('p-4')
    })
  })

  describe('layer 2 — `design.components` beats the recipe and loses to the author', () => {
    test('the operator restyles every instance; the author still overrides one node', () => {
      expect(resolveClasses('p-1', 'p-4', 'p-8')).toBe('p-8')
    })

    test('with no author the operator wins the recipe', () => {
      expect(resolveClasses('p-1', 'p-4')).toBe('p-4')
    })

    test('an absent app layer is a no-op', () => {
      expect(resolveClasses('p-1', undefined, 'p-8')).toBe('p-8')
      expect(resolveClasses('p-1', '', 'p-8')).toBe('p-8')
    })
  })

  describe('layer 4 — the floor beats everyone', () => {
    test('a focus-ring floor beats an author who tried to remove it', () => {
      expect(
        resolveClasses('rounded-md', undefined, 'focus-visible:ring-0', 'focus-visible:ring-2')
      ).toBe('rounded-md focus-visible:ring-2')
    })

    test('the floor beats an OPERATOR who tried to remove it', () => {
      // `design.components` → `states.focusVisible` reaches the app layer, not
      // the author layer, and must lose to the floor there too.
      expect(
        resolveClasses('rounded-md', 'focus-visible:ring-0', undefined, 'focus-visible:ring-2')
      ).toBe('rounded-md focus-visible:ring-2')
    })

    test('the floor beats the recipe too when nobody else says anything', () => {
      expect(
        resolveClasses('focus-visible:ring-0', undefined, undefined, 'focus-visible:ring-2')
      ).toBe('focus-visible:ring-2')
    })

    test('a floor on a different property leaves the author override intact', () => {
      expect(resolveClasses('p-4', undefined, 'p-8', 'focus-visible:ring-2')).toBe(
        'p-8 focus-visible:ring-2'
      )
    })

    test('an absent floor is a no-op', () => {
      expect(resolveClasses('p-4', undefined, 'p-8', undefined)).toBe('p-8')
      expect(resolveClasses('p-4', undefined, 'p-8', '')).toBe('p-8')
    })
  })

  describe('density tokens collapse against author font sizes', () => {
    // The density ladder is read through `text-(length:--sv-density-text)` /
    // `py-(--sv-density-row-y)`. These pin that the CSS-variable form lands in
    // the SAME conflict group as a named utility, so an author's `text-md`
    // yields exactly ONE font-size utility rather than two competing ones.
    // tailwind-merge v3 classifies `text-(length:…)` as font-size natively — no
    // custom `font-size` class group is registered in `class-merge.ts`, and none
    // is needed.
    test('an author text-md collapses the density font-size token', () => {
      expect(resolveClasses('text-(length:--sv-density-text)', 'text-md')).toBe('text-md')
    })

    test('the density token is a font-size, not a text-color', () => {
      // `text-foreground` is a COLOR: it must survive beside the size token
      // rather than collapse it.
      expect(resolveClasses('text-(length:--sv-density-text)', 'text-foreground')).toBe(
        'text-(length:--sv-density-text) text-foreground'
      )
    })

    test('the density padding token collapses against an author padding', () => {
      expect(resolveClasses('py-(--sv-density-row-y)', 'py-2')).toBe('py-2')
      expect(resolveClasses('px-(--sv-density-gap)', 'px-4')).toBe('px-4')
    })

    test('the arbitrary-value form it replaces behaves the same way', () => {
      // `text-[11px]` and `text-(length:…)` must be interchangeable as far as
      // conflict resolution is concerned.
      expect(resolveClasses('text-[11px]', 'text-md')).toBe('text-md')
    })
  })

  describe('precedence is transitive across all four layers', () => {
    test('each layer beats the one below it on the same property', () => {
      expect(resolveClasses('p-1', 'p-4', 'p-8', 'p-2')).toBe('p-2')
      expect(resolveClasses('p-1', 'p-4', 'p-8')).toBe('p-8')
      expect(resolveClasses('p-1', 'p-4')).toBe('p-4')
    })

    test('each layer contributes its non-conflicting classes', () => {
      expect(
        resolveClasses(
          'rounded-md p-4',
          'tracking-tight',
          'bg-emerald-600 p-8',
          'focus-visible:ring-2'
        )
      ).toBe('rounded-md tracking-tight bg-emerald-600 p-8 focus-visible:ring-2')
    })
  })
})
