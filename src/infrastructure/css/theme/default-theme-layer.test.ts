/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NEUTRAL_FLOOR_LAYER, ROLE_TOKEN_BRIDGE, V1_TOKEN_LAYER } from './default-theme-layer'
import { SELF_HOSTED_FONT_FACES } from './fonts'
import { WEB_FONT_FILES, webFontStylesheetUrl } from './fonts/web-font-files'

/**
 * The full canonical role-token utility set the default layer must always mint.
 * Mirrors the contract the islands depend on.
 */
const CANONICAL_UTILITIES = [
  'bg-background',
  'border-border',
  'border-border-strong',
  'border-border-inverse',
  'text-foreground',
  'text-foreground-subtle',
  'text-foreground-disabled',
  'text-foreground-inverse',
  'bg-primary',
  'bg-primary-hover',
  'text-primary',
  'bg-success-bg',
  'bg-success-solid',
  'text-success-fg',
  'bg-warning-bg',
  'bg-warning-solid',
  'bg-error-bg',
  'text-error-fg',
  'bg-info-bg',
  'bg-info-solid',
  // shadcn-convention alias utilities — minted on the default theme.
  'text-primary-foreground',
  'bg-card',
  'bg-muted',
  'text-muted-foreground',
  'bg-popover',
  'bg-destructive',
  'text-destructive-foreground',
  'ring-ring',
] as const

/**
 * The canonical `@theme` color-token registrations the minting layer must
 * declare (one `--color-*` per utility family above).
 */
const CANONICAL_THEME_TOKENS = [
  '--color-background:',
  '--color-border:',
  '--color-foreground:',
  '--color-primary:',
  '--color-success-bg:',
  '--color-success-solid:',
  '--color-warning-bg:',
  '--color-error-bg:',
  '--color-info-bg:',
  // shadcn-convention alias registrations.
  '--color-primary-foreground:',
  '--color-card:',
  '--color-muted:',
  '--color-muted-foreground:',
  '--color-popover:',
  '--color-destructive:',
  '--color-destructive-foreground:',
] as const

describe('default theme layer', () => {
  describe('V1_TOKEN_LAYER', () => {
    test('is a non-empty token layer', () => {
      expect(V1_TOKEN_LAYER.length).toBeGreaterThan(100)
    })

    test('safelists every canonical utility via @source inline', () => {
      const sourceMatch = /@source inline\("([^"]*)"\)/.exec(V1_TOKEN_LAYER)
      expect(sourceMatch).not.toBeNull()
      const safelisted = sourceMatch?.[1] ?? ''
      for (const util of CANONICAL_UTILITIES) {
        expect(safelisted).toContain(util)
      }
      // Font utilities MUST also be safelisted or Tailwind tree-shakes the
      // token out of the compiled CSS and the utility is never emitted.
      // `font-serif` is NOT safelisted: there is no serif role (ADR-024 A2).
      expect(safelisted).toContain('font-sans')
      expect(safelisted).toContain('font-mono')
    })

    test('registers the full canonical token set in @theme', () => {
      for (const token of CANONICAL_THEME_TOKENS) {
        expect(V1_TOKEN_LAYER).toContain(token)
      }
    })

    test('ships an oklch-based light :root block', () => {
      expect(V1_TOKEN_LAYER).toContain(':root')
      expect(V1_TOKEN_LAYER).toContain('oklch(')
      // v1 neutral-50 light value
      expect(V1_TOKEN_LAYER).toContain('--sv-neutral-50: oklch(0.985 0 0)')
    })

    test('ships a dark cascade keyed off .dark and [data-theme=dark]', () => {
      // Selector is `html:is(.dark, …)` — NOT `:is(.dark, …)` and NOT
      // `:where(.dark, …)`. By specificity:
      //
      // `:where(...)` → (0,0,0): any sibling :root clobbers it.
      //
      // `:is(...)` → (0,1,0): tied with :root, so source order wins, and
      // Tailwind emits :root AFTER our cascade, which would mask the dark
      // overrides.
      //
      // `html:is(...)` → (0,1,1): strictly above :root, always wins.
      //
      // Without the `html` type prefix, .dark on <html> adds the class but
      // --background / --foreground never re-point. Keep this in sync with
      // V1_ROOT_DARK and NEUTRAL_FLOOR_ROOT_DARK in default-theme-layer.ts.
      expect(V1_TOKEN_LAYER).toContain("html:is(.dark, [data-theme='dark'])")
      // dark re-points the background under its shadcn name (the snapshot's
      // dark value), and only there: there is no --sv-bg spelling
      expect(V1_TOKEN_LAYER).toContain('--background: oklch(0.145 0 0)')
      expect(V1_TOKEN_LAYER).not.toContain('--sv-bg:')
    })

    test('excludes @font-face and semantic element styles', () => {
      expect(V1_TOKEN_LAYER).not.toContain('@font-face')
      expect(V1_TOKEN_LAYER).not.toContain('.woff2')
      expect(V1_TOKEN_LAYER).not.toContain('.humane')
    })

    test('registers non-color tokens (fonts, spacing, radii, shadows, motion)', () => {
      expect(V1_TOKEN_LAYER).toContain('--font-sans:')
      expect(V1_TOKEN_LAYER).toContain('--spacing-4:')
      expect(V1_TOKEN_LAYER).toContain('--radius-md:')
      expect(V1_TOKEN_LAYER).toContain('--shadow-md:')
      expect(V1_TOKEN_LAYER).toContain('--duration-base:')
    })
  })

  describe('ROLE_TOKEN_BRIDGE', () => {
    test('the shadcn variables carry the values, from the registry snapshot', () => {
      // shadcn/ui base-nova neutral, light: the engine speaks shadcn's names.
      expect(V1_TOKEN_LAYER).toContain('--background: oklch(1 0 0)')
      expect(V1_TOKEN_LAYER).toContain('--foreground: oklch(0.145 0 0)')
      expect(V1_TOKEN_LAYER).toContain('--primary: oklch(0.205 0 0)')
      expect(V1_TOKEN_LAYER).toContain('--border: oklch(0.922 0 0)')
      // The ring is the one value here raised to the accessibility floor (3:1).
      expect(V1_TOKEN_LAYER).toContain('--ring: oklch(0.556 0 0)')
      expect(V1_TOKEN_LAYER).toContain('--radius: 0.625rem')
    })

    test('no role with a shadcn twin keeps a --sv-* second spelling', () => {
      // No role reads a `--color-*` name back (that would form custom-property
      // cycles), and a role shadcn declares is declared under shadcn's name
      // alone, with no `--sv-<role>: var(--<shadcn>)` alias.
      for (const role of [
        'bg',
        'fg',
        'bg-raised',
        'bg-overlay',
        'bg-subtle',
        'fg-muted',
        'primary',
        'primary-fg',
        'border',
        'focus-ring',
        'error-solid',
      ] as const) {
        expect(ROLE_TOKEN_BRIDGE).not.toContain(`--sv-${role}:`)
      }
      expect(ROLE_TOKEN_BRIDGE).not.toMatch(/var\(--color-[a-z-]+,/)
    })

    test('maps the error role onto the shadcn destructive variable; no --color-error rung', () => {
      expect(ROLE_TOKEN_BRIDGE).not.toContain('--sv-error-solid:')
      expect(ROLE_TOKEN_BRIDGE).not.toContain('var(--color-error,')
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-error-solid-fg: var(--sv-neutral-50)')
      // -bg/-border/-fg keep the Sovrium ramp
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-error-bg: var(--sv-error-100)')
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-error-fg: var(--sv-error-700)')
    })

    test('maps single-hue success/warning/info author keys onto -solid only', () => {
      // The authored key reaches the -solid slot through the author bridge; the
      // layer carries no var(--color-X, …) rung.
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-success-solid: var(--sv-success-600)')
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-warning-solid: var(--sv-warning-500)')
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-info-solid: var(--sv-info-600)')
      expect(ROLE_TOKEN_BRIDGE).not.toMatch(/var\(--color-(success|warning|info),/)
      // and their -bg keep v1 defaults
      expect(ROLE_TOKEN_BRIDGE).toContain('--sv-success-bg: var(--sv-success-100)')
    })
  })

  describe('NEUTRAL_FLOOR_LAYER', () => {
    test('safelists the same canonical utilities as the v1 layer', () => {
      const sourceMatch = /@source inline\("([^"]*)"\)/.exec(NEUTRAL_FLOOR_LAYER)
      const safelisted = sourceMatch?.[1] ?? ''
      for (const util of CANONICAL_UTILITIES) {
        expect(safelisted).toContain(util)
      }
      // Font utilities must be safelisted on the floor too — see V1 mirror.
      expect(safelisted).toContain('font-sans')
      expect(safelisted).toContain('font-mono')
    })

    test('registers the same canonical token set as the v1 layer', () => {
      for (const token of CANONICAL_THEME_TOKENS) {
        expect(NEUTRAL_FLOOR_LAYER).toContain(token)
      }
    })

    test('uses neutral grayscale + system fonts (no warm cast, no oklch ramp)', () => {
      // grayscale neutral-50
      expect(NEUTRAL_FLOOR_LAYER).toContain('--sv-neutral-50: #fafafa')
      // system font stack, not the v1 self-hosted faces
      expect(NEUTRAL_FLOOR_LAYER).toContain('--font-sans: ui-sans-serif, system-ui')
      expect(NEUTRAL_FLOOR_LAYER).not.toContain('Geist Variable')
    })

    test('ships a dark cascade', () => {
      // Selector is `html:is(.dark, …)` — see V1_TOKEN_LAYER's mirror
      // assertion for the full specificity rationale.
      expect(NEUTRAL_FLOOR_LAYER).toContain("html:is(.dark, [data-theme='dark'])")
      expect(NEUTRAL_FLOOR_LAYER).toContain('--background: oklch(0.145 0 0)')
      expect(NEUTRAL_FLOOR_LAYER).not.toContain('--sv-bg:')
    })
  })

  describe('SELF_HOSTED_FONT_FACES', () => {
    test('ships exactly two @font-face blocks: Geist and Geist Mono', () => {
      // shadcn/ui's two families: Geist (prose) and Geist Mono (data).
      expect(SELF_HOSTED_FONT_FACES.match(/@font-face/g)).toHaveLength(2)
    })

    test('declares the exact families targeted by --font-sans and --font-mono', () => {
      // Each family name is the first preference of its token in
      // V1_THEME_NONCOLOR_REGISTRATIONS. Renaming either side breaks the chain
      // silently — the stack simply falls through to the system font.
      expect(SELF_HOSTED_FONT_FACES).toContain("font-family: 'Geist Variable'")
      expect(SELF_HOSTED_FONT_FACES).toContain("font-family: 'Geist Mono Variable'")
      expect(V1_TOKEN_LAYER).toContain("'Geist Variable'")
      expect(V1_TOKEN_LAYER).toContain("'Geist Mono Variable'")
      expect(
        [...SELF_HOSTED_FONT_FACES.matchAll(/font-family: '([^']+)'/g)].map((m) => m[1])
      ).toEqual(['Geist Variable', 'Geist Mono Variable'])
    })

    test('ships no serif face and no serif family reference', () => {
      expect(SELF_HOSTED_FONT_FACES).not.toContain('Source Serif')
      expect(V1_TOKEN_LAYER).not.toContain('Source Serif')
      // --font-serif is only an alias of --font-sans; it must never resolve to
      // an actual serif.
      expect(V1_TOKEN_LAYER).not.toContain("Georgia, 'Times New Roman'")
    })

    test('exposes a variable weight axis on both faces', () => {
      expect(SELF_HOSTED_FONT_FACES.match(/font-weight: 100 900/g)).toHaveLength(2)
    })

    test('names each face as a self-hosted woff2 file beside the stylesheet, never inlined', () => {
      // Each face is a separate file served at
      // `/assets/fonts/<name>-<hash>.woff2`
      // (`@/infrastructure/assets/web-fonts`), named RELATIVE to the stylesheet
      // so a static export under a base path still resolves it. Inlining it as
      // base64 would put both faces — mono included — in every stylesheet.
      //
      // Format keyword is plain `woff2` (NOT `woff2-variations`) — modern
      // Chromium auto-detects the variable axes from the WOFF2 stream itself,
      // and the deprecated `woff2-variations` keyword is silently ignored by
      // some Chromium builds, causing the face to never load and the slot to
      // fall back to a system font.
      expect(SELF_HOSTED_FONT_FACES).toContain("format('woff2')")
      expect(SELF_HOSTED_FONT_FACES).not.toContain("format('woff2-variations')")
      expect(SELF_HOSTED_FONT_FACES).not.toContain('base64,')
      for (const font of WEB_FONT_FILES) {
        expect(SELF_HOSTED_FONT_FACES).toContain(`url('${webFontStylesheetUrl(font)}')`)
      }
      expect(SELF_HOSTED_FONT_FACES).not.toContain('http://')
      expect(SELF_HOSTED_FONT_FACES).not.toContain('https://')
      expect(SELF_HOSTED_FONT_FACES).not.toContain("url('/")
    })

    test('uses font-display: swap to avoid invisible text during font load', () => {
      expect(SELF_HOSTED_FONT_FACES.match(/font-display: swap/g)).toHaveLength(2)
    })
  })
})
