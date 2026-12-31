/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignSpacingSchema } from './spacing'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignSpacingSchema)(input, { onExcessProperty: 'error' })

describe('DesignSpacingSchema', () => {
  test('round-trips a numeric ladder, digits and all', () => {
    // The key pattern admits digits, so `--spacing-4` and `--spacing-0-5` are
    // expressible.
    const ladder = { '0': '0px', px: '1px', '0-5': '0.125rem', '4': '1rem', '96': '24rem' }

    expect(decode(ladder)).toEqual(ladder)
  })

  test('round-trips a named rem ladder, which is what both production apps hold', () => {
    const lines = { line: '1.75rem', 'line-two': '3.5rem', 'line-three': '5.25rem' }

    expect(decode(lines)).toEqual(lines)
  })

  test('REFUSES a class list, so a step is always a length', () => {
    // A class list decoding into a length ladder would emit a `--spacing-*`
    // custom property whose value is not a length.
    expect(() => decode({ section: 'py-16 sm:py-20' })).toThrow()
  })

  test('names a malformed step rather than dropping it', () => {
    expect(() => decode({ containerSmall: '1rem' })).toThrow(/containerSmall/)
  })

  test('REFUSES a step named after a display utility, naming the step', () => {
    // A step named `block` makes the inline-size utility of that step spell the
    // inline-block display class, so every inline-block element would take
    // its width. Each display keyword is refused, by name.
    for (const reserved of ['block', 'inline', 'flex', 'grid', 'table', 'hidden', 'contents']) {
      expect(() => decode({ [reserved]: '3rem' })).toThrow(new RegExp(`'${reserved}'`))
    }
  })

  test('REFUSES a step named after a size keyword, naming the step', () => {
    // `w-full` is 100%, `h-screen` the viewport, `size-fit` the content: a step
    // under one of these names would silently redefine that size utility.
    for (const keyword of ['full', 'screen', 'auto', 'min', 'max', 'fit', 'svh', 'dvh', 'lvh']) {
      expect(() => decode({ '4': '1rem', [keyword]: '2rem' })).toThrow(new RegExp(`'${keyword}'`))
    }
  })

  test('REFUSES `svw`, `dvw`, `lvw`, `none` and `lh`, naming the step', () => {
    // `svw`/`dvw`/`lvw` are the width forms of the refused viewport heights;
    // `none` is `max-w-none` and `leading-none`; `lh` is `h-lh`.
    for (const keyword of ['svw', 'dvw', 'lvw', 'none', 'lh']) {
      expect(() => decode({ '4': '1rem', [keyword]: '2rem' })).toThrow(new RegExp(`'${keyword}'`))
    }
  })

  test('accepts container-size names such as `xs` and `7xl`', () => {
    const ladder = { '4': '1rem', xs: '0.5rem', '7xl': '6rem' }

    expect(decode(ladder)).toEqual(ladder)
  })

  test('accepts `px`, the hairline step the default ladder defines', () => {
    const ladder = { '0': '0px', px: '1px', '4': '1rem' }

    expect(decode(ladder)).toEqual(ladder)
  })

  test('keeps the display-keyword message word for word', () => {
    expect(() => decode({ block: '2rem' })).toThrow(
      "`design.spacing` declares the step 'block', a reserved name: a step's name becomes the suffix of every spacing utility, and 'block' would turn a display utility (such as `inline-block`) into a size. Rename the step — any other name works."
    )
  })

  test('refuses the reserved name even beside ordinary steps', () => {
    expect(() => decode({ stack: '1rem', flex: '2rem' })).toThrow(/'flex'/)
  })

  test('accepts an ordinary name that merely CONTAINS a display keyword', () => {
    const ladder = { stack: '3rem', 'block-gap': '1rem', 'grid-gutter': '1.5rem' }

    expect(decode(ladder)).toEqual(ladder)
  })
})
