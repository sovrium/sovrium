/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Design } from '@/domain/models/app/design'

/**
 * Design font flags extracted from design configuration
 */
export interface ThemeFontFlags {
  readonly hasTitleFont: boolean
  readonly hasBodyFont: boolean
}

/**
 * Title font configuration type
 */
export interface TitleFontConfig {
  readonly style?: string
  readonly transform?: string
  readonly letterSpacing?: string
}

/**
 * Extract font availability flags from design
 * Returns flags indicating which fonts are defined in the design
 *
 * @param design - Optional design configuration
 * @returns Object with font availability flags
 */
export function extractThemeFontFlags(design?: Design): ThemeFontFlags {
  return {
    hasTitleFont: Boolean(design?.typeScale?.families?.title),
    hasBodyFont: Boolean(design?.typeScale?.families?.body),
  }
}

/**
 * Extract title font properties from design fonts config
 * Returns undefined if no title font is configured
 *
 * @param design - Optional design configuration
 * @returns Title font configuration or undefined
 */
export function extractTitleFontProperties(design?: Design): TitleFontConfig | undefined {
  if (!design?.typeScale?.families?.title || typeof design.typeScale?.families.title !== 'object') {
    return undefined
  }

  return design.typeScale?.families.title as TitleFontConfig
}

/**
 * Build body classes — canonical `fg` text token and `background` surface
 * (both always present via the default layer); the font class still tracks the
 * author's body-font token.
 *
 * The page is painted in the theme background so a page whose components do
 * not cover the viewport never shows the browser's white behind them, in the
 * dark scheme too. It is a `@layer base` rule, so any component that paints its
 * own background still draws over it.
 *
 * @param hasBodyFont - Whether design defines body font
 * @returns Array of CSS class names for body element
 */
export function buildBodyClasses(hasBodyFont: boolean): readonly string[] {
  const fontClass = hasBodyFont ? 'font-body' : 'font-sans'
  return [fontClass, 'antialiased', 'bg-background', 'text-foreground']
}

/**
 * Build heading classes — canonical `fg` text token (always present); the font
 * class follows the faces the author named: `title`, then `body`, then the
 * default, so a heading is never set in a typeface the design does not mention
 * while it names one for running text.
 *
 * @param hasTitleFont - Whether design defines title font
 * @param hasBodyFont - Whether design defines body font
 * @returns Array of CSS class names for heading elements
 */
export function buildHeadingClasses(
  hasTitleFont: boolean,
  hasBodyFont: boolean
): readonly string[] {
  const bodyOrDefault = hasBodyFont ? 'font-body' : 'font-sans'
  const fontClass = hasTitleFont ? 'font-title' : bodyOrDefault
  return [fontClass, 'text-foreground']
}

/**
 * A heading's default weight, written as a plain declaration rather than
 * `@apply font-semibold`. The utility would also set `--tw-font-weight`, and a
 * `text-{step}` utility reads that variable BEFORE its own
 * `--text-{step}--font-weight`, so the default would beat every step's declared
 * weight. A plain `font-weight` leaves the variable unset: a step utility then
 * applies its own weight, and a step that declares none leaves this one alone.
 */
export const HEADING_DEFAULT_WEIGHT_DECLARATION = 'font-weight: 600;'

/**
 * A heading's default tight tracking, written as a plain declaration for the
 * same reason as its weight. `@apply tracking-tight` would set
 * `--tw-tracking`, which a `text-{step}` utility reads BEFORE its own
 * `--text-{step}--letter-spacing`, so the default would beat every step's
 * declared letter spacing. A plain `letter-spacing` leaves the variable unset:
 * a step utility then applies its own spacing, and a step that declares none
 * leaves this one alone.
 */
export const HEADING_DEFAULT_TRACKING_DECLARATION = 'letter-spacing: var(--tracking-tight);'

/** A heading's default declarations, before any the `title` family adds. */
const HEADING_DEFAULT_DECLARATIONS = [
  HEADING_DEFAULT_WEIGHT_DECLARATION,
  HEADING_DEFAULT_TRACKING_DECLARATION,
] as const

/**
 * Build link classes — canonical `primary` tokens (always present via the
 * default layer; author `design.colors.primary` recolors them via the bridge).
 *
 * @returns Array of CSS class names for link elements
 */
export function buildLinkClasses(): readonly string[] {
  return ['transition-colors', 'text-primary', 'hover:text-primary-hover']
}

/**
 * Build focus-visible ring classes — canonical `focus-ring` token (always
 * present via the default layer). Applied to keyboard-focused interactive
 * elements (button, anchor, role=button) so accessibility focus indicators
 * are visible by default without per-component opt-in.
 *
 * The ring shows at once. The button recipe transitions every property, its
 * ring included, so a ring faded in over the default duration and a keyboard
 * user landed on a control with no mark for its first frames. The duration the
 * transition utilities read is zeroed while the element has keyboard focus (a
 * `duration-*` the author writes still wins); the ring still fades out on blur.
 *
 * No ring offset. An offset paints a band of the page's ground between the
 * element and its ring, so a control sitting on any other surface (a muted
 * band, a card) showed a strip of the page's background around it, and a
 * design that drew its own outline got that band as well. The ring sits on the
 * element's edge instead, as the shadcn/ui recipes draw theirs.
 *
 * The browser's own outline is cancelled beside these classes, by a plain
 * declaration of the outline in the rule itself, and NOT by the outline
 * utility that removes it. That utility also sets the custom property every
 * outline utility reads its style from, on the focused element itself, so an
 * author's own keyboard outline (a width and an offset written for
 * `focus-visible`) resolved to no outline at all, whatever layer it came from.
 *
 * @returns Array of CSS class names for focus-visible rings
 */
export function buildFocusVisibleClasses(): readonly string[] {
  return ['ring-2', 'ring-ring']
}

/**
 * Per-heading-level font size utility classes. Author classNames (utility
 * layer) still win because @layer utilities has higher specificity than
 * @layer base, so a schema author writing `className="text-6xl"` overrides
 * these defaults without `!important` or merge logic.
 *
 * @returns Object keyed by heading element name with size utility class
 */
export function buildHeadingSizeClasses(): Readonly<Record<string, string>> {
  // The SAME ladder `HEADING_LEVEL_TYPE` gives the `heading` component:
  // 30 · 24 · 20 · 16 · 13 · 12. A bare `<h4>` and a `heading` component must
  // render alike, or which one an author reached for becomes a visual decision
  // they did not make.
  //
  // h1–h3 needed no edit: the platform ladder moved under these class names and
  // landed them on exactly the drawings' first three steps. h4–h6 did not, and
  // are re-pointed here rather than left one rung apart from their component.
  return {
    h1: 'text-4xl',
    h2: 'text-3xl',
    h3: 'text-2xl',
    h4: 'text-lg',
    h5: 'text-base',
    h6: 'text-sm',
  }
}

/**
 * Build paragraph prose defaults — canonical `text-foreground` + comfortable reading
 * line-height. Applied to `<p>` globally via @layer base so author-supplied
 * classes still win via utility-layer specificity.
 *
 * @returns Array of CSS class names for paragraph elements
 */
export function buildParagraphClasses(): readonly string[] {
  // The body rung, 14px — the same step `computeBodyClasses()` gives a `text`
  // component's default paragraph. A bare `<p>` and a body paragraph rendering
  // at two different sizes is the drift this pass exists to remove.
  //
  // No `leading-*`: the rung emits its own line-height, and a leading class
  // WINS the merge and replaces it. `leading-relaxed` (1.625) was sitting on a
  // step whose own leading is 1.57.
  return ['text-sm', 'text-foreground']
}

/**
 * Build CSS property strings for heading styles
 * Returns array of CSS properties based on title font configuration
 *
 * @param titleFont - Optional title font configuration
 * @returns Array of CSS property strings
 */
export function buildHeadingStyleProperties(titleFont?: TitleFontConfig): readonly string[] {
  if (!titleFont) return []

  const styleProperty =
    titleFont.style && titleFont.style !== 'normal'
      ? `font-style: var(--font-title-style);`
      : undefined

  const transformProperty =
    titleFont.transform && titleFont.transform !== 'none'
      ? `text-transform: var(--font-title-transform);`
      : undefined

  const letterSpacingProperty = titleFont.letterSpacing
    ? `letter-spacing: var(--font-title-letter-spacing);`
    : undefined

  return [styleProperty, transformProperty, letterSpacingProperty].filter(
    (prop): prop is string => prop !== undefined
  )
}

/**
 * Generate heading CSS with base classes and optional style properties
 * Combines heading classes with additional CSS properties
 *
 * @param headingClasses - Array of CSS class names
 * @param styleProps - Array of CSS property strings
 * @returns Complete CSS rule for headings
 */
export function generateHeadingStyles(
  headingClasses: readonly string[],
  styleProps: readonly string[]
): string {
  const baseStyles = `@apply ${headingClasses.join(' ')};`
  if (styleProps.length === 0) return baseStyles

  return `${baseStyles}
        ${styleProps.join('\n        ')}`
}

/**
 * Every element's default border colour, re-pointed at the theme's
 * `--color-border` token. Tailwind's preflight resets it to `currentColor`, so
 * without this rule a bare `border` class paints in the element's TEXT colour.
 * It lives in the base layer so any colour utility (`border-primary`,
 * `border-foreground`) still wins, and it reads the same variable the dark
 * palette overrides, so dark mode follows for free.
 */
const DEFAULT_BORDER_COLOR_RULE = `*,
      ::before,
      ::after,
      ::backdrop,
      ::file-selector-button {
        border-color: var(--color-border, currentColor);
      }`

/**
 * The clear control a search-typed input draws. Chromium paints its own blue
 * cross there, the one colour in a search box that belongs to no token. The
 * native drawing is switched off and the control redrawn as an X glyph masked
 * over the muted ink, the foreground ink on hover, so it follows the theme and
 * the dark scheme. It stays the browser's own control, so it still empties the
 * field. The mask is a URL-encoded SVG, readable in the stylesheet.
 */
const SEARCH_CLEAR_GLYPH =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M18 6 6 18M6 6l12 12'/%3E%3C/svg%3E\")"

const SEARCH_CLEAR_RULE = `input[type="search"]::-webkit-search-cancel-button {
        -webkit-appearance: none;
        appearance: none;
        width: 1rem;
        height: 1rem;
        background-color: var(--color-muted-foreground);
        -webkit-mask: ${SEARCH_CLEAR_GLYPH} center / contain no-repeat;
        mask: ${SEARCH_CLEAR_GLYPH} center / contain no-repeat;
        cursor: pointer;
      }
      input[type="search"]::-webkit-search-cancel-button:hover {
        background-color: var(--color-foreground);
      }`

/**
 * Generate base layer styles with design color and font applications
 * Applies design colors and fonts to base HTML elements if design defines those tokens
 * The first rule is {@link DEFAULT_BORDER_COLOR_RULE}.
 *
 * A pending control is `aria-disabled` and `aria-busy`, never natively
 * disabled (it keeps the focus): it never shows the pointer, and while it is
 * busy the cursor says it is working. The last rule is {@link SEARCH_CLEAR_RULE}.
 *
 * @param design - Optional design configuration
 * @returns CSS @layer base rule as string
 *
 * @example
 * generateBaseLayer(design)
 * // => '@layer base { body { ... } h1, h2, ... { ... } a { ... } }'
 */
export function generateBaseLayer(design?: Design): string {
  const fontFlags = extractThemeFontFlags(design)

  const bodyClasses = buildBodyClasses(fontFlags.hasBodyFont)
  const headingClasses = buildHeadingClasses(fontFlags.hasTitleFont, fontFlags.hasBodyFont)
  const linkClasses = buildLinkClasses()
  const focusVisibleClasses = buildFocusVisibleClasses()
  const paragraphClasses = buildParagraphClasses()
  const headingSizes = buildHeadingSizeClasses()

  const titleFontProps = buildHeadingStyleProperties(extractTitleFontProperties(design))
  const headingStyleProps = [...HEADING_DEFAULT_DECLARATIONS, ...titleFontProps]
  const headingStyles = generateHeadingStyles(headingClasses, headingStyleProps)

  return `@layer base {
      ${DEFAULT_BORDER_COLOR_RULE}

      body {
        @apply ${bodyClasses.join(' ')};
      }

      h1,
      h2,
      h3,
      h4,
      h5,
      h6 {
        ${headingStyles}
      }

      h1 { @apply ${headingSizes['h1']}; }
      h2 { @apply ${headingSizes['h2']}; }
      h3 { @apply ${headingSizes['h3']}; }
      h4 { @apply ${headingSizes['h4']}; }
      h5 { @apply ${headingSizes['h5']}; }
      h6 { @apply ${headingSizes['h6']}; }

      p {
        @apply ${paragraphClasses.join(' ')};
      }

      a {
        @apply ${linkClasses.join(' ')};
      }

      button:focus-visible,
      a:focus-visible,
      [role="button"]:focus-visible {
        @apply ${focusVisibleClasses.join(' ')}; outline: none; --tw-duration: 0s;
      }

      button:not(:disabled):not([aria-disabled="true"]),
      [role="button"]:not([aria-disabled="true"]),
      a[href] {
        cursor: pointer;
      }
      [aria-busy="true"] { cursor: progress; }

      ${SEARCH_CLEAR_RULE}
    }`
}
