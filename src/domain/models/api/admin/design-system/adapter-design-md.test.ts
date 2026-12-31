/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  DESIGN_MD_COMPONENT_PROPERTIES,
  DESIGN_MD_SECTIONS,
  designMdFrontMatterSchema,
} from './adapter-design-md'

/** The front matter the format documents, transcribed. */
const FORMAT_SAMPLE = {
  name: 'Atelier',
  description: 'A quiet editorial system',
  colors: { primary: '#b8422e', 'neutral-bg': '#faf7f2' },
  typography: {
    display: {
      fontFamily: 'Cormorant Garamond, Georgia, serif',
      fontSize: '4.5rem',
      fontWeight: 300,
      lineHeight: 1,
      letterSpacing: '0em',
    },
    body: { fontFamily: 'Inter, sans-serif', fontSize: '1rem' },
  },
  rounded: { sm: '4px', md: '8px' },
  spacing: { sm: '8px', md: '16px' },
  components: {
    'button-primary': {
      backgroundColor: '{colors.primary}',
      textColor: '{colors.neutral-bg}',
      rounded: '{rounded.sm}',
      padding: '16px 48px',
    },
    'button-primary-hover': { backgroundColor: '{colors.primary-deep}' },
  },
}

const decode = decodeSafe(designMdFrontMatterSchema)

describe('designMdFrontMatterSchema', () => {
  test('decodes the format sample', () => {
    expect(decode(FORMAT_SAMPLE).success).toBe(true)
  })

  test('decodes empty groups and a weight written as a string', () => {
    const sparse = {
      ...FORMAT_SAMPLE,
      typography: { body: { fontWeight: '400', lineHeight: '1.5' } },
      rounded: {},
      spacing: {},
      components: {},
    }
    expect(decode(sparse).success).toBe(true)
  })

  test('refuses a top-level group the format does not have', () => {
    expect(decode({ ...FORMAT_SAMPLE, motion: { fast: '150ms' } }).success).toBe(false)
    expect(decode({ ...FORMAT_SAMPLE, shadows: {} }).success).toBe(false)
  })

  test('refuses a component property outside the eight', () => {
    const shadowed = {
      ...FORMAT_SAMPLE,
      components: { card: { backgroundColor: '{colors.card}', boxShadow: '0 1px 2px #0002' } },
    }
    expect(decode(shadowed).success).toBe(false)
  })

  test('refuses a missing key and an empty name', () => {
    const { components: _components, ...withoutComponents } = FORMAT_SAMPLE
    expect(decode(withoutComponents).success).toBe(false)
    expect(decode({ ...FORMAT_SAMPLE, name: '' }).success).toBe(false)
  })

  test('refuses a colour that is not a string', () => {
    expect(decode({ ...FORMAT_SAMPLE, colors: { primary: { hex: '#b8422e' } } }).success).toBe(
      false
    )
  })

  test('names the eight component properties and the eight sections in order', () => {
    expect(DESIGN_MD_COMPONENT_PROPERTIES).toHaveLength(8)
    expect(DESIGN_MD_SECTIONS.map((section) => section.heading)).toEqual([
      'Overview',
      'Colors',
      'Typography',
      'Layout',
      'Elevation & Depth',
      'Shapes',
      'Components',
      "Do's and Don'ts",
    ])
  })
})
