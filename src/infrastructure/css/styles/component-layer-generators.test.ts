/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REDUCED_MOTION_LOOPS } from '@/infrastructure/css/styles/reduced-motion-loops'
import {
  BARE_CONTROL_SELECTOR,
  buildInputClasses,
  generateComponentsLayer,
  generateUtilitiesLayer,
} from './component-layer-generators'
import { SELECT_CHEVRON_DATA_URI } from './select-rules'

/**
 * The default token layer guarantees every canonical role token is present and
 * recolored by author `design.colors` via the alias bridge. So the component
 * builders emit canonical token classes UNCONDITIONALLY — these tests assert no
 * literal palette color (`bg-blue-600`, `border-gray-200`, …) survives.
 */
describe('Component Layer Generators', () => {
  describe('buildInputClasses', () => {
    test('uses canonical surface/border/focus tokens', () => {
      const result = buildInputClasses()
      expect(result).toContain('border-input')
      expect(result).not.toContain('border-border')
      expect(result).toContain('bg-background')
      expect(result).toContain('text-foreground')
      expect(result).toContain('focus:border-ring')
      expect(result).not.toContain('border-gray-300')
      expect(result).not.toContain('focus:ring-blue-500')
    })

    test('the focus is one ring with no offset, so a focused field never draws two', () => {
      const result = buildInputClasses()
      expect(result).toContain('focus:ring-3')
      expect(result).toContain('focus:ring-ring/50')
      expect(result).not.toContain('ring-offset')
    })
  })

  describe('generateComponentsLayer', () => {
    test('emits only the rules nothing else provides', () => {
      const result = generateComponentsLayer()

      expect(result).toContain('@layer components')
      // The bare-element chrome: a plain `<input>` no recipe ever reaches.
      expect(result).toContain(BARE_CONTROL_SELECTOR)
      // A form field's single-line controls take the input component's height.
      expect(result).toContain('.form-field select:not([multiple]):not([size])')
      expect(result).toContain('@apply h-8;')
      // The standalone form shell, which apps target by name.
      expect(result).toContain('.form-title')
      expect(result).toContain('.form-description')
      // The one geometric button rule no recipe duplicates.
      expect(result).toContain('.btn-icon')
    })

    test('does not include a bare button type selector', () => {
      expect(generateComponentsLayer()).not.toContain('button {')
    })

    test('carries no rule a component recipe already paints', () => {
      // `.card`, `.badge` and the `.btn-*` family have no rule in `@layer
      // components`: their recipes land in `@layer utilities`, which wins in
      // Tailwind v4, so a component-layer rule would only be overpainted. The
      // CLASSES are emitted onto the DOM by `style-processor.ts`.
      const result = generateComponentsLayer()
      for (const selector of [
        '.card',
        '.badge {',
        '.badge-secondary',
        '.badge-destructive',
        '.badge-outline',
        '.btn {',
        '.btn-primary',
        '.btn-secondary',
        '.btn-destructive',
        '.btn-outline',
        '.btn-ghost',
        '.btn-link',
        '.btn-fab',
        '.btn-sm',
        '.btn-lg',
      ]) {
        expect(result).not.toContain(selector)
      }
      // `.btn-icon` is the deliberate survivor, asserted here so the loop above
      // cannot pass by emptying the layer outright.
      expect(result).toContain('.btn-icon')
    })

    test('carries no rule for a class nothing ever wears', () => {
      // None of these has an emitter: the real toast is `[data-toast]`, the
      // real nav and alerts are their own recipes, and nothing writes
      // `.container-page`, `.modal-*` or `.data-table th`.
      const result = generateComponentsLayer()
      for (const selector of [
        '.container-page',
        '.modal-overlay',
        '.modal-content',
        '.toast',
        '.nav {',
        '.sidebar',
        '.alert-info',
        '.alert-warning',
        '.alert-error',
        '.alert-success',
        '.data-table',
      ]) {
        expect(result).not.toContain(selector)
      }
      expect(result).toContain(BARE_CONTROL_SELECTOR)
    })

    test('emits no literal palette colors anywhere in the layer', () => {
      const result = generateComponentsLayer()
      // representative spot-checks: no literal fallback
      expect(result).not.toContain('bg-blue-600')
      expect(result).not.toContain('bg-red-50')
      expect(result).not.toContain('border-gray-200')
      expect(result).not.toContain('text-gray-700')
      expect(result).not.toContain('bg-black/50')
    })
  })

  describe('generateUtilitiesLayer', () => {
    test('generates utilities layer', () => {
      expect(generateUtilitiesLayer()).toContain('@layer utilities')
    })

    test('restates no plain utility a responsive variant has to override', () => {
      const result = generateUtilitiesLayer()
      expect(result).not.toContain('.text-balance')
      expect(result).not.toContain('.text-center')
    })

    test('includes shadow-none override', () => {
      const result = generateUtilitiesLayer()
      expect(result).toContain('.shadow-none')
      expect(result).toContain('box-shadow: none !important;')
    })

    test('switches native drawing off on a single-value select and paints the chevron', () => {
      const result = generateUtilitiesLayer()
      // `multiple` and `size` make a select a list box, which takes no chevron.
      expect(result).toContain('select:not([multiple]):not([size])')
      expect(result).toContain('appearance: none;')
      expect(result).toContain(`background-image: ${SELECT_CHEVRON_DATA_URI};`)
      expect(result).toContain('background-repeat: no-repeat;')
      // The value's right inset clears the chevron (0.75rem + 1rem + air).
      expect(result).toContain('padding-inline-end: 2.25rem;')
    })

    test('leaves a native-select alone: its recipe draws its own chevron', () => {
      expect(generateUtilitiesLayer()).toContain(
        "select:not([multiple]):not([size]):not([data-slot='native-select']) {"
      )
    })

    test('leaves checkboxes and radios out of the full-width bare-control box', () => {
      // A mark keeps its own size beside its label; `block w-full` would
      // stretch it into a bar the width of its form.
      const rule = generateComponentsLayer()
      expect(rule).toContain('input:not([type="checkbox"]):not([type="radio"]), select, textarea {')
      expect(rule).not.toContain('input, select, textarea')
    })

    test('the select rules sit in the utilities layer, not the components layer', () => {
      // A classed select's own `px-*` is a utility and beats any component-layer
      // padding, so a component-layer inset would leave its value under the
      // chevron. The shared element rule stays where it is.
      expect(generateComponentsLayer()).not.toContain('appearance: none')
      expect(generateComponentsLayer()).toContain(BARE_CONTROL_SELECTOR)
    })

    test('mirrors the chevron on a right-to-left page, where the inset opens on the left', () => {
      expect(generateUtilitiesLayer()).toContain(
        "select:not([multiple]):not([size]):not([data-slot='native-select']):dir(rtl) { background-position: left 0.75rem center; }"
      )
    })

    test("a form field's Select starts its value at the inset of the inputs beside it", () => {
      // The trigger's recipe insets by `pl-2.5`, a utility: only a utilities-layer
      // rule with a higher specificity can move it to the element rule's `px-3`.
      expect(generateUtilitiesLayer()).toContain(
        ".form-field [data-slot='select-trigger'] { padding-inline-start: 0.75rem; }"
      )
      expect(generateComponentsLayer()).not.toContain("[data-slot='select-trigger']")
    })

    test('a compact select opts into a smaller chevron and a proportionate inset', () => {
      const result = generateUtilitiesLayer()
      expect(result).toContain('select.select-compact:not([multiple]):not([size]) {')
      expect(result).toContain('background-size: 0.75rem;')
      expect(result).toContain('background-position: right 0.375rem center;')
      // 0.375rem + 0.75rem + air: the value still clears the chevron.
      expect(result).toContain('padding-inline-end: 1.5rem;')
    })

    test('the compact rule comes after, and adds a class to, the base rule', () => {
      // Same layer, so specificity decides: the marker class sits ON TOP of the
      // base selector, so the compact values win regardless of order.
      const result = generateUtilitiesLayer()
      expect(result.indexOf('select.select-compact:not([multiple])')).toBeGreaterThan(
        result.indexOf("select:not([multiple]):not([size]):not([data-slot='native-select']) {")
      )
    })

    test('mirrors the compact chevron on a right-to-left page', () => {
      expect(generateUtilitiesLayer()).toContain(
        'select.select-compact:not([multiple]):not([size]):dir(rtl) { background-position: left 0.375rem center; }'
      )
    })

    test('mutes a select whose empty placeholder option is chosen', () => {
      expect(generateUtilitiesLayer()).toContain(
        'select:has(option[value=""]:checked) { @apply text-muted-foreground; }'
      )
    })

    test('keeps the real options in the foreground while the placeholder is chosen', () => {
      // Options inherit the select's colour; without this every choice in an
      // opened list would read as muted.
      expect(generateUtilitiesLayer()).toContain(
        'select:has(option[value=""]:checked) option:not([value=""]) { @apply text-foreground; }'
      )
    })

    test('the chevron is a self-contained, mid-tone SVG data URI', () => {
      // A data URI cannot read currentColor or a custom property, so the stroke
      // is a fixed grey that reads on a light AND a dark ground.
      expect(SELECT_CHEVRON_DATA_URI.startsWith('url("data:image/svg+xml,')).toBe(true)
      expect(SELECT_CHEVRON_DATA_URI).toContain("stroke='%23808080'")
      expect(SELECT_CHEVRON_DATA_URI).not.toContain('currentColor')
    })

    test('maintains consistent structure', () => {
      const result = generateUtilitiesLayer()
      expect(result.startsWith('@layer utilities {')).toBe(true)
      expect(result.endsWith('}')).toBe(true)
    })
  })

  describe('reduced-motion loops', () => {
    test('stops every looping utility under prefers-reduced-motion', () => {
      expect(REDUCED_MOTION_LOOPS).toContain('@media (prefers-reduced-motion: reduce)')
      ;['.animate-pulse', '.animate-spin', '.animate-bounce', '.animate-ping'].forEach((name) =>
        expect(REDUCED_MOTION_LOOPS).toContain(name)
      )
      expect(REDUCED_MOTION_LOOPS).toContain('animation: none !important')
    })

    test('is emitted inside the utilities layer', () => {
      expect(generateUtilitiesLayer()).toContain(REDUCED_MOTION_LOOPS)
    })
  })
})
