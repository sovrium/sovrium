/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The debt a transcription owes: proof it is still a copy.
 *
 * `inline-toast-policy-runtime.ts` restates the dismissal policy as a JavaScript
 * STRING, because the two renderers that consume it are inline `<script>`
 * bodies with no import graph — and because `render/` may not import
 * `islands/`, an edge `eslint/boundaries.config.ts` grants to two named files
 * by explicit path. So the two copies cannot be made one, and the only thing
 * standing between them and a silent divergence is this file.
 *
 * It does NOT grep the string. Asserting that `'5000'` appears somewhere in a
 * runtime would pass on a comment and fail on a refactor, which is the wrong
 * behaviour in both directions. Instead it EXECUTES `resolveToastDismissal` out
 * of the transcription with `new Function` and compares its verdict, input by
 * input, against the real `resolveToastDuration` the islands resolve. A drift
 * in the number, in the variant list, or in the precedence between them reddens
 * here rather than stranding a toast in a user's viewport.
 *
 * A test file may import from `islands/` where the runtime module may not:
 * `boundaries/ignore` excludes every `**\/*.test.ts`.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_TOAST_DISMISS_LABEL,
  markToastPoliteness,
} from '@/presentation/islands/runtime/toast-accessibility'
import {
  DEFAULT_TOAST_DURATION_MS,
  resolveToastDuration,
} from '@/presentation/islands/runtime/toast-duration'
import {
  INLINE_TOAST_ASSERTIVE_VARIANTS,
  INLINE_TOAST_DEFAULT_DURATION_MS,
  INLINE_TOAST_DISMISS_LABEL_FALLBACK,
  INLINE_TOAST_PERSISTENT_VARIANTS,
  INLINE_TOAST_POLICY_RUNTIME,
} from './inline-toast-policy-runtime'

/**
 * Lift the transcribed policy out of the string and into a callable.
 *
 * The fragment's DOM helpers are hoisted function declarations that are never
 * invoked here, so no `document` is required: only `resolveToastDismissal` is
 * handed back, and it touches nothing outside its own arguments.
 */
const resolveTranscribedDismissal = new Function(
  `${INLINE_TOAST_POLICY_RUNTIME}; return resolveToastDismissal;`
)() as (duration?: number, variant?: string) => number | null

/** Variants the policy puts on a timer and announces politely. */
const ORDINARY_VARIANTS: readonly string[] = ['success', 'warning', 'info', 'default', '']

/** Every (duration, variant) pair the two inline callers can actually produce. */
const CASES: ReadonlyArray<{ readonly duration?: number; readonly variant?: string }> = [
  // The palette: a message and nothing else.
  {},
  // A declared `onReorder` variant, persistent and otherwise.
  { variant: 'error' },
  { variant: 'destructive' },
  { variant: 'success' },
  { variant: 'warning' },
  { variant: 'info' },
  // A declared duration, alone and against each variant — the precedence
  // clause, which is the one a careless transcription gets backwards.
  { duration: 2000 },
  { duration: 2000, variant: 'error' },
  { duration: 10_000, variant: 'destructive' },
  { duration: 10_000, variant: 'success' },
  // Values the schema rejects but an attribute could still carry.
  { duration: 0 },
  { duration: -1, variant: 'error' },
]

/**
 * The `role` `markToastPoliteness` gives a toast of this variant.
 *
 * Read through a minimal element stand-in rather than a DOM: the helper only
 * ever calls `setAttribute`, so a Map-backed double answers the question
 * without a jsdom.
 */
function roleOf(variant?: string): string | undefined {
  const attributes = new Map<string, string>()
  const element = {
    setAttribute: (name: string, value: string): void => {
      attributes.set(name, value)
    },
  } as unknown as Element
  markToastPoliteness(element, variant)
  return attributes.get('role')
}

describe('inline toast policy transcription', () => {
  /**
   * Every renderer ADOPTS an existing `[data-sonner-toaster]` rather than
   * building a second one, so whichever renderer fires first on a page decides
   * the container's layout for every toast that follows it — including the
   * island ones. A renderer omitting all three of these would make a page whose
   * first toast came from it stack every later toast with no flex layout and no
   * gap. They are load-bearing, not decoration; the island
   * renderer's `ensureToasterContainer` sets the same three.
   */
  test.each(['display', 'flexDirection', 'gap'])(
    'the transcribed container sets container.style.%s, as the island renderer does',
    (property) => {
      expect(INLINE_TOAST_POLICY_RUNTIME).toContain(`container.style.${property} =`)
    }
  )

  test('the literals written in the fragment are the exported constants', () => {
    // The fragment spells its four values as literals (an interpolation would
    // be code built from a sanitised value); read them back by executing it.
    const literals = new Function(
      `${INLINE_TOAST_POLICY_RUNTIME}; return [TOAST_DEFAULT_DURATION_MS, TOAST_PERSISTENT_VARIANTS, TOAST_ASSERTIVE_VARIANTS, TOAST_DISMISS_LABEL_FALLBACK];`
    )() as readonly unknown[]
    expect(literals).toEqual([
      INLINE_TOAST_DEFAULT_DURATION_MS,
      INLINE_TOAST_PERSISTENT_VARIANTS,
      INLINE_TOAST_ASSERTIVE_VARIANTS,
      INLINE_TOAST_DISMISS_LABEL_FALLBACK,
    ])
  })

  test('the transcribed default delay is the one the islands resolve', () => {
    expect(INLINE_TOAST_DEFAULT_DURATION_MS).toBe(DEFAULT_TOAST_DURATION_MS)
  })

  test('the transcribed dismiss-label fallback is the one the islands use', () => {
    expect(INLINE_TOAST_DISMISS_LABEL_FALLBACK).toBe(DEFAULT_TOAST_DISMISS_LABEL)
  })

  test('every variant listed as persistent actually persists in the real policy', () => {
    INLINE_TOAST_PERSISTENT_VARIANTS.forEach((variant) => {
      expect(resolveToastDuration({ variant })).toBeUndefined()
    })
  })

  test('the persistent list is exhaustive — no other variant persists', () => {
    ORDINARY_VARIANTS.forEach((variant) => {
      expect(INLINE_TOAST_PERSISTENT_VARIANTS).not.toContain(variant)
      expect(resolveToastDuration({ variant })).toBe(DEFAULT_TOAST_DURATION_MS)
    })
  })

  test('the assertive list matches the variants the island renderer marks urgent', () => {
    // `markToastPoliteness` sets `role="alert"` for exactly these, and a
    // polite `role="status"` on every other toast.
    INLINE_TOAST_ASSERTIVE_VARIANTS.forEach((variant) => {
      expect(roleOf(variant)).toBe('alert')
    })
    ;[...ORDINARY_VARIANTS, undefined].forEach((variant) => {
      expect(roleOf(variant)).toBe('status')
    })
  })

  test('the transcribed toast is its own live region and the container is none', () => {
    expect(INLINE_TOAST_POLICY_RUNTIME).toContain("toast.setAttribute('role', 'status')")
    expect(INLINE_TOAST_POLICY_RUNTIME).not.toContain("container.setAttribute('role'")
  })

  test('transcribed and real policies agree on every input the callers can produce', () => {
    CASES.forEach((input) => {
      // The two spell "persist" differently on purpose — `null` in the string
      // so a caller cannot hand it to `setTimeout`, `undefined` in TypeScript
      // for the same reason — so compare the meaning, not the value.
      const real = resolveToastDuration(input)
      const transcribed = resolveTranscribedDismissal(input.duration, input.variant)
      expect(
        transcribed === null ? undefined : transcribed,
        `the transcribed policy disagrees with the real one for ${JSON.stringify(input)}`
      ).toBe(real)
    })
  })
})
