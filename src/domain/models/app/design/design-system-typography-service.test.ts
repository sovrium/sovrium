/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SOVRIUM_EXTENSION_KEY } from '@/domain/models/api/admin/design-system'
import { AppSchema } from '@/domain/models/app'
import {
  collectInertFontFields,
  collectUnmappableFontFields,
  projectFonts,
  projectTypography,
} from './design-system-typography-service'

const typeScaleOf = (typeScale: unknown) =>
  Schema.decodeUnknownSync(AppSchema)({ name: 'harbour-ops', design: { typeScale } }).design
    ?.typeScale

describe('projectTypography and a narrow-screen size', () => {
  test('carries a step’s `below.sm` under the Sovrium extension, beside the wide composite', () => {
    const scale = typeScaleOf({
      steps: {
        display: {
          size: '56px',
          lineHeight: 1.25,
          below: { sm: { size: '40px', lineHeight: 1.4 } },
        },
        h2: { size: '2rem', below: { sm: { size: '1.5rem' } } },
        h1: { size: '44px' },
      },
    })
    const { tokens } = projectTypography(scale?.steps, scale?.families)
    expect(tokens['display']).toEqual({
      $type: 'typography',
      $value: { fontSize: { value: 56, unit: 'px' }, lineHeight: 1.25 },
      $extensions: {
        [SOVRIUM_EXTENSION_KEY]: {
          below: { sm: { fontSize: { value: 40, unit: 'px' }, lineHeight: 1.4 } },
        },
      },
    })
    expect(tokens['h2']?.$extensions).toEqual({
      [SOVRIUM_EXTENSION_KEY]: { below: { sm: { fontSize: { value: 1.5, unit: 'rem' } } } },
    })
    expect(tokens['h1']).not.toHaveProperty('$extensions')
  })
})

describe('projectTypography', () => {
  test('one composite token per declared step, in ladder order, with the face resolved', () => {
    const scale = typeScaleOf({
      families: { title: { family: 'Bely Display', fallback: 'Georgia, serif' } },
      steps: {
        body: { size: '1rem', lineHeight: 1.6 },
        h1: { size: '3rem', weight: 700, font: 'title' },
      },
    })
    const { tokens, unmappable } = projectTypography(scale?.steps, scale?.families)
    expect(Object.keys(tokens).indexOf('h1')).toBeLessThan(Object.keys(tokens).indexOf('body'))
    expect(tokens['h1']).toEqual({
      $type: 'typography',
      $value: {
        fontFamily: ['Bely Display', 'Georgia', 'serif'],
        fontSize: { value: 3, unit: 'rem' },
        fontWeight: 700,
      },
    })
    expect(unmappable).toEqual({})
  })

  test('an em tracking leaves the token and is reported verbatim at its config path', () => {
    const scale = typeScaleOf({ steps: { h1: { size: '3rem', letterSpacing: '-0.02em' } } })
    const { tokens, unmappable } = projectTypography(scale?.steps, scale?.families)
    expect(tokens['h1']?.$value).not.toHaveProperty('letterSpacing')
    expect(unmappable).toEqual({ 'design.typeScale.h1.letterSpacing': '-0.02em' })
  })
})

describe('projectFonts', () => {
  test('publishes the inherited stacks, then each declared face as family + fallbacks', () => {
    const fonts = projectFonts({ title: { family: 'Bely Display', fallback: 'serif' } })
    expect(fonts['title']).toEqual({ $type: 'fontFamily', $value: ['Bely Display', 'serif'] })
    expect(Object.keys(fonts).length).toBeGreaterThan(1)
  })

  test('with no declared face only the inherited stacks remain', () => {
    expect(Object.values(projectFonts(undefined)).every((t) => t.$type === 'fontFamily')).toBe(true)
  })
})

describe('font field reports', () => {
  test('nothing declared, nothing reported', () => {
    expect(collectInertFontFields(undefined)).toEqual([])
    expect(collectUnmappableFontFields(undefined)).toEqual({})
  })

  test('an inert field is reported with its path, its text and a reason', () => {
    const inert = collectInertFontFields({
      body: { family: 'Inter', weights: [400, 700] },
    } as Parameters<typeof collectInertFontFields>[0])
    expect(inert).toHaveLength(1)
    expect(inert[0]).toMatchObject({
      path: 'design.typeScale.families.body.weights',
      declared: '400, 700',
    })
    expect(inert[0]?.reason.length).toBeGreaterThan(0)
  })

  test('a shipped field with no DTCG home is kept verbatim', () => {
    expect(
      collectUnmappableFontFields({
        body: { family: 'Inter', letterSpacing: '0.01em' },
      } as Parameters<typeof collectUnmappableFontFields>[0])
    ).toEqual({ 'design.typeScale.families.body.letterSpacing': '0.01em' })
  })
})
