/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
} from '@/domain/models/app/pages/components/component-types/catalog'
import {
  CATEGORIES_WITH_STATES,
  stateRecipeOf,
  statesOfCategory,
  statesOfType,
} from './state-vocabulary'

describe('statesOfCategory', () => {
  test('publishes a vocabulary for the one category whose members share a strip', () => {
    expect(statesOfCategory('interactive').map((entry) => entry.state)).toEqual([
      'default',
      'hover',
      'focus',
      'disabled',
    ])
  })

  test('does not key `form-controls`, whose sixteen members do not share a strip', () => {
    // Every member carries its own strip, so a category-wide key would serve
    // nobody and could only drift. A `checkbox` draws `checked`; its sibling
    // `slider` does not. (The vocabulary has no `readonly`, and calls the error
    // state `invalid`.)
    expect(statesOfCategory('form-controls')).toEqual([])
    expect(statesOfType('checkbox', 'form-controls').map((entry) => entry.state)).toEqual([
      'default',
      'hover',
      'focus',
      'checked',
      'disabled',
    ])
    expect(statesOfType('slider', 'form-controls').map((entry) => entry.state)).not.toContain(
      'checked'
    )
    // And it holds across the CATALOGUE rather than in this one lookup:
    // `readonly` is a state of no type, and `error` is `ai-chat`'s own cell, a
    // different word for a different thing, which is why the sweep below is
    // scoped to one category.
    const everyState = CATALOG_COMPONENT_CATEGORIES.flatMap((category) =>
      catalogedTypesOf(category).flatMap((type) =>
        statesOfType(type, category).map((entry) => entry.state)
      )
    )
    expect(everyState).not.toContain('readonly')
    expect(everyState).toContain('invalid')
    const formControlStates = catalogedTypesOf('form-controls').flatMap((type) =>
      statesOfType(type, 'form-controls').map((entry) => entry.state)
    )
    expect(formControlStates).not.toContain('error')
    expect(formControlStates).toContain('invalid')
  })

  test('answers EMPTY for a category that draws none, and for one that does not exist', () => {
    // Empty is the output rather than a gap: a derivation that produced a
    // plausible vocabulary would be inventing states across most of the
    // catalogue, which is why this is a closed table and not a default.
    expect(statesOfCategory('layout')).toEqual([])
    expect(statesOfCategory('no-such-category')).toEqual([])
  })

  test('leaves MOST published categories with no states at all', () => {
    // The floor that makes the assertion above non-vacuous: if the table ever
    // grew to cover everything, "empty is the common case" would have quietly
    // stopped being true and every caller reasoning from it would be wrong.
    const withStates = CATALOG_COMPONENT_CATEGORIES.filter(
      (category) => statesOfCategory(category).length > 0
    )
    expect(withStates.length).toBeLessThan(CATALOG_COMPONENT_CATEGORIES.length / 2)
    expect(withStates.length).toBeGreaterThan(0)
  })

  test('every state names one of the two sources, and both are actually used', () => {
    const sources = CATEGORIES_WITH_STATES.flatMap((category) =>
      statesOfCategory(category).map((entry) => entry.source)
    )
    expect(sources.every((source) => source === 'rendered' || source === 'depicted')).toBe(true)
    // Both halves present, or the distinction the contract publishes would be a
    // field that only ever carries one value.
    expect(sources).toContain('rendered')
    expect(sources).toContain('depicted')
  })

  test('a browser pseudo-class is DEPICTED, never claimed as rendered', () => {
    // `:hover` and `:focus-visible` cannot be forced from markup, so a row
    // claiming to render them would be showing a drawing as the real thing.
    const interactive = statesOfCategory('interactive')
    for (const state of ['hover', 'focus']) {
      expect(interactive.find((entry) => entry.state === state)?.source).toBe('depicted')
    }
    expect(interactive.find((entry) => entry.state === 'disabled')?.source).toBe('rendered')
  })
})

describe('stateRecipeOf', () => {
  test('a RENDERED state carries the attribute an author would set', () => {
    // That is what makes it rendered: `disabled` is the attribute the
    // dispatcher itself reads, so the element IS disabled rather than painted.
    expect(stateRecipeOf('button', 'interactive', 'disabled')?.props).toEqual({ disabled: true })
    // There is no `readonly` in the vocabulary; `invalid` is the rendered
    // form-control state, and `aria-invalid` is the attribute the form-control renderers
    // read to paint the error border a screen reader also announces.
    expect(stateRecipeOf('input', 'form-controls', 'invalid')?.props).toEqual({
      'aria-invalid': 'true',
    })
  })

  test('a COMPONENT-scoped depicted state carries a paint, and no attribute', () => {
    // `:hover` cannot be forced from markup, so the recipe paints instead — and
    // it must not claim an attribute, which would present a drawing as a
    // rendering.
    //
    // Component-scoped, deliberately: a ROW-scoped depiction carries no paint,
    // because everything a recipe declares is merged into the COMPONENT and a
    // row's paint applied there would fill the whole specimen.
    const hover = stateRecipeOf('button', 'interactive', 'hover')
    expect(hover?.style).toBeDefined()
    expect(hover?.props).toBeUndefined()
  })

  test('the paint is INLINE, not a class', () => {
    // The recipes paint through arbitrary values at the same specificity as a
    // named utility, so which one wins would be Tailwind's output order rather
    // than the author's — and a depiction that lost would render identically to
    // `default`.
    expect(Object.keys(stateRecipeOf('button', 'interactive', 'hover')?.style ?? {})).toContain(
      'backgroundColor'
    )
  })

  test('`default` carries neither, being the component as declared', () => {
    const base = stateRecipeOf('button', 'interactive', 'default')
    expect(base?.source).toBe('rendered')
    expect(base?.props).toBeUndefined()
    expect(base?.style).toBeUndefined()
  })

  test('answers undefined for a state the category does not draw', () => {
    expect(stateRecipeOf('button', 'interactive', 'readonly')).toBeUndefined()
    expect(stateRecipeOf('container', 'layout', 'hover')).toBeUndefined()
  })

  test('a ROW-scoped depiction carries NO paint, having nowhere to put one', () => {
    // The drawing side merges a recipe into the COMPONENT, so a row paint
    // applied there fills the whole grid — the misreading `scope` exists to
    // prevent. Carrying one anyway, unapplied, would be an option that
    // validates and does nothing.
    const rowHover = stateRecipeOf('table', 'data', 'row hover')
    expect(rowHover?.scope).toBe('row')
    expect(rowHover?.source).toBe('depicted')
    expect(rowHover?.style).toBeUndefined()
  })

  test('a ROW-scoped rendered state reaches its row through a real declared field', () => {
    // `selection` is a field of `table` the renderer reads — not an HTML
    // attribute, which is why it rides `fields` and not `props`. Written into
    // `props` it would emit `selection="[object Object]"` and be read by
    // nothing.
    const selected = stateRecipeOf('table', 'data', 'row selected')
    expect(selected?.source).toBe('rendered')
    expect(selected?.scope).toBe('row')
    expect(selected?.fields).toEqual({ selection: { mode: 'multiple', showCheckboxes: true } })
    expect(selected?.props).toBeUndefined()
  })

  test('a zero-row data state reaches the SOURCE, which is what makes it rendered', () => {
    // `props` and `style` both land on the component, and `dataSource` is a
    // sibling of props — so neither can express `empty`, which would then only
    // be a depiction. The console's fixture endpoint honours `?rows=0`, so the
    // grid on screen IS one whose source returned nothing.
    const empty = stateRecipeOf('table', 'data', 'empty')
    expect(empty?.source).toBe('rendered')
    expect(empty?.sourceQuery).toEqual({ rows: '0' })

    // And the contrast that makes the claim mean something: a fetch in flight
    // is a transient nothing can hold still, so it stays a picture.
    expect(stateRecipeOf('table', 'data', 'loading')?.source).toBe('depicted')
  })
})

describe('statesOfType', () => {
  test('resolves per TYPE, so two members of one category can differ', () => {
    // `data` has nine members and they do not share a strip. A category-keyed
    // table cannot express that, and hanging one strip on all nine would
    // publish `empty` on a KPI tile — as `rendered`.
    const table = statesOfType('table', 'data').map((entry) => entry.state)
    const chart = statesOfType('chart', 'data').map((entry) => entry.state)
    expect(table.length).toBeGreaterThan(0)
    expect(chart.length).toBeGreaterThan(0)
    expect(table).not.toEqual(chart)
    expect(table).toContain('empty')
    expect(chart).not.toContain('empty')
  })

  test('falls back to the CATEGORY for a type with no strip of its own', () => {
    // `button` and `button-group` genuinely share one strip. Giving each a row
    // of its own would be duplication maintained by hand, and the day one
    // drifted nothing would say so.
    expect(statesOfType('button-group', 'interactive')).toEqual(
      statesOfType('button', 'interactive')
    )
    expect(statesOfType('button', 'interactive')).toEqual(statesOfCategory('interactive'))
  })

  test('a type whose category draws a strip and which draws none says so EMPTILY', () => {
    // The pair no CATEGORY-keyed table can be right about at once. `alert` and
    // `badge` sit in `interactive` beside `button`: one draws four cells and the
    // other two draw none, so falling through to the category would publish
    // `hover`, `focus` and `disabled` on components that have no such states —
    // as `depicted` and `rendered` respectively, with the full authority the
    // `source` field exists to carry.
    expect(statesOfType('button', 'interactive')).toHaveLength(4)
    expect(statesOfType('alert', 'interactive')).toEqual([])
    expect(statesOfType('badge', 'interactive')).toEqual([])
    // The entry has to be an empty ARRAY and not an omission: `??` stops on it
    // because `[]` is not nullish, where an omitted key resolves to `undefined`
    // and falls straight through to the category.
    expect(stateRecipeOf('alert', 'interactive', 'hover')).toBeUndefined()
  })

  test('answers EMPTY for a type in neither table, never undefined', () => {
    // The guarantee an admin design system spec pins, restated here because the
    // fallback chain is exactly what could break it.
    expect(statesOfType('container', 'layout')).toEqual([])
    expect(statesOfType('no-such-type', 'no-such-category')).toEqual([])
  })

  test('`open` is published by the types with a popup, and by nobody else', () => {
    // The affordance is ADDITIVE: three types gain a cell and every
    // other strip is untouched, which is the half an admin design system spec
    // asserts through the page and this asserts through the table.
    for (const [type, category] of [
      ['date-picker', 'form-controls'],
      ['date-range-picker', 'form-controls'],
      ['dropdown-menu', 'navigation'],
    ] as const) {
      expect(statesOfType(type, category).map((entry) => entry.state)).toContain('open')
    }
    // `input` has a full strip and no popup; `badge` has no strip at all; and
    // the three modal overlays are refused on modality grounds rather than
    // merely unimplemented, so none of the five may acquire the cell by
    // falling through a category.
    for (const [type, category] of [
      ['input', 'form-controls'],
      ['badge', 'interactive'],
      ['dialog', 'overlays'],
      ['alert-dialog', 'overlays'],
      ['sheet', 'overlays'],
    ] as const) {
      expect(statesOfType(type, category).map((entry) => entry.state)).not.toContain('open')
    }
  })

  test('`open` is DEPICTED, and reaches through `specimenOpen`', () => {
    // A popup's real home is a portal or a client-side branch reached by an
    // interaction, and a still document enters neither — so the appearance is
    // real markup while the POSITION and the MODALITY are the drawing.
    // An admin design system spec forbids passing a depicted state off as
    // rendered, and the page reads this field to stamp the cell.
    const recipe = stateRecipeOf('date-picker', 'form-controls', 'open')
    expect(recipe?.source).toBe('depicted')
    expect(recipe?.scope).toBe('component')
    // One reach, written once: every type that publishes `open` opens the same
    // way. `specimenOpen` and NOT `defaultOpen`, which `accordion` already
    // declares as a schema field and the drawer island as a boolean prop.
    expect(recipe?.props).toEqual({ specimenOpen: true })
    expect(recipe?.style).toBeUndefined()
    expect(stateRecipeOf('dropdown-menu', 'navigation', 'open')?.props).toEqual({
      specimenOpen: true,
    })
  })

  test('the strips that gained `open` keep the convention ceiling of six cells', () => {
    // The convention: one States strip per type page, at most six cells. The
    // two pickers are at the ceiling, so the next state proposed for either is
    // a trade rather than an addition.
    expect(statesOfType('date-picker', 'form-controls')).toHaveLength(6)
    expect(statesOfType('date-range-picker', 'form-controls')).toHaveLength(6)
    expect(statesOfType('dropdown-menu', 'navigation')).toHaveLength(5)
    // `default` stays leftmost and `open` sits beside it: the pair is one
    // question — is the popup down or not — and a strip that read them at
    // opposite ends would separate the control's two resting shapes.
    expect(
      statesOfType('date-picker', 'form-controls')
        .slice(0, 2)
        .map((e) => e.state)
    ).toEqual(['default', 'open'])
  })

  test('every state names its scope explicitly, in both tables', () => {
    // Component scope is the common case, so leaving it absent would make it
    // indistinguishable from a table that models no scope at all.
    const every = [
      ...statesOfType('table', 'data'),
      ...statesOfType('chart', 'data'),
      ...statesOfCategory('interactive'),
      ...statesOfType('checkbox', 'form-controls'),
    ]
    expect(every.length).toBeGreaterThan(0)
    expect(every.every((entry) => entry.scope === 'component' || entry.scope === 'row')).toBe(true)
    expect(every.some((entry) => entry.scope === 'row')).toBe(true)
  })
})

/**
 * A link is not a filled control.
 *
 * The strip depicts a state by merging a recipe from this table, and a recipe
 * right for a BOX-LIKE control is wrong for an inline `<a>`. `interactive`
 * covers `button`, `button-group`, `link` and `theme-toggle` in one line, and a
 * `link` is the one member of the four that is not a filled control. With the
 * box-control recipe applied to a link:
 *
 * - hover: the `<a>` would take the `var(--color-primary-hover)` fill under a
 *   `text-[var(--primary)]` word, a solid block with the word invisible in it;
 * - focus: `FOCUS_RING` would paint a rectangle, while the link recipe's real
 *   affordance is an UNDERLINE in the focus-ring colour (`LINK_FOCUS_CLASS`);
 * - disabled: `{ props: { disabled: true } }` would render `<a href="#"
 *   disabled="">`, and an anchor has no `disabled` attribute.
 *
 * THE RULES: a link hover is a text-colour change and nothing else; a disabled
 * control takes no hover treatment at all; and the strip depicts whichever
 * affordance the component actually draws — never one it does not.
 *
 * Every expectation below carries a `button` CONTROL: a box-like control keeps
 * its fill, its ring and its native `disabled` attribute.
 */
describe('state vocabulary — a link is not a filled control', () => {
  test('a link hover changes the text colour and paints no fill', () => {
    const hover = stateRecipeOf('link', 'interactive', 'hover')
    expect(hover?.style).toBeDefined()
    expect(hover?.style).not.toHaveProperty('backgroundColor')
    expect(hover?.style?.['color']).toBeTruthy()
  })

  test('a button hover keeps its fill, and gains the foreground that fill needs', () => {
    // The control for the row above: a fill comes with the foreground it needs,
    // or the word in the cell cannot be read.
    const hover = stateRecipeOf('button', 'interactive', 'hover')
    expect(hover?.style?.['backgroundColor']).toBeTruthy()
    expect(hover?.style?.['color']).toBeTruthy()
  })

  test('a link focus depicts the underline the link recipe draws, not a ring', () => {
    const focus = stateRecipeOf('link', 'interactive', 'focus')
    expect(focus?.style).not.toHaveProperty('boxShadow')
    expect(focus?.style?.['textDecorationLine'] ?? focus?.style?.['textDecoration']).toBeTruthy()
  })

  test('a button focus keeps the ring, which is what a button really draws', () => {
    // The control: the strip depicts no ring on the one type that draws none,
    // and keeps it on the others.
    expect(stateRecipeOf('button', 'interactive', 'focus')?.style?.['boxShadow']).toBeTruthy()
  })

  test('a disabled link is expressed the way an anchor can be disabled', () => {
    const disabled = stateRecipeOf('link', 'interactive', 'disabled')
    expect(disabled?.props?.['aria-disabled']).toBe('true')
    expect(disabled?.props).not.toHaveProperty('disabled')
  })

  test('a disabled button still takes the native attribute the dispatcher reads', () => {
    // The control, and the reason `disabled` is not simply replaced everywhere:
    // on a `<button>` the attribute is what makes the element ACTUALLY disabled
    // rather than painted to look it, which is what `source: 'rendered'` claims.
    const disabled = stateRecipeOf('button', 'interactive', 'disabled')
    expect(disabled?.props?.['disabled']).toBe(true)
    expect(disabled?.source).toBe('rendered')
  })
})
