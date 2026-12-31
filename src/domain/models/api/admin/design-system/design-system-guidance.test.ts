/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { inertDeclarationSchema, sovriumDesignExtensionSchema } from './design-system-guidance'

describe('the Sovrium guidance extension', () => {
  test('carries principles, voice, colour roles and component guidance', () => {
    const result = decodeSafe(sovriumDesignExtensionSchema)({
      principles: ['Restraint over ornament'],
      voice: {
        personality: ['warm', 'direct'],
        pronoun: 'tu',
        prefer: ['Lead a CTA with its verb.'],
        avoid: ['No exclamation marks in product chrome.'],
        tone: { error: 'State the constraint, then offer two ways forward.' },
      },
      colorRoles: { signature: { usage: 'One accent per viewport.', pairsWith: 'signature-fg' } },
      components: { 'section-header': { usage: 'A titled band.' } },
    })

    expect(result.success).toBe(true)
  })

  test('carries a colour role that resolves to its own light and dark values', () => {
    const result = decodeSafe(sovriumDesignExtensionSchema)({
      colorRoles: { primary: { value: '#1f7d38', dark: '#3fa35a', usage: 'Primary actions.' } },
    })

    expect(result.success).toBe(true)
  })

  test('records an inert declaration with its path, value and reason', () => {
    // The single `design` key design's honest representation: the value is NOT in the token tree, so
    // no consumer can act on it, but the author still learns Sovrium received
    // the declaration and did nothing with it.
    const result = decodeSafe(inertDeclarationSchema)({
      path: 'theme.fonts.body.lineHeight',
      declared: '1.9',
      reason: 'generateThemeFonts never reads lineHeight; it reaches no CSS variable.',
    })

    expect(result.success).toBe(true)
  })

  test('an inert declaration must state a reason — an unexplained omission is not honest', () => {
    expect(
      decodeSafe(inertDeclarationSchema)({ path: 'theme.fonts.body.lineHeight', declared: '1.9' })
        .success
    ).toBe(false)
  })

  test('rejects an unknown extension field', () => {
    expect(
      decodeSafe(sovriumDesignExtensionSchema)({ principles: [], envValues: { SECRET: 'x' } })
        .success
    ).toBe(false)
  })
})

const ext = (value: Record<string, unknown>) => decodeSafe(sovriumDesignExtensionSchema)(value)

describe('the charter guidance layer', () => {
  test('carries a logo with its placement rules', () => {
    expect(
      ext({
        logo: {
          src: '/logos/wordmark-dark.svg',
          srcDark: '/logos/wordmark-light.svg',
          alt: 'Acme',
          clearSpace: 'Equal to the mark height.',
          minWidth: '96px',
          misuse: ['Never re-colour the mark.'],
        },
      }).success
    ).toBe(true)
  })

  test('requires a logo to carry both a source and an accessible name', () => {
    expect(ext({ logo: { src: '/logo.svg' } }).success).toBe(false)
    expect(ext({ logo: { alt: 'Acme' } }).success).toBe(false)
  })

  test('carries imagery rules, every section optional', () => {
    expect(ext({ imagery: { iconSet: 'Lucide' } }).success).toBe(true)
    expect(
      ext({
        imagery: {
          principles: ['Show the product working.'],
          photography: ['No stock photography.'],
          iconSet: 'Lucide',
          patterns: ['Paper grain at 4%.'],
        },
      }).success
    ).toBe(true)
  })

  test('refuses an invented guidance section', () => {
    expect(ext({ illustration: ['Line art.'] }).success).toBe(false)
  })
})
