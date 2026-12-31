/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { TYPE_SCALE_STEPS } from '@/domain/models/app/design/type-scale'
import { cn } from './class-merge'

describe('cn', () => {
  test('dedupes a canonical role token against a built-in palette class', () => {
    // The per-instance override contract: a later bg-* class wins, the base is dropped.
    expect(cn('bg-primary', 'bg-emerald-600')).toBe('bg-emerald-600')
  })

  test('later canonical token wins within the same conflict group', () => {
    expect(cn('bg-destructive', 'bg-success-solid')).toBe('bg-success-solid')
    expect(cn('text-foreground', 'text-primary')).toBe('text-primary')
    expect(cn('border-border', 'border-error-border')).toBe('border-error-border')
  })

  test('dedupes state-prefixed (data-[*]) variants in the same group', () => {
    expect(cn('data-[active]:bg-primary', 'data-[active]:bg-emerald-600')).toBe(
      'data-[active]:bg-emerald-600'
    )
    expect(cn('hover:bg-primary', 'hover:bg-success-solid')).toBe('hover:bg-success-solid')
  })

  test('keeps classes from different conflict groups', () => {
    expect(cn('bg-primary', 'text-foreground')).toBe('bg-primary text-foreground')
  })

  test('keeps a base/variant in different groups but resolves same-group conflict', () => {
    // bg conflict resolved to the override; text-foreground untouched
    expect(cn('bg-primary text-foreground', 'bg-success-solid')).toBe(
      'text-foreground bg-success-solid'
    )
  })

  test('ignores falsy fragments (ergonomic conditional usage)', () => {
    const isActive = false
    expect(cn('bg-primary', false, null, undefined, '')).toBe('bg-primary')
    expect(cn('bg-primary', isActive && 'bg-emerald-600')).toBe('bg-primary')
  })

  test('ring-color canonical token dedupes against a built-in ring color', () => {
    expect(cn('ring-ring', 'ring-blue-500')).toBe('ring-blue-500')
  })

  test('every type-scale step utility is a font size, so a text colour keeps it', () => {
    for (const step of TYPE_SCALE_STEPS) {
      expect(cn(`text-${step}`, 'text-foreground')).toBe(`text-${step} text-foreground`)
    }
    expect(cn('md:text-h1 hover:text-body text-muted-foreground')).toBe(
      'md:text-h1 hover:text-body text-muted-foreground'
    )
  })

  test('two type-scale steps conflict as two font sizes do: the later wins', () => {
    expect(cn('text-body', 'text-h1')).toBe('text-h1')
    expect(cn('text-sm', 'text-h1')).toBe('text-h1')
    expect(cn('text-h1', 'text-sm')).toBe('text-sm')
  })

  test('a name that is not a type-scale step is still read as a text colour', () => {
    // `brand` is no step: a later colour replaces it, and a size keeps it
    expect(cn('text-brand', 'text-foreground')).toBe('text-foreground')
    expect(cn('text-sm', 'text-brand')).toBe('text-sm text-brand')
  })

  test('a font size keeps an earlier leading, as Tailwind CSS v4 draws them', () => {
    expect(cn('leading-snug', 'text-sm')).toBe('leading-snug text-sm')
    expect(cn('leading-tight', 'text-h1')).toBe('leading-tight text-h1')
    // a size with its own line height still replaces the leading
    expect(cn('leading-snug', 'text-sm/6')).toBe('text-sm/6')
  })
})
