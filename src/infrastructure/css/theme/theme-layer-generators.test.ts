/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  extractThemeFontFlags,
  extractTitleFontProperties,
  buildBodyClasses,
  buildHeadingClasses,
  buildLinkClasses,
  buildFocusVisibleClasses,
  buildHeadingStyleProperties,
  generateHeadingStyles,
  generateBaseLayer,
  HEADING_DEFAULT_TRACKING_DECLARATION,
  HEADING_DEFAULT_WEIGHT_DECLARATION,
  type TitleFontConfig,
} from './theme-layer-generators'
import type { Design } from '@/domain/models/app/design'

describe('Design Layer Generators', () => {
  describe('extractThemeFontFlags', () => {
    test('extracts font flags when design has all fonts', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
            },
            body: {
              family: 'Open Sans',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const flags = extractThemeFontFlags(design)

      expect(flags.hasTitleFont).toBe(true)
      expect(flags.hasBodyFont).toBe(true)
    })

    test('returns false for missing fonts', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const flags = extractThemeFontFlags(design)

      expect(flags.hasTitleFont).toBe(true)
      expect(flags.hasBodyFont).toBe(false)
    })

    test('returns all false when design has no fonts', () => {
      const design: Design = {}

      const flags = extractThemeFontFlags(design)

      expect(flags.hasTitleFont).toBe(false)
      expect(flags.hasBodyFont).toBe(false)
    })

    test('returns all false when design is undefined', () => {
      const flags = extractThemeFontFlags(undefined)

      expect(flags.hasTitleFont).toBe(false)
      expect(flags.hasBodyFont).toBe(false)
    })
  })

  describe('extractTitleFontProperties', () => {
    test('extracts title font properties when defined', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
              style: 'italic',
              transform: 'uppercase',
              letterSpacing: '0.05em',
            },
          },
        },
      }

      const props = extractTitleFontProperties(design)

      expect(props).toBeDefined()
      expect(props?.style).toBe('italic')
      expect(props?.transform).toBe('uppercase')
      expect(props?.letterSpacing).toBe('0.05em')
    })

    test('returns undefined when design has no title font', () => {
      const design: Design = {
        typeScale: {
          families: {
            body: {
              family: 'Open Sans',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const props = extractTitleFontProperties(design)

      expect(props).toBeUndefined()
    })

    test('returns undefined when design is undefined', () => {
      const props = extractTitleFontProperties(undefined)

      expect(props).toBeUndefined()
    })

    test('returns undefined when title font is not an object', () => {
      const design = {
        fonts: {
          title: 'not-an-object',
        },
      } as unknown as Design

      const props = extractTitleFontProperties(design)

      expect(props).toBeUndefined()
    })
  })

  describe('buildBodyClasses', () => {
    test('always uses the canonical fg text token', () => {
      const classes = buildBodyClasses(false)

      expect(classes).toContain('text-foreground')
      expect(classes).toContain('antialiased')
      expect(classes).toContain('font-sans')
      expect(classes).not.toContain('text-text')
    })

    test('paints the page in the canonical background token', () => {
      expect(buildBodyClasses(false)).toContain('bg-background')
      expect(buildBodyClasses(true)).toContain('bg-background')
    })

    test('uses font-body when hasBodyFont is true', () => {
      const classes = buildBodyClasses(true)

      expect(classes).toContain('font-body')
      expect(classes).toContain('antialiased')
      expect(classes).toContain('text-foreground')
    })
  })

  describe('buildHeadingClasses', () => {
    test('always uses the canonical fg text token', () => {
      const classes = buildHeadingClasses(false, false)

      expect(classes).toContain('text-foreground')
      expect(classes).toContain('font-sans')
      expect(classes).not.toContain('tracking-tight')
      expect(classes).not.toContain('text-text')
    })

    test('uses font-title when hasTitleFont is true', () => {
      const classes = buildHeadingClasses(true, false)

      expect(classes).toContain('font-title')
      expect(classes).not.toContain('tracking-tight')
      expect(classes).toContain('text-foreground')
    })

    test('follows the body face when the design names no title face', () => {
      const classes = buildHeadingClasses(false, true)

      expect(classes).toContain('font-body')
      expect(classes).not.toContain('font-sans')
    })

    test('the title face wins over the body face', () => {
      const classes = buildHeadingClasses(true, true)

      expect(classes).toContain('font-title')
      expect(classes).not.toContain('font-body')
    })
  })

  describe('buildLinkClasses', () => {
    test('always uses canonical primary tokens (no literal fallback)', () => {
      const classes = buildLinkClasses()

      expect(classes).toContain('transition-colors')
      expect(classes).toContain('text-primary')
      expect(classes).toContain('hover:text-primary-hover')
      expect(classes).not.toContain('text-blue-600')
    })
  })

  describe('buildFocusVisibleClasses', () => {
    test('the ring sits on the edge, with no offset band of the page ground around it', () => {
      const classes = buildFocusVisibleClasses()

      // An offset paints a band of the page's background between the element
      // and its ring: a strip of white around a control on a muted surface,
      // and a halo beside an author's own focus outline. The ring is drawn on
      // the element's edge, in the ring colour, and nothing else.
      expect(classes).toEqual(['ring-2', 'ring-ring'])
      expect(classes.some((name) => name.startsWith('ring-offset'))).toBe(false)
    })
  })

  describe('buildHeadingStyleProperties', () => {
    test('includes font-style property when style is not normal', () => {
      const titleFont: TitleFontConfig = {
        style: 'italic',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).toContain('font-style: var(--font-title-style);')
    })

    test('excludes font-style property when style is normal', () => {
      const titleFont: TitleFontConfig = {
        style: 'normal',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).not.toContain('font-style')
    })

    test('includes text-transform property when transform is not none', () => {
      const titleFont: TitleFontConfig = {
        transform: 'uppercase',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).toContain('text-transform: var(--font-title-transform);')
    })

    test('excludes text-transform property when transform is none', () => {
      const titleFont: TitleFontConfig = {
        transform: 'none',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).not.toContain('text-transform')
    })

    test('includes letter-spacing property when defined', () => {
      const titleFont: TitleFontConfig = {
        letterSpacing: '0.05em',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).toContain('letter-spacing: var(--font-title-letter-spacing);')
    })

    test('combines multiple style properties', () => {
      const titleFont: TitleFontConfig = {
        style: 'italic',
        transform: 'uppercase',
        letterSpacing: '0.05em',
      }

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).toHaveLength(3)
      expect(props).toContain('font-style: var(--font-title-style);')
      expect(props).toContain('text-transform: var(--font-title-transform);')
      expect(props).toContain('letter-spacing: var(--font-title-letter-spacing);')
    })

    test('returns empty array when titleFont is undefined', () => {
      const props = buildHeadingStyleProperties(undefined)

      expect(props).toHaveLength(0)
    })

    test('returns empty array when no style properties set', () => {
      const titleFont: TitleFontConfig = {}

      const props = buildHeadingStyleProperties(titleFont)

      expect(props).toHaveLength(0)
    })
  })

  describe('generateHeadingStyles', () => {
    test('generates styles with only base classes', () => {
      const classes = ['font-sans', 'font-semibold', 'tracking-tight']
      const props: readonly string[] = []

      const result = generateHeadingStyles(classes, props)

      expect(result).toBe('@apply font-sans font-semibold tracking-tight;')
    })

    test('generates styles with base classes and additional properties', () => {
      const classes = ['font-title', 'font-semibold']
      const props = ['font-style: var(--font-title-style);', 'text-transform: uppercase;']

      const result = generateHeadingStyles(classes, props)

      expect(result).toContain('@apply font-title font-semibold;')
      expect(result).toContain('font-style: var(--font-title-style);')
      expect(result).toContain('text-transform: uppercase;')
    })
  })

  describe('generateBaseLayer', () => {
    test('draws the search clear control in theme tokens, not the native cross', () => {
      const result = generateBaseLayer(undefined)

      expect(result).toContain('input[type="search"]::-webkit-search-cancel-button {')
      expect(result).toContain('-webkit-appearance: none;')
      expect(result).toContain('background-color: var(--color-muted-foreground);')
      expect(result).toContain('::-webkit-search-cancel-button:hover {')
      expect(result).toContain('background-color: var(--color-foreground);')
      expect(result).toContain('data:image/svg+xml,%3Csvg')
      expect(result).not.toContain('base64')
    })

    test('generates base layer with default styles', () => {
      const result = generateBaseLayer(undefined)

      expect(result).toContain('@layer base')
      expect(result).toContain('body {')
      expect(result).toContain('font-sans')
      expect(result).toContain('antialiased')
      expect(result).toContain('h1,')
      expect(result).toContain('a {')
    })

    test('sets the heading default weight without the font-weight utility variable', () => {
      const result = generateBaseLayer(undefined)

      // `font-semibold` would set --tw-font-weight, which a `text-{step}`
      // utility reads before the step's own weight, so it must not be applied
      expect(result).toContain(HEADING_DEFAULT_WEIGHT_DECLARATION)
      expect(result).not.toContain('font-semibold')
      expect(buildHeadingClasses(true, true)).not.toContain('font-semibold')
    })

    test('sets the heading default tracking without the tracking utility variable', () => {
      const result = generateBaseLayer(undefined)

      // `tracking-tight` would set --tw-tracking, which a `text-{step}`
      // utility reads before the step's own letter spacing, so it must not be applied
      expect(result).toContain(HEADING_DEFAULT_TRACKING_DECLARATION)
      expect(result).not.toMatch(/@apply[^;]*\btracking-tight\b/)
      expect(buildHeadingClasses(true, true)).not.toContain('tracking-tight')
    })

    test('always applies the canonical fg text token', () => {
      const result = generateBaseLayer(undefined)

      expect(result).toContain('text-foreground')
      expect(result).not.toContain('text-text')
    })

    test('applies title font when design defines it', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const result = generateBaseLayer(design)

      expect(result).toContain('font-title')
    })

    test('applies body font when design defines it', () => {
      const design: Design = {
        typeScale: {
          families: {
            body: {
              family: 'Open Sans',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const result = generateBaseLayer(design)

      expect(result).toContain('font-body')
    })

    test('always applies canonical primary tokens to links', () => {
      const result = generateBaseLayer(undefined)

      expect(result).toContain('text-primary')
      expect(result).toContain('hover:text-primary-hover')
      expect(result).not.toContain('text-blue-600')
    })

    test('includes heading style properties when title font has them', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
              style: 'italic',
              transform: 'uppercase',
              letterSpacing: '0.05em',
            },
          },
        },
      }

      const result = generateBaseLayer(design)

      expect(result).toContain('font-style: var(--font-title-style);')
      expect(result).toContain('text-transform: var(--font-title-transform);')
      expect(result).toContain('letter-spacing: var(--font-title-letter-spacing);')
    })

    test('generates complete base layer with all design options', () => {
      const design: Design = {
        typeScale: {
          families: {
            title: {
              family: 'Montserrat',
              fallback: 'sans-serif',
              style: 'italic',
            },
            body: {
              family: 'Open Sans',
              fallback: 'sans-serif',
            },
          },
        },
      }

      const result = generateBaseLayer(design)

      // Body styles
      expect(result).toContain('body {')
      expect(result).toContain('font-body')
      expect(result).toContain('text-foreground')

      // Heading styles
      expect(result).toContain('h1,')
      expect(result).toContain('font-title')
      expect(result).toContain('font-style: var(--font-title-style);')

      // Link styles
      expect(result).toContain('a {')
      expect(result).toContain('text-primary')
      expect(result).toContain('hover:text-primary-hover')
    })
  })
})
