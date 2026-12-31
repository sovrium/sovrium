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
  generateSidebarRoleFollowers,
  generateThemeColors,
} from './theme-color-generators'

describe('Theme Colour Generators', () => {
  describe('generateThemeColors', () => {
    test('should return empty string when colors is undefined', () => {
      // Given
      const colors = undefined

      // When
      const result = generateThemeColors(colors)

      // Then
      expect(result).toBe('')
    })

    test('should return empty string when colors is empty object', () => {
      // Given
      const colors = {}

      // When
      const result = generateThemeColors(colors)

      // Then
      expect(result).toBe('')
    })

    test('should generate CSS variables for single color', () => {
      // Given
      const colors = {
        primary: '#3B82F6',
      }

      // When
      const result = generateThemeColors(colors)

      // Then — primary also gets auto-generated foreground companion
      expect(result).toBe(
        '    --color-primary: #3B82F6;\n' + '    --color-primary-foreground: #ffffff;'
      )
    })

    test('should generate CSS variables for multiple colors', () => {
      // Given
      const colors = {
        primary: '#3B82F6',
        secondary: '#10B981',
        accent: '#F59E0B',
      }

      // When
      const result = generateThemeColors(colors)

      // Then — a readable foreground companion for each semantic colour: white
      // on the blue, near-black on the emerald and the amber, where white
      // falls under 3:1
      expect(result).toBe(
        '    --color-primary: #3B82F6;\n' +
          '    --color-secondary: #10B981;\n' +
          '    --color-accent: #F59E0B;\n' +
          '    --color-primary-foreground: #ffffff;\n' +
          '    --color-secondary-foreground: #09090b;\n' +
          '    --color-accent-foreground: #09090b;'
      )
    })

    test('should handle various color formats', () => {
      // Given
      const colors = {
        rgb: 'rgb(255, 0, 0)',
        rgba: 'rgba(255, 0, 0, 0.5)',
        hsl: 'hsl(0, 100%, 50%)',
        hex: '#FF0000',
        named: 'red',
      }

      // When
      const result = generateThemeColors(colors)

      // Then
      expect(result).toBe(
        '    --color-rgb: rgb(255, 0, 0);\n' +
          '    --color-rgba: rgba(255, 0, 0, 0.5);\n' +
          '    --color-hsl: hsl(0, 100%, 50%);\n' +
          '    --color-hex: #FF0000;\n' +
          '    --color-named: red;'
      )
    })
  })

  describe('generateAuthorSvBridge', () => {
    test('returns empty string when colors is undefined', () => {
      expect(generateAuthorSvBridge(undefined)).toBe('')
    })

    test('returns empty string when colors is empty object', () => {
      expect(generateAuthorSvBridge({})).toBe('')
    })

    test('writes the shadcn variable for an authored primary, and no retired --sv-* spelling', () => {
      // Direct emission of the role variable bypasses the `--color-X ↔ --X`
      // cascade cycle. There is no `--sv-primary` spelling: nothing reads one,
      // so none is written.
      const result = generateAuthorSvBridge({ primary: '#c45d3f' })
      expect(result).toContain('--primary: #c45d3f;')
      expect(result).not.toContain('--sv-primary:')
      expect(result.startsWith(':root {')).toBe(true)
      expect(result.endsWith('  }')).toBe(true)
    })

    test('maps muted and muted-foreground onto their shadcn variables only', () => {
      const result = generateAuthorSvBridge({
        muted: '#f5f5f4',
        'muted-foreground': '#737370',
      })
      expect(result).toContain('--muted: #f5f5f4;')
      expect(result).toContain('--muted-foreground: #737370;')
      // The one `--sv-*` line is the subtle ink derived from the declared muted ink.
      expect(result.match(/--sv-[\w-]+/g)).toEqual(['--sv-fg-subtle'])
    })

    test('maps semantic singles to -solid slot (success/warning/error/info/destructive)', () => {
      // v1 contract: author 'success' overrides ONLY the -solid slot; the
      // -bg / -border / -fg ramp slots stay defaulted (partial override).
      const result = generateAuthorSvBridge({
        success: '#16a34a',
        warning: '#eab308',
        error: '#dc2626',
        destructive: '#dc2626',
        info: '#2563eb',
      })
      // The three status roles base-nova does not declare keep their Sovrium
      // extension token; `error`/`destructive` have shadcn's `--destructive`.
      expect(result).toContain('--sv-success-solid: #16a34a;')
      expect(result).toContain('--sv-warning-solid: #eab308;')
      expect(result).toContain('--sv-info-solid: #2563eb;')
      expect(result).toContain('--destructive: #dc2626;')
      expect(result).not.toContain('--sv-error-solid:')
    })

    test('writes --background and --foreground for background/foreground authoring', () => {
      const result = generateAuthorSvBridge({
        background: '#ffffff',
        foreground: '#0a0a0a',
      })
      expect(result).toContain('--background: #ffffff;')
      expect(result).toContain('--foreground: #0a0a0a;')
      // The one `--sv-*` line is the subtle ink derived from the declared ground.
      expect(result.match(/--sv-[\w-]+/g)).toEqual(['--sv-fg-subtle'])
    })

    test('writes the extension token for a role shadcn does not declare', () => {
      const result = generateAuthorSvBridge({ 'primary-hover': '#a14a30' })
      expect(result).toContain('--sv-primary-hover: #a14a30;')
    })

    test('skips author keys without an --sv-* mapping', () => {
      // 'gray-500' and 'accent' have no v1 role slot — they exit the
      // bridge as plain `--color-*` only. Only the empty :root would be emitted
      // if NONE of the keys mapped, so we expect '' here.
      expect(generateAuthorSvBridge({ 'gray-500': '#888888' })).toBe('')
    })

    test('repaints the shadcn variable of each key and writes no retired spelling', () => {
      const result = generateAuthorSvBridge({
        accent: '#0ea5e9',
        card: '#fafafa',
      })
      expect(result).toContain('--card: #fafafa;')
      expect(result).not.toContain('--sv-bg-raised')
      expect(result).toContain('--accent: #0ea5e9;')
      expect(result).not.toContain('--sv-accent')
    })

    test('does NOT bridge a retired accent key — it has no role to override', () => {
      // `warmth` is an ordinary author colour key with no `--sv-*` counterpart,
      // exactly like `accent` or `secondary`, so it must not synthesise a
      // bridge line. `generateThemeColors` emits `--color-warmth` through the
      // generic author-key path, so `bg-warmth` / `text-warmth` work.
      const result = generateAuthorSvBridge({ warmth: '#c97a4a' })
      expect(result).not.toContain('--sv-warmth')
    })

    test('emits multiple bridges in deterministic source order', () => {
      // Source order = Object.entries order. Verify output is a single
      // :root block of the shadcn variables, and that authored entries keep
      // their source order.
      const result = generateAuthorSvBridge({
        primary: '#c45d3f',
        background: '#fafaf7',
      })
      const lines = result.split('\n')
      expect(lines).toEqual([
        ':root {',
        '    --primary: #c45d3f;',
        '    --background: #fafaf7;',
        expect.stringMatching(/^ {4}--sv-primary-hover: oklch\(/),
        expect.stringMatching(/^ {4}--sv-primary-active: oklch\(/),
        '    --primary-foreground: #ffffff;',
        expect.stringMatching(/^ {4}--sv-fg-subtle: #[0-9A-F]{6};$/),
        '  }',
      ])
    })

    test('derives the subtle ink from a declared ground or muted ink, and from nothing else', () => {
      expect(generateAuthorSvBridge({ primary: '#c45d3f' })).not.toContain('--sv-fg-subtle')
      expect(
        generateAuthorSvBridge({ background: '#e6e1da', 'foreground-subtle': '#6b6b6b' })
      ).toContain('--sv-fg-subtle: #6b6b6b;')
      expect(generateDarkColorOverrides({ background: '#2a2523' })).toMatch(
        /--sv-fg-subtle: #[0-9A-F]{6};/
      )
      expect(generateDarkColorOverrides({ primary: '#e07a5f' })).not.toContain('--sv-fg-subtle')
    })

    test('writes the derived foreground ink to the shadcn variable too', () => {
      // One ink for both channels: a cream accent reads in near-black on
      // `--accent-foreground` exactly as on `--color-accent-foreground`.
      expect(generateAuthorSvBridge({ accent: '#f3ead8' })).toContain(
        '--accent-foreground: #09090b;'
      )
      expect(generateThemeColors({ accent: '#f3ead8' })).toContain(
        '--color-accent-foreground: #09090b;'
      )
    })

    test('derives the hover and pressed shades from a declared primary', () => {
      const result = generateAuthorSvBridge({ primary: 'oklch(0.5 0.1 40)' })
      expect(result).toContain('--sv-primary-hover: oklch(0.567 0.1 40);')
      expect(result).toContain('--sv-primary-active: oklch(0.435 0.1 40);')
    })

    test('keeps a declared hover shade instead of deriving one', () => {
      const result = generateAuthorSvBridge({ primary: '#c45d3f', 'primary-hover': '#000000' })
      expect(result).toContain('--sv-primary-hover: #000000;')
      expect(result).not.toContain('--sv-primary-hover: oklch(')
    })

    test('never re-points a chart slot at the authored primary', () => {
      // The series is five hues held at one lightness and one chroma, which is
      // what makes them read as peers instead of as a ranking. Dropping an
      // arbitrary brand colour into slot 1 breaks that plane, so the bridge
      // leaves the palette entirely alone. Paired with a positive assertion so
      // this cannot pass on a bridge that emits nothing at all.
      const result = generateAuthorSvBridge({ primary: '#c45d3f' })
      expect(result).toContain('--primary: #c45d3f;')
      expect(result).not.toContain('--chart-')
    })
  })

  describe('generateDarkColorOverrides', () => {
    test('should return empty string when darkColors is undefined', () => {
      expect(generateDarkColorOverrides(undefined)).toBe('')
    })

    test('should return empty string when darkColors is empty', () => {
      expect(generateDarkColorOverrides({})).toBe('')
    })

    test('should key the block off the html-prefixed dark selector', () => {
      // The `html` prefix lifts specificity to (0,1,1) so the block beats every
      // `:root` (0,1,0) — including the ones Tailwind emits AFTER it. A bare
      // `.dark {}` would be silently masked. See generateDarkColorOverrides.
      const result = generateDarkColorOverrides({ signature: '#6b7f5e' })
      expect(result.split('\n')[0]).toBe("html:is(.dark, [data-theme='dark']) {")
      expect(result).not.toContain('.dark {')
    })

    test('should emit the utility channel for every authored dark key', () => {
      const result = generateDarkColorOverrides({
        signature: '#6b7f5e',
        'signature-fg': '#b9c9ab',
      })
      expect(result).toContain('    --color-signature: #6b7f5e;')
      expect(result).toContain('    --color-signature-fg: #b9c9ab;')
    })

    test('should ALSO emit the role variable for keys with a shadcn variable', () => {
      // Both channels, or the `bg-background` utility and a reader of
      // `--background` disagree in dark mode.
      const result = generateDarkColorOverrides({ background: '#0d1b2a' })
      expect(result).toContain('    --color-background: #0d1b2a;')
      expect(result).toContain('    --background: #0d1b2a;')
      expect(result).not.toContain('--sv-bg')
    })

    test('should emit no --sv-* line for a non-role key', () => {
      const result = generateDarkColorOverrides({ signature: '#6b7f5e' })
      expect(result).toContain('--color-signature:')
      expect(result).not.toContain('--sv-')
    })

    test('should mirror an authored dark border onto --sv-border-strong', () => {
      const result = generateDarkColorOverrides({ border: '#4a5c3f' })
      expect(result).toContain('    --sv-border-strong: #4a5c3f;')
    })

    test('should leave the chart palette alone on the dark scheme too', () => {
      // Symmetric with the light bridge: neither scheme derives a chart slot
      // from the authored primary. Paired with a positive assertion so an
      // empty dark block could not satisfy the absence on its own.
      const result = generateDarkColorOverrides({ primary: '#93b4fd' })
      expect(result).toContain('    --primary: #93b4fd;')
      expect(result).not.toContain('--chart-')
    })

    test('should not override an explicitly authored border-strong', () => {
      const result = generateDarkColorOverrides({
        border: '#4a5c3f',
        'border-strong': '#6b7f5e',
      })
      expect(result).not.toContain('--sv-border-strong: #4a5c3f;')
    })

    test('should NOT derive the light path companions under the dark selector', () => {
      // generateThemeColors derives `#ffffff` foregrounds and a `#09090b`
      // foreground-for-background. Both are light-surface derivations; the
      // second would put near-black body text on a dark page.
      const result = generateDarkColorOverrides({
        primary: '#6b7f5e',
        background: '#0d1b2a',
      })
      expect(result).not.toContain('#ffffff')
      expect(result).not.toContain('#09090b')
      expect(result).not.toContain('--color-primary-foreground')
      expect(result).not.toContain('--color-foreground:')
    })
  })
})

describe('generateSidebarRoleFollowers', () => {
  test('the sidebar primary and ring follow a declared primary and ring, in both schemes', () => {
    const css = generateSidebarRoleFollowers({ primary: '#0f766e', ring: '#14b8a6' }, undefined)
    expect(css).toContain(':root {')
    expect(css).toContain("html:is(.dark, [data-theme='dark']) {")
    expect(css.match(/--sidebar-primary: var\(--primary\);/g)?.length).toBe(2)
    expect(css.match(/--sidebar-ring: var\(--ring\);/g)?.length).toBe(2)
  })

  test('the sidebar follows the default primary and ring when the app declares none', () => {
    const css = generateSidebarRoleFollowers(undefined, undefined)
    expect(css.match(/--sidebar-primary: var\(--primary\);/g)?.length).toBe(2)
    expect(css).toContain('--sidebar-ring: var(--ring);')
  })

  test('a dark-only declaration still makes the sidebar follow', () => {
    expect(generateSidebarRoleFollowers(undefined, { primary: '#5eead4' })).toContain(
      '--sidebar-primary: var(--primary);'
    )
  })

  test('a sidebar role the app declares itself is left alone', () => {
    const css = generateSidebarRoleFollowers(
      { primary: '#0f766e', 'sidebar-primary': '#111111' },
      undefined
    )
    expect(css).not.toContain('--sidebar-primary:')
  })

  test('nothing is emitted when the app declares every sidebar role itself', () => {
    expect(
      generateSidebarRoleFollowers(
        {
          'sidebar-primary': '#111111',
          'sidebar-primary-foreground': '#ffffff',
          'sidebar-ring': '#222222',
        },
        undefined
      )
    ).toBe('')
  })
})
