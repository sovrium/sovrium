/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drift guard `design-components.tsx` promises.
 *
 * That module re-declares the design-boundary attribute because a
 * `presentation-render` module may not import `infrastructure/css`, and it says the
 * divergence that creates is closed by a test rather than by a comment. A test
 * file has no such boundary, so it can compare the two directly: a rename in
 * the CSS layer fails here rather than emitting a subtree the stylesheet has
 * never heard of.
 *
 * The renderers themselves are covered end-to-end by
 * `specs/pages/design-console/primitives.spec.ts`, which asserts computed
 * values in a real browser — the Testing Trophy's line for presentation code.
 */

import { describe, expect, test } from 'bun:test'
import { DESIGN_SCOPE_ATTRIBUTE as CSS_LAYER_ATTRIBUTE } from '@/infrastructure/css/theme/scoped-theme-layer'
import { DESIGN_SCOPE_ATTRIBUTE, designComponents } from './design-components'

describe('design-components', () => {
  test('the scope attribute matches the one the CSS layer emits rules for', () => {
    expect(DESIGN_SCOPE_ATTRIBUTE).toBe(CSS_LAYER_ATTRIBUTE)
  })

  test('registers the four design-documentation types', () => {
    // Pinned so a fifth cannot be added here without a decision: the registry
    // key set is what `Component Renderer Drift` compares against the schema.
    //
    // `preview` is the fourth, and it belongs beside `specimen`
    // rather than in a family of its own: it documents the design system rather
    // than composing a page, and it shares `specimen`'s drawing path —
    // `childrenToRender` routes both types' `component` field through the
    // ordinary child pipeline, so a type that draws in the kit draws here.
    //
    // `design-scope`, `token-swatch`, `contrast-badge` and `easing-curve` are
    // no component types, so none is registered here. What they would draw
    // stands under public types: the colour and curve branches behind `swatch`,
    // the contrast branch dispatched from `badge`, and the scope boundary
    // emitted by `card` with `variant: scoped` in `structural-components.tsx`.
    //
    // `field-specimen`'s registry entry is deliberate and not a formality: a
    // render-time pass normally rewrites the node before dispatch, so this
    // renderer is reached only from a position that pass does not walk — which
    // is exactly the silent bare-`<div>` case Component Renderer Drift exists
    // to forbid. Neither allow-list the check offers fits it:
    // `RENDERED_BY_PARENT` needs a parent that consumes it structurally, and
    // `RENDER_TIME_ONLY` needs a type no author may write.
    expect(Object.keys(designComponents).toSorted()).toEqual([
      'field-specimen',
      'preview',
      'specimen',
      'swatch',
    ])
  })
})
