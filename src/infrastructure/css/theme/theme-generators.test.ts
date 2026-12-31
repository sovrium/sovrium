/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  generateAuthorSvBridge,
  generateDarkColorOverrides,
  generateThemeColors,
} from './theme-color-generators'
import {
  generateThemeFonts,
  generateSpacingScale,
  generateThemeShadows,
  generateThemeBorderRadius,
  generateThemeBreakpoints,
  generateThemeTypeScale,
  generateNarrowTypeScale,
} from './theme-generators'

describe('Theme Generators', () => {
  describe('generateThemeFonts', () => {
    test('should return empty string when fonts is undefined', () => {
      // Given
      const fonts = undefined

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when fonts is empty object', () => {
      // Given
      const fonts = {}

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('')
    })

    test('should generate font family without fallback', () => {
      // Given
      const fonts = {
        sans: {
          family: 'Inter',
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-sans: Inter;')
    })

    test('should generate font family with fallback', () => {
      // Given
      const fonts = {
        sans: {
          family: 'Inter',
          fallback: 'system-ui, sans-serif',
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-sans: Inter, system-ui, sans-serif;')
    })

    test('should include style when not normal', () => {
      // Given
      const fonts = {
        serif: {
          family: 'Georgia',
          style: 'italic' as const,
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-serif: Georgia;\n    --font-serif-style: italic;')
    })

    test('should not include style when normal', () => {
      // Given
      const fonts = {
        serif: {
          family: 'Georgia',
          style: 'normal' as const,
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-serif: Georgia;')
    })

    test('should include transform when not none', () => {
      // Given
      const fonts = {
        heading: {
          family: 'Montserrat',
          transform: 'uppercase' as const,
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe(
        '    --font-heading: Montserrat;\n    --font-heading-transform: uppercase;'
      )
    })

    test('should not include transform when none', () => {
      // Given
      const fonts = {
        heading: {
          family: 'Montserrat',
          transform: 'none' as const,
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-heading: Montserrat;')
    })

    test('should include letter spacing', () => {
      // Given
      const fonts = {
        mono: {
          family: 'Fira Code',
          letterSpacing: '0.05em',
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe('    --font-mono: Fira Code;\n    --font-mono-letter-spacing: 0.05em;')
    })

    test('should generate complete font configuration', () => {
      // Given
      const fonts = {
        display: {
          family: 'Playfair Display',
          fallback: 'serif',
          style: 'italic' as const,
          transform: 'capitalize' as const,
          letterSpacing: '-0.02em',
        },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe(
        '    --font-display: Playfair Display, serif;\n' +
          '    --font-display-style: italic;\n' +
          '    --font-display-transform: capitalize;\n' +
          '    --font-display-letter-spacing: -0.02em;'
      )
    })

    test('should handle multiple font configurations', () => {
      // Given
      const fonts = {
        sans: { family: 'Inter' },
        serif: { family: 'Georgia', style: 'italic' as const },
        mono: { family: 'Fira Code', letterSpacing: '0.1em' },
      }

      // When
      const result = generateThemeFonts(fonts)

      // Then
      expect(result).toBe(
        '    --font-sans: Inter;\n' +
          '    --font-serif: Georgia;\n' +
          '    --font-serif-style: italic;\n' +
          '    --font-mono: Fira Code;\n' +
          '    --font-mono-letter-spacing: 0.1em;'
      )
    })
  })

  describe('generateSpacingScale', () => {
    test('should return empty string when spacing is undefined', () => {
      // Given
      const spacing = undefined

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when spacing is empty object', () => {
      // Given
      const spacing = {}

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe('')
    })

    test('should generate CSS variables for rem values', () => {
      // Given
      const spacing = {
        xs: '0.5rem',
        sm: '1rem',
        md: '1.5rem',
      }

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe(
        '    --spacing-xs: 0.5rem;\n' + '    --spacing-sm: 1rem;\n' + '    --spacing-md: 1.5rem;'
      )
    })

    test('should generate CSS variables for px values', () => {
      // Given
      const spacing = {
        small: '8px',
        medium: '16px',
        large: '24px',
      }

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe(
        '    --spacing-small: 8px;\n' +
          '    --spacing-medium: 16px;\n' +
          '    --spacing-large: 24px;'
      )
    })

    test('should generate CSS variables for em values', () => {
      // Given
      const spacing = {
        tight: '0.5em',
        normal: '1em',
        loose: '2em',
      }

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe(
        '    --spacing-tight: 0.5em;\n' +
          '    --spacing-normal: 1em;\n' +
          '    --spacing-loose: 2em;'
      )
    })

    test('should generate CSS variables for percentage values', () => {
      // Given
      const spacing = {
        half: '50%',
        full: '100%',
      }

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe('    --spacing-half: 50%;\n    --spacing-full: 100%;')
    })

    test('emits every declared step — the schema guarantees each is a length', () => {
      // The ladder refuses a value that is not a length at decode, so nothing
      // is filtered at emit time, a negative step included.
      const spacing = { xs: '0.5rem', neg: '-0.5rem', md: '1.5rem' }

      const result = generateSpacingScale(spacing)

      expect(result).toContain('--spacing-xs: 0.5rem')
      expect(result).toContain('--spacing-neg: -0.5rem')
      expect(result).toContain('--spacing-md: 1.5rem')
    })

    test('should handle decimal values', () => {
      // Given
      const spacing = {
        tiny: '0.25rem',
        small: '0.75rem',
        medium: '1.125rem',
      }

      // When
      const result = generateSpacingScale(spacing)

      // Then
      expect(result).toBe(
        '    --spacing-tiny: 0.25rem;\n' +
          '    --spacing-small: 0.75rem;\n' +
          '    --spacing-medium: 1.125rem;'
      )
    })
  })

  describe('generateThemeShadows', () => {
    test('should return empty string when shadows is undefined', () => {
      // Given
      const shadows = undefined

      // When
      const result = generateThemeShadows(shadows)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when shadows is empty object', () => {
      // Given
      const shadows = {}

      // When
      const result = generateThemeShadows(shadows)

      // Then
      expect(result).toBe('')
    })

    test('should generate CSS variables for single shadow', () => {
      // Given
      const shadows = {
        sm: '0 1px 2px rgba(0, 0, 0, 0.05)',
      }

      // When
      const result = generateThemeShadows(shadows)

      // Then
      expect(result).toBe('    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);')
    })

    test('should generate CSS variables for multiple shadows', () => {
      // Given
      const shadows = {
        sm: '0 1px 2px rgba(0, 0, 0, 0.05)',
        md: '0 4px 6px rgba(0, 0, 0, 0.1)',
        lg: '0 10px 15px rgba(0, 0, 0, 0.1)',
        xl: '0 20px 25px rgba(0, 0, 0, 0.1)',
      }

      // When
      const result = generateThemeShadows(shadows)

      // Then
      expect(result).toBe(
        '    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);\n' +
          '    --shadow-md: 0 4px 6px rgba(0, 0, 0, 0.1);\n' +
          '    --shadow-lg: 0 10px 15px rgba(0, 0, 0, 0.1);\n' +
          '    --shadow-xl: 0 20px 25px rgba(0, 0, 0, 0.1);'
      )
    })

    test('should handle complex shadow values', () => {
      // Given
      const shadows = {
        inset: 'inset 0 2px 4px rgba(0, 0, 0, 0.06)',
        multiple: '0 1px 3px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.24)',
        colored: '0 4px 14px 0 rgba(0, 118, 255, 0.39)',
      }

      // When
      const result = generateThemeShadows(shadows)

      // Then
      expect(result).toBe(
        '    --shadow-inset: inset 0 2px 4px rgba(0, 0, 0, 0.06);\n' +
          '    --shadow-multiple: 0 1px 3px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.24);\n' +
          '    --shadow-colored: 0 4px 14px 0 rgba(0, 118, 255, 0.39);'
      )
    })

    test('should preserve shadow values, writing `none` as a transparent shadow', () => {
      // Given
      const shadows = {
        none: 'none',
        sm: 'NONE ',
        custom: '5px 5px 0 #000',
      }

      // When
      const result = generateThemeShadows(shadows)

      // Then: `none` would invalidate the composed box-shadow list, ring included
      expect(result).toBe(
        '    --shadow-none: 0 0 #0000;\n    --shadow-sm: 0 0 #0000;\n    --shadow-custom: 5px 5px 0 #000;'
      )
    })
  })

  describe('generateThemeBorderRadius', () => {
    test('should return empty string when borderRadius is undefined', () => {
      // Given
      const borderRadius = undefined

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when borderRadius is empty object', () => {
      // Given
      const borderRadius = {}

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe('')
    })

    test('should handle DEFAULT key specially', () => {
      // Given
      const borderRadius = {
        DEFAULT: '0.25rem',
      }

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe('    --radius: 0.25rem;')
    })

    test('should generate CSS variables for named radius values', () => {
      // Given
      const borderRadius = {
        sm: '0.125rem',
        md: '0.375rem',
        lg: '0.5rem',
      }

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe(
        '    --radius-sm: 0.125rem;\n    --radius-md: 0.375rem;\n    --radius-lg: 0.5rem;'
      )
    })

    test('should handle px values', () => {
      // Given
      const borderRadius = {
        small: '2px',
        medium: '4px',
        large: '8px',
      }

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe(
        '    --radius-small: 2px;\n    --radius-medium: 4px;\n    --radius-large: 8px;'
      )
    })

    test('should handle percentage values', () => {
      // Given
      const borderRadius = {
        circle: '50%',
        pill: '9999px',
      }

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe('    --radius-circle: 50%;\n    --radius-pill: 9999px;')
    })

    test('should handle mixed DEFAULT and named values', () => {
      // Given
      const borderRadius = {
        DEFAULT: '0.25rem',
        sm: '0.125rem',
        lg: '0.5rem',
        full: '9999px',
      }

      // When
      const result = generateThemeBorderRadius(borderRadius)

      // Then
      expect(result).toBe(
        '    --radius: 0.25rem;\n' +
          '    --radius-sm: 0.125rem;\n' +
          '    --radius-lg: 0.5rem;\n' +
          '    --radius-full: 9999px;'
      )
    })
  })

  describe('generateThemeBreakpoints', () => {
    test('should return empty string when breakpoints is undefined', () => {
      // Given
      const breakpoints = undefined

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when breakpoints is empty object', () => {
      // Given
      const breakpoints = {}

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe('')
    })

    test('should generate CSS variables for single breakpoint', () => {
      // Given
      const breakpoints = {
        sm: '640px',
      }

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe('    --breakpoint-sm: 640px;')
    })

    test('should generate CSS variables for standard breakpoints', () => {
      // Given
      const breakpoints = {
        sm: '640px',
        md: '768px',
        lg: '1024px',
        xl: '1280px',
        '2xl': '1536px',
      }

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe(
        '    --breakpoint-sm: 640px;\n' +
          '    --breakpoint-md: 768px;\n' +
          '    --breakpoint-lg: 1024px;\n' +
          '    --breakpoint-xl: 1280px;\n' +
          '    --breakpoint-2xl: 1536px;'
      )
    })

    test('should handle em values', () => {
      // Given
      const breakpoints = {
        tablet: '48em',
        desktop: '64em',
        wide: '80em',
      }

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe(
        '    --breakpoint-tablet: 48em;\n' +
          '    --breakpoint-desktop: 64em;\n' +
          '    --breakpoint-wide: 80em;'
      )
    })

    test('should handle custom breakpoint names', () => {
      // Given
      const breakpoints = {
        mobile: '320px',
        phablet: '576px',
        tablet: '768px',
        laptop: '1024px',
        desktop: '1440px',
      }

      // When
      const result = generateThemeBreakpoints(breakpoints)

      // Then
      expect(result).toBe(
        '    --breakpoint-mobile: 320px;\n' +
          '    --breakpoint-phablet: 576px;\n' +
          '    --breakpoint-tablet: 768px;\n' +
          '    --breakpoint-laptop: 1024px;\n' +
          '    --breakpoint-desktop: 1440px;'
      )
    })
  })
})

describe('generateThemeTypeScale', () => {
  test('emits nothing for an absent scale', () => {
    expect(generateThemeTypeScale(undefined)).toBe('')
  })

  test('emits nothing for a scale with no declared steps', () => {
    expect(generateThemeTypeScale({})).toBe('')
  })

  test('emits the size as the bare `--text-{step}` Tailwind token', () => {
    expect(generateThemeTypeScale({ h1: { size: '3rem' } })).toContain('--text-h1: 3rem;')
  })

  test('emits each optional member as its Tailwind MODIFIER, so `text-h1` carries them', () => {
    const css = generateThemeTypeScale({
      h1: { size: '3rem', lineHeight: 1.1, weight: 700, letterSpacing: '-0.02em' },
    })
    expect(css).toContain('--text-h1--line-height: 1.1;')
    expect(css).toContain('--text-h1--font-weight: 700;')
    expect(css).toContain('--text-h1--letter-spacing: -0.02em;')
  })

  test('omits a modifier the author did not declare, rather than inventing a default', () => {
    const css = generateThemeTypeScale({ body: { size: '1rem' } })
    expect(css).toBe('    --text-body: 1rem;')
  })

  /**
   * `font` resolves THROUGH `--font-{category}` rather than inlining the family.
   * The binding is the point: a step reading `font: 'title'` follows the title
   * face wherever the author retunes it, whereas an inlined `'Bely Display'`
   * would be a copy that goes stale silently.
   */
  test('binds `font` to the face variable instead of inlining the family', () => {
    expect(generateThemeTypeScale({ h1: { size: '3rem', font: 'title' } })).toContain(
      '--text-h1--font-family: var(--font-title);'
    )
  })

  /**
   * LADDER ORDER, NOT AUTHORING ORDER. A type scale read out of order is not a
   * scale — it is a list of sizes with the relationship between them removed.
   * The authoring order below is deliberately scrambled.
   */
  test('emits steps largest-first regardless of the order the author wrote them', () => {
    const css = generateThemeTypeScale({
      caption: { size: '0.8rem' },
      h1: { size: '3rem' },
      display: { size: '4rem' },
      body: { size: '1rem' },
    })
    const order = css
      .split('\n')
      .map((line) => line.trim().split(':')[0])
      .filter((name): name is string => name !== undefined)
    expect(order).toEqual(['--text-display', '--text-h1', '--text-body', '--text-caption'])
  })

  /**
   * `theme.fonts.*.size` and `.lineHeight` reach no CSS variable at all; the
   * type scale's equivalents DO. A positive control on both sides:
   * `generateThemeFonts` emits the family and NOT the leading, while
   * `generateThemeTypeScale` emits both.
   */
  test('emits the size and the line height, which the font fields never do', () => {
    const inert = generateThemeFonts({ body: { family: 'Inter', size: '16px', lineHeight: '1.5' } })
    expect(inert).toContain('--font-body:')
    expect(inert).not.toContain('16px')
    expect(inert).not.toContain('1.5')

    const scale = generateThemeTypeScale({ body: { size: '16px', lineHeight: 1.5 } })
    expect(scale).toContain('--text-body: 16px;')
    expect(scale).toContain('--text-body--line-height: 1.5;')
  })
})

describe('generateNarrowTypeScale', () => {
  test('emits nothing when no step declares a narrow size', () => {
    expect(generateNarrowTypeScale(undefined)).toBe('')
    expect(generateNarrowTypeScale({ h1: { size: '3rem', lineHeight: 1.1 } })).toBe('')
  })

  test('rebinds only the steps that declare one, below Tailwind’s own sm by default', () => {
    const css = generateNarrowTypeScale({
      display: { size: '56px', lineHeight: 1.25, below: { sm: { size: '40px', lineHeight: 1.4 } } },
      h1: { size: '44px', lineHeight: 1.15 },
      h2: { size: '2rem', below: { sm: { size: '1.5rem' } } },
    })
    expect(css).toBe(
      [
        '@media (width < 40rem) {',
        '    :root {',
        '      --text-display: 40px;',
        '      --text-display--line-height: 1.4;',
        '      --text-h2: 1.5rem;',
        '    }',
        '  }',
      ].join('\n')
    )
    expect(css).not.toContain('--text-h1')
  })

  test('reads the app’s own sm breakpoint when it declares one', () => {
    const css = generateNarrowTypeScale(
      { body: { size: '17px', below: { sm: { size: '16px' } } } },
      { sm: '600px', md: '900px' }
    )
    expect(css.startsWith('@media (width < 600px) {')).toBe(true)
  })
})

/** Any `;`, `{` or `}` not escaped by a backslash, past the declaration's own `;`. */
const leaks = (css: string): boolean =>
  css
    .split('\n')
    .some((line) => /(?<!\\)(?:\\\\)*[{}]/.test(line) || line.split(/(?<!\\);/).length > 2)

describe('a crafted design value cannot leave its declaration', () => {
  /** A value written to close its declaration and the block around it. */
  const BREAKOUT = '1px; } body { display: none } :root { --x: 1'
  test('font families, styles and tracking', () => {
    const css = generateThemeFonts({
      sans: { family: 'Inter; } body { display: none } :root {', letterSpacing: BREAKOUT },
    } as never)
    expect(css).toContain('--font-sans: Inter\\3b  \\7d  body')
    expect(leaks(css)).toBe(false)
  })

  test('spacing, elevation, radius and breakpoint ladders', () => {
    const css = [
      generateSpacingScale({ md: BREAKOUT } as never),
      generateThemeShadows({ md: BREAKOUT } as never),
      generateThemeBorderRadius({ md: BREAKOUT } as never),
      generateThemeBreakpoints({ md: BREAKOUT } as never),
    ].join('\n')
    expect(css.split('\n')).toHaveLength(4)
    expect(leaks(css)).toBe(false)
  })

  test('type-scale steps', () => {
    const css = generateThemeTypeScale({ h1: { size: BREAKOUT, letterSpacing: BREAKOUT } } as never)
    expect(leaks(css)).toBe(false)
  })

  test('colours, on both the utility and the role-variable channel', () => {
    const colors = { primary: BREAKOUT, border: BREAKOUT } as never
    const css = [
      generateThemeColors(colors),
      generateAuthorSvBridge(colors),
      generateDarkColorOverrides(colors),
    ].join('\n')
    expect(css).not.toContain('display: none }')
    expect(css.match(/(?<!\\)\}/g)?.length).toBe(2)
  })

  test('a valid design writes byte-identical declarations', () => {
    expect(
      generateThemeFonts({
        sans: { family: '"Inter Tight"', fallback: 'system-ui, sans-serif' },
      } as never)
    ).toBe('    --font-sans: "Inter Tight", system-ui, sans-serif;')
    expect(generateThemeShadows({ md: '0 1px 2px 0 rgb(0 0 0 / 0.05)' } as never)).toBe(
      '    --shadow-md: 0 1px 2px 0 rgb(0 0 0 / 0.05);'
    )
  })
})
